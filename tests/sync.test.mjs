// Runs the sync engine against a fake cloud (tests/fake-cloud.mjs): several "devices" on one account,
// each with its own offline queue.
//   node tests/sync.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeCloud } from './fake-cloud.mjs';
// sync-core.js is a browser module with a .js name; load it as a module without needing a package.json.
const src = readFileSync(new URL('../sync-core.js', import.meta.url));
const { createEngine, diff, merge, COLLECTION } = await import('data:text/javascript;base64,' + src.toString('base64'));

const wait = (n = 40) => new Promise((r) => setTimeout(r, n));
const normalize = (t) => { const o = {}; for (const k of Object.keys(t || {})) if (t[k] === true) o[k] = true; return o; };

function device(cloud, startTicks = {}) {
  const c = cloud.client();
  const store = new Map();
  const ls = { get: (k) => (store.has(k) ? store.get(k) : null), set: (k, v) => store.set(k, v), del: (k) => store.delete(k) };
  let ticks = { ...startTicks };
  let cfg = { json: '{"default":true}', at: 0 }; // the task list: untouched default
  let authCb;
  const app = {
    KEY: 'habit-tracker:ticks:v1',
    get: () => ticks,
    normalize,
    replace: (raw) => { ticks = normalize(raw); },
    getConfig: () => cfg,
    replaceConfig: (json) => { cfg = { json, at: JSON.parse(json).at }; },
    setSync: (s) => { app.sync = s; },
    toast: (m) => { app.lastToast = m; },
  };
  const boot = () => createEngine({ app, ls, fs: c.fs, db: {}, auth: { onChange: (cb) => { authCb = cb; }, signIn() {}, signOut() { authCb(null); } }, onOnline() {} });
  boot();
  return {
    app, c,
    keys: () => Object.keys(ticks).sort(),
    cfg: () => cfg.json,
    editTasks: (label, at) => { cfg = { json: JSON.stringify({ label, at }), at }; ls.set(app.KEY + ':dirty', '1'); app.onSave(); },
    login: (uid = 'u1') => authCb({ uid, email: uid + '@example.com' }),
    set: (key, on) => { if (on) ticks[key] = true; else delete ticks[key]; ls.set(app.KEY + ':dirty', '1'); app.onSave(); },
    // The app is closed and opened again: memory is gone, localStorage and the offline queue stay.
    reopen: (uid = 'u1') => { c.listeners.clear(); boot(); authCb({ uid, email: uid + '@example.com' }); },
  };
}
const path = (id) => `users/u1/${COLLECTION}/${id}`;
const MONEY = 'users/u1/chunks/m-2026-12';

// 1. helpers
assert.deepEqual(diff({ 'a|x': true, 'b|y': true }, { 'b|y': true, 'c|z': true }), { 'm-a|x': { add: [], del: ['a|x'] }, 'm-c|z': { add: ['c|z'], del: [] } });
assert.deepEqual(merge({ a: true }, { b: true }), { a: true, b: true });

// 2. first device signs in with local ticks: they are uploaded, under habit-chunks only
const cloud = fakeCloud();
cloud.server.set(MONEY, { json: '{"tx":[1]}' }); // the money tracker's data
const phone = device(cloud, { '2026-12-01|fajr': true });
phone.login(); await wait();
assert.deepEqual(cloud.server.get(path('m-2026-12')), { t: { '2026-12-01|fajr': true } });
assert.ok(cloud.server.has(path('meta')));
assert.equal(phone.app.sync.state, 'in');
assert.equal(phone.app.sync.pending, false);

// 3. a fresh device signs in: gets the ticks back
const laptop = device(cloud);
laptop.login(); await wait();
assert.deepEqual(laptop.keys(), ['2026-12-01|fajr']);
assert.equal(laptop.app.lastToast, 'بياناتك رجعت من الحساب');

// 4. a tick on the laptop shows on the phone, and an untick travels back
laptop.set('2026-12-01|duha', true); await wait();
assert.deepEqual(phone.keys(), ['2026-12-01|duha', '2026-12-01|fajr']);
phone.set('2026-12-01|fajr', false); await wait();
assert.deepEqual(laptop.keys(), ['2026-12-01|duha']);

