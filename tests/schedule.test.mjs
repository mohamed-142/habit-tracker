// Checks the editable schedule logic (schedule.js).
//   node tests/schedule.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const load = (f, names) => new Function(readFileSync(new URL('../' + f, import.meta.url), 'utf8') + `; return { ${names} };`)();
const { HabitSchedule: S } = load('schedule.js', 'HabitSchedule');
const { TASKS, SCHEDULE } = load('tasks.js', 'TASKS, SCHEDULE');

const base = S.seed(TASKS, SCHEDULE);
const FRI = '2026-12-04', SAT = '2026-12-05', NEXT_FRI = '2026-12-11', LAST_FRI = '2026-11-27';

// seed: same schedule as tasks.js, marked as untouched
assert.equal(base.at, 0);
assert.deepEqual(S.dueIds(base, FRI), SCHEDULE[5]);
assert.deepEqual(S.dueIds(base, SAT), SCHEDULE[6]);
assert.deepEqual(S.normalize(JSON.parse(JSON.stringify(base))), base, 'survives save and load');

// add a task on Friday + Saturday, on 4 Dec: due from that day on, not before
let r = S.saveTask(base, FRI, { name: '  مشي   نصف ساعة ', days: [5, 6], link: 'example.com/walk' });
assert.ok(!r.error);
let cfg = r.cfg; const walk = r.id;
assert.equal(cfg.tasks[walk].name, 'مشي نصف ساعة');
assert.equal(cfg.tasks[walk].link, 'https://example.com/walk');
assert.ok(cfg.at > 0);
assert.ok(S.dueIds(cfg, FRI).includes(walk));
assert.equal(S.dueIds(cfg, FRI).at(-1), walk, 'new task goes last');
assert.ok(S.dueIds(cfg, NEXT_FRI).includes(walk));
assert.ok(!S.dueIds(cfg, LAST_FRI).includes(walk), 'the past does not change');
assert.ok(!S.dueIds(cfg, '2026-12-06').includes(walk), 'not on Sunday');
assert.deepEqual(S.daysOf(cfg, FRI, walk), [5, 6]);
assert.deepEqual(S.dueIds(base, FRI), SCHEDULE[5], 'the original config was not modified');

// rename only: no new schedule version
const versions = cfg.versions.length;
r = S.saveTask(cfg, NEXT_FRI, { id: walk, name: 'مشي ساعة', days: [5, 6], nameByDay: { 5: 'مشي ساعتين' } });
assert.equal(r.cfg.versions.length, versions);
assert.equal(r.cfg.tasks[walk].name, 'مشي ساعة');
assert.deepEqual(r.cfg.tasks[walk].nameByDay, { 5: 'مشي ساعتين' });
assert.equal(r.cfg.tasks[walk].link, undefined, 'link removed when left empty');
cfg = r.cfg;

// change days a week later: only from that day
r = S.saveTask(cfg, NEXT_FRI, { id: walk, name: 'مشي ساعة', days: [6] });
cfg = r.cfg;
assert.ok(S.dueIds(cfg, FRI).includes(walk), 'still due on the earlier Friday');
assert.ok(!S.dueIds(cfg, NEXT_FRI).includes(walk));
assert.ok(S.dueIds(cfg, '2026-12-12').includes(walk));

// reorder Saturday: only Saturday, only from that day
const sat = S.dueIds(cfg, '2026-12-12');
const moved = [sat.at(-1), ...sat.slice(0, -1)];
const cfg2 = S.reorder(cfg, '2026-12-12', 6, moved);
assert.deepEqual(S.dueIds(cfg2, '2026-12-12'), moved);
assert.deepEqual(S.dueIds(cfg2, SAT), S.dueIds(cfg, SAT), 'earlier Saturday keeps its order');
assert.deepEqual(S.dueIds(cfg2, '2026-12-13'), S.dueIds(cfg, '2026-12-13'), 'Sunday untouched');
assert.equal(S.reorder(cfg2, '2026-12-12', 6, moved), cfg2, 'same order: nothing changes');
assert.equal(S.reorder(cfg2, '2026-12-12', 6, moved.slice(1)), cfg2, 'a wrong list is ignored');

// delete: gone from that day on, kept in the past
const cfg3 = S.deleteTask(cfg2, '2026-12-20', 'kahf');
assert.ok(S.dueIds(cfg3, '2026-12-18').includes('kahf'));
assert.ok(!S.dueIds(cfg3, '2026-12-25').includes('kahf'));
assert.equal(cfg3.tasks.kahf.deleted, true);

// month rows: tasks due at least once that month; a deleted one still shows for the month it was in
const dec = Array.from({ length: 31 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
const jan = Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, '0')}`);
const rowsDec = S.monthRows(cfg3, dec);
assert.ok(rowsDec.includes('kahf') && rowsDec.includes(walk));
assert.ok(!S.monthRows(cfg3, jan).includes('kahf'));
assert.equal(rowsDec[0], walk, 'moved to the top of its only day, so it is the first row');
assert.equal(S.monthRows(base, dec)[0], 'fajr');
assert.equal(S.monthRows(base, dec).at(-1), 'qiyam', 'the task that ends every day is the last row');
assert.equal(new Set(rowsDec).size, rowsDec.length);

// validation
assert.equal(S.saveTask(base, FRI, { name: '   ', days: [1] }).error, 'name');
assert.equal(S.saveTask(base, FRI, { name: 'x', days: [] }).error, 'days');
assert.equal(S.saveTask(base, FRI, { name: 'x', days: [1], link: 'javascript:alert(1)' }).error, 'link');
assert.equal(S.cleanLink('javascript:alert(1)'), '');
assert.equal(S.cleanLink('http://a.com/x'), 'http://a.com/x');
assert.equal(S.cleanLink(' quran.com/18 '), 'https://quran.com/18');
assert.equal(S.cleanLink('notalink'), '');

// normalize drops rubbish instead of failing
assert.equal(S.normalize(null), null);
assert.equal(S.normalize({ tasks: {}, versions: [] }), null);
const dirty = S.normalize({ at: 5, tasks: { a: { name: 'A', link: 'javascript:x' }, 'bad id': { name: 'B' }, c: { name: '' } },
  versions: [{ from: '2026-12-01', days: { 0: ['a', 'a', 'zzz'], 1: 'nope' } }] });
assert.deepEqual(Object.keys(dirty.tasks), ['a']);
assert.equal(dirty.tasks.a.link, undefined);
assert.deepEqual(dirty.versions[0].days[0], ['a']);
assert.deepEqual(dirty.versions[0].days[1], []);
assert.equal(dirty.versions[0].from, S.BEGINNING);

console.log('schedule tests passed');
