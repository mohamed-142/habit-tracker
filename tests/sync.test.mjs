// Runs the sync engine against a fake cloud: two "devices" sharing one account.
//   node tests/sync.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// sync-core.js is a browser module with a .js name; load it as a module without needing a package.json.
const src = readFileSync(new URL('../sync-core.js', import.meta.url));
const { createEngine, toChunks, fromChunks, merge, COLLECTION } = await import('data:text/javascript;base64,' + src.toString('base64'));

const tick = () => new Promise((r) => setTimeout(r, 5));
const normalize = (t) => { const o = {}; for (const k of Object.keys(t || {})) if (t[k] === true) o[k] = true; return o; };

// ---- fake Firestore: one Map of path -> { json }, listeners per collection ----
function fakeCloud() {
  const docs = new Map();
  const listeners = new Map(); // collection path -> Set(cb)
  const snap = (path) => {
    const rows = [...docs].filter(([p]) => p.startsWith(path + '/')).map(([p, v]) => ({ id: p.slice(path.length + 1), data: () => v }));
    return { forEach: (f) => rows.forEach(f), metadata: { fromCache: false, hasPendingWrites: false } };
  };
  const notify = (path) => (listeners.get(path) || []).forEach((cb) => cb(snap(path)));
  const fs = {
    collection: (db, ...parts) => ({ path: parts.join('/') }),
    doc: (col, id) => ({ col, path: col.path + '/' + id }),
    writeBatch: () => {
      const ops = [];
      return {
        set: (d, v) => ops.push(() => docs.set(d.path, v)),
        delete: (d) => ops.push(() => docs.delete(d.path)),
        commit: async () => { await tick(); const cols = new Set(); ops.forEach((o) => o()); for (const p of listeners.keys()) cols.add(p); cols.forEach(notify); },
      };
    },
    onSnapshot: (col, opts, cb) => {
      if (!listeners.has(col.path)) listeners.set(col.path, new Set());
      listeners.get(col.path).add(cb);
      setTimeout(() => cb(snap(col.path)), 0);
      return () => listeners.get(col.path).delete(cb);
    },
    getDocsFromServer: async (col) => snap(col.path),
  };
  return { fs, docs };
}

function device(cloud, startTicks = {}) {
  const store = new Map();
  const ls = { get: (k) => (store.has(k) ? store.get(k) : null), set: (k, v) => store.set(k, v), del: (k) => store.delete(k) };
  let ticks = { ...startTicks };
  let authCb;
  const app = {
    KEY: 'habit-tracker:ticks:v1',
    get: () => ticks,
    normalize,
    replace: (raw) => { ticks = normalize(raw); },
    setSync: (s) => { app.sync = s; },
    toast: (m) => { app.lastToast = m; },
  };
  createEngine({ app, ls, fs: cloud.fs, db: {}, auth: { onChange: (cb) => { authCb = cb; }, signIn() {}, signOut() { authCb(null); } }, onOnline() {} });
  return {
    app, ls,
    ticks: () => ticks,
    login: (uid = 'u1') => authCb({ uid, email: uid + '@example.com' }),
    set: (key, on) => { if (on) ticks[key] = true; else delete ticks[key]; ls.set(app.KEY + ':dirty', '1'); app.onSave(); },
  };
}
const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };
const keys = (d) => Object.keys(d.ticks()).sort();

// 1. chunk round trip
{
  const t = { '2026-12-01|fajr': true, '2026-12-02|duha': true, '2027-01-01|kahf': true };
  const c = toChunks(t);
  assert.deepEqual(Object.keys(c).sort(), ['m-2026-12', 'm-2027-01', 'meta']);
  assert.deepEqual(fromChunks(c, normalize), t);
  assert.deepEqual(merge({ a: true }, { b: true }), { a: true, b: true });
}

// 2. first device signs in with local ticks: they are uploaded, under habit-chunks only
const cloud = fakeCloud();
cloud.docs.set('users/u1/chunks/m-2026-12', { json: '{"tx":[1]}' }); // the money tracker's data
const phone = device(cloud, { '2026-12-01|fajr': true });
phone.login(); await settle();
assert.ok(cloud.docs.has(`users/u1/${COLLECTION}/m-2026-12`), 'month chunk uploaded');
assert.ok(cloud.docs.has(`users/u1/${COLLECTION}/meta`));
assert.equal(cloud.docs.get('users/u1/chunks/m-2026-12').json, '{"tx":[1]}', 'money tracker data untouched');
assert.equal(phone.app.sync.state, 'in');
assert.equal(phone.app.sync.pending, false);

// 3. a fresh device signs in: gets the ticks back
const laptop = device(cloud);
laptop.login(); await settle();
assert.deepEqual(keys(laptop), ['2026-12-01|fajr']);
assert.equal(laptop.app.lastToast, 'بياناتك رجعت من الحساب');

// 4. a tick on the laptop shows on the phone, and an untick travels back
laptop.set('2026-12-01|duha', true); await settle();
assert.deepEqual(keys(phone), ['2026-12-01|duha', '2026-12-01|fajr']);
phone.set('2026-12-01|fajr', false); await settle();
assert.deepEqual(keys(laptop), ['2026-12-01|duha']);

// 5. unticking the last box of a month removes that chunk everywhere, and nothing comes back
phone.set('2027-01-01|kahf', true); await settle();
assert.ok(cloud.docs.has(`users/u1/${COLLECTION}/m-2027-01`));
laptop.set('2027-01-01|kahf', false); await settle();
assert.ok(!cloud.docs.has(`users/u1/${COLLECTION}/m-2027-01`));
assert.deepEqual(keys(phone), ['2026-12-01|duha']);

// 6. a device that already has its own ticks signs in: both sides are kept
const tablet = device(cloud, { '2026-12-03|qiyam': true });
tablet.login(); await settle();
assert.deepEqual(keys(tablet), ['2026-12-01|duha', '2026-12-03|qiyam']);
assert.deepEqual(keys(phone), ['2026-12-01|duha', '2026-12-03|qiyam']);

// 7. unticking everything leaves the account empty of ticks and does not resurrect them
phone.set('2026-12-01|duha', false); await settle();
laptop.set('2026-12-03|qiyam', false); await settle();
assert.deepEqual(keys(phone), []); assert.deepEqual(keys(laptop), []); assert.deepEqual(keys(tablet), []);
assert.ok(cloud.docs.has(`users/u1/${COLLECTION}/meta`));

// 8. another account never sees this one's data
const other = device(cloud);
phone.set('2026-12-04|fajr', true); await settle();
other.login('u2'); await settle();
assert.deepEqual(keys(other), []);

// 9. sign out keeps the ticks on the device
laptop.app.signOut(); await settle();
assert.deepEqual(keys(laptop), ['2026-12-04|fajr']);
assert.equal(laptop.app.sync.state, 'out');

assert.equal(cloud.docs.get('users/u1/chunks/m-2026-12').json, '{"tx":[1]}', 'money tracker data still untouched');
console.log('sync tests passed');