// 5. a device that already has its own ticks signs in: both sides are kept
const tablet = device(cloud, { '2026-12-03|qiyam': true });
tablet.login(); await wait();
assert.deepEqual(tablet.keys(), ['2026-12-01|duha', '2026-12-03|qiyam']);
assert.deepEqual(phone.keys(), ['2026-12-01|duha', '2026-12-03|qiyam']);

// 6. THE CASE: the phone ticks while offline; later the laptop is used (same month) before the phone
//    reconnects. When the phone is back, nothing is lost on either side.
phone.c.goOffline();
phone.set('2026-12-04|fajr', true); await wait();
assert.equal(phone.app.sync.pending, true, 'phone shows "waiting for network"');
laptop.set('2026-12-04|qiyam', true); await wait();
phone.c.goOnline(); await wait(120);
const all = ['2026-12-01|duha', '2026-12-03|qiyam', '2026-12-04|fajr', '2026-12-04|qiyam'];
assert.deepEqual(phone.keys(), all);
assert.deepEqual(laptop.keys(), all);
assert.equal(phone.app.sync.pending, false);

// 7. same, but the phone app was closed while offline and opened again later
phone.c.goOffline();
phone.set('2026-12-05|fajr', true); await wait();
laptop.set('2026-12-05|qiyam', true); await wait();
phone.reopen(); phone.c.goOnline(); await wait(120);
all.push('2026-12-05|fajr', '2026-12-05|qiyam'); all.sort();
assert.deepEqual(phone.keys(), all);
assert.deepEqual(laptop.keys(), all);

// 8. an untick made offline also arrives, without touching the other device's new tick
phone.c.goOffline();
phone.set('2026-12-01|duha', false); await wait();
laptop.set('2026-12-06|fajr', true); await wait();
phone.c.goOnline(); await wait(120);
const left = all.filter((k) => k !== '2026-12-01|duha').concat('2026-12-06|fajr').sort();
assert.deepEqual(phone.keys(), left);
assert.deepEqual(laptop.keys(), left);

// 9. unticking everything empties the account and nothing comes back
for (const k of left) { phone.set(k, false); }
await wait(120);
assert.deepEqual(phone.keys(), []); assert.deepEqual(laptop.keys(), []); assert.deepEqual(tablet.keys(), []);

// 10. another account never sees this one's data
phone.set('2026-12-07|fajr', true); await wait();
const other = device(cloud);
other.login('u2'); await wait();
assert.deepEqual(other.keys(), []);

// 11. sign out keeps the ticks on the device
laptop.app.signOut(); await wait();
assert.deepEqual(laptop.keys(), ['2026-12-07|fajr']);
assert.equal(laptop.app.sync.state, 'out');

// 12. the task list: an edit on one device reaches the others, and a brand new device gets it at sign-in
phone.editTasks('added a task', 100); await wait();
assert.equal(JSON.parse(cloud.server.get(path('meta')).cfg).label, 'added a task');
assert.equal(JSON.parse(tablet.cfg()).label, 'added a task');
const fresh = device(cloud);
fresh.login(); await wait();
assert.equal(JSON.parse(fresh.cfg()).label, 'added a task', 'fresh device takes the saved task list, not its default');
assert.equal(cloud.server.get(path('meta')).cfgAt, 100, 'an untouched default never overwrites it');

// 13. the newest edit wins, also when it was made offline
tablet.c.goOffline();
tablet.editTasks('edited offline', 300); await wait();
phone.editTasks('edited meanwhile', 200); await wait();
tablet.c.goOnline(); await wait(120);
for (const d of [phone, tablet, fresh]) assert.equal(JSON.parse(d.cfg()).label, 'edited offline');

// 14. editing the task list never disturbs the ticks
assert.deepEqual(phone.keys(), ['2026-12-07|fajr']);
assert.deepEqual(tablet.keys(), ['2026-12-07|fajr']);
assert.equal(phone.app.sync.pending, false);

// The money tracker's document in the same project was never touched.
assert.deepEqual(cloud.server.get(MONEY), { json: '{"tx":[1]}' });
console.log('sync tests passed');
