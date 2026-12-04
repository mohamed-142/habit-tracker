// The task list and weekly schedule, as data the user can edit from the «المهام» screen.
// Pure logic only: no page, no storage. app.js saves it; tests/schedule.test.mjs checks it.
//
// Shape:
//   {
//     v: 1,
//     at: 1765000000000,          // when it was last edited (0 = the untouched default from tasks.js)
//     tasks: { fajr: { id: 'fajr', name: '…', link?: 'https://…', nameByDay?: { 5: '…' }, deleted?: true,
//                      completed?: '2027-03-01' } },   // completed = finished for good on that day
//     versions: [                 // the weekly schedule over time, oldest first
//       { from: '0000-01-01', days: { 0: ['fajr', …], …, 6: […] } },
//       { from: '2026-12-04', days: { … } },   // an edit made on 4 Dec 2026
//     ],
//   }
//
// A day uses the newest version whose `from` is not after it. So an edit made today changes
// today and the future, and every earlier day keeps the schedule it had: old months keep
// their goals and percentages.

const HabitSchedule = (() => {
  const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const BEGINNING = '0000-01-01';
  const DOWS = [0, 1, 2, 3, 4, 5, 6];
  const MAX_NAME = 80;

  const dowOf = (ds) => { const [y, m, d] = ds.split('-').map(Number); return new Date(y, m - 1, d).getDay(); };
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const cleanName = (s) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME) : '');

  // Only http(s) links are kept. "quran.com/18" becomes "https://quran.com/18".
  function cleanLink(raw) {
    if (typeof raw !== 'string') return '';
    let s = raw.trim();
    if (!s) return '';
    if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
    try {
      const u = new URL(s);
      return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.') ? u.href : '';
    } catch (e) { return ''; }
  }

  function cleanTask(id, raw) {
    if (!raw || typeof raw !== 'object' || !ID_RE.test(id)) return null;
    const name = cleanName(raw.name);
    if (!name) return null;
    const task = { id, name };
    const link = cleanLink(raw.link);
    if (link) task.link = link;
    if (raw.nameByDay && typeof raw.nameByDay === 'object') {
      const by = {};
      for (const d of DOWS) { const n = cleanName(raw.nameByDay[d]); if (n) by[d] = n; }
      if (Object.keys(by).length) task.nameByDay = by;
    }
    if (raw.deleted === true) task.deleted = true;
    if (typeof raw.completed === 'string' && DATE_RE.test(raw.completed)) task.completed = raw.completed;
    return task;
  }

  // The default: built from tasks.js. Used until the user edits anything.
  function seed(TASKS, SCHEDULE) {
    const tasks = {};
    for (const t of TASKS) { const c = cleanTask(t.id, t); if (c) tasks[c.id] = c; }
    const days = {};
    for (const d of DOWS) days[d] = [...new Set((SCHEDULE[d] || []).filter((id) => tasks[id]))];
    return { v: 1, at: 0, tasks, versions: [{ from: BEGINNING, days }] };
  }

  // Anything read from storage, a backup file or the cloud goes through here. Returns null if unusable.
  function normalize(raw) {
    if (!raw || typeof raw !== 'object' || !raw.tasks || typeof raw.tasks !== 'object' || !Array.isArray(raw.versions)) return null;
    const tasks = {};
    for (const id of Object.keys(raw.tasks)) { const c = cleanTask(id, raw.tasks[id]); if (c) tasks[id] = c; }
    const byFrom = new Map();
    for (const v of raw.versions) {
      if (!v || typeof v !== 'object' || !DATE_RE.test(v.from) || !v.days || typeof v.days !== 'object') continue;
      const days = {};
      for (const d of DOWS) days[d] = [...new Set((Array.isArray(v.days[d]) ? v.days[d] : []).filter((id) => tasks[id]))];
      byFrom.set(v.from, { from: v.from, days });
    }
    if (!byFrom.size) return null;
    const versions = [...byFrom.values()].sort((a, b) => (a.from < b.from ? -1 : 1));
    versions[0].from = BEGINNING; // every date needs a schedule
    const at = Number.isFinite(raw.at) && raw.at > 0 ? raw.at : 0;
    return { v: 1, at, tasks, versions };
  }

  function versionFor(cfg, ds) {
    for (let i = cfg.versions.length - 1; i > 0; i--) if (cfg.versions[i].from <= ds) return cfg.versions[i];
    return cfg.versions[0];
  }
  const dueIds = (cfg, ds) => versionFor(cfg, ds).days[dowOf(ds)];
  // The weekdays a task is on, as of `today`.
  const daysOf = (cfg, today, id) => { const v = versionFor(cfg, today); return DOWS.filter((d) => v.days[d].includes(id)); };

  const nextDay = (ds) => {
    const [y, m, d] = ds.split('-').map(Number);
    const t = new Date(y, m - 1, d + 1);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  };

  // Every edit returns a new config; the one passed in is not changed.
  // schedule = true: the edit changes which tasks are due or their order. It starts on `from`:
  // a version beginning that day is made if there is none, and fn runs on it and on every later
  // version (there can be one for tomorrow, when a task was finished today).
  function edit(cfg, from, schedule, fn) {
    const c = clone(cfg);
    if (schedule) {
      if (!c.versions.some((v) => v.from === from)) {
        c.versions.push({ from, days: clone(versionFor(c, from).days) });
        c.versions.sort((a, b) => (a.from < b.from ? -1 : 1));
      }
      for (const v of c.versions) if (v.from >= from) fn(c, v);
    } else fn(c, null);
    c.at = Math.max(Date.now(), cfg.at + 1);
    return c;
  }

  const newId = () => 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // input: { id?, name, days: [0..6], link?, nameByDay? }. Returns { cfg, id } or { error }.
  function saveTask(cfg, today, input) {
    const name = cleanName(input.name);
    if (!name) return { error: 'name' };
    const days = DOWS.filter((d) => (input.days || []).includes(d));
    if (!days.length) return { error: 'days' };
    const rawLink = typeof input.link === 'string' ? input.link.trim() : '';
    const link = cleanLink(rawLink);
    if (rawLink && !link) return { error: 'link' };
    const id = input.id && cfg.tasks[input.id] ? input.id : newId();
    const task = cleanTask(id, { name, link, nameByDay: input.nameByDay });
    const before = cfg.tasks[id] ? daysOf(cfg, today, id) : [];
    const changed = before.length !== days.length || before.some((d) => !days.includes(d));
    const next = edit(cfg, today, changed, (c, v) => {
      c.tasks[id] = task;
      if (!changed) return;
      for (const d of DOWS) {
        const has = v.days[d].includes(id);
        if (days.includes(d) && !has) v.days[d].push(id);            // new on this day: goes last
        if (!days.includes(d) && has) v.days[d] = v.days[d].filter((x) => x !== id);
      }
    });
    return { cfg: next, id };
  }

  // Gone from today on. The record stays so earlier months still show its name and ticks.
  function deleteTask(cfg, today, id) {
    if (!cfg.tasks[id]) return cfg;
    return edit(cfg, today, true, (c, v) => {
      for (const d of DOWS) v.days[d] = v.days[d].filter((x) => x !== id);
      c.tasks[id].deleted = true;
    });
  }

  // Finished for good (a course, a playlist): kept as an achievement with the day it was finished.
  // It stays on the schedule for that day, so the last tick still counts, and is gone from the next day.
  function completeTask(cfg, today, id) {
    if (!cfg.tasks[id]) return cfg;
    return edit(cfg, nextDay(today), true, (c, v) => {
      for (const d of DOWS) v.days[d] = v.days[d].filter((x) => x !== id);
      c.tasks[id].completed = today;
    });
  }

  // Undo "finished": back on the weekdays it had last, at the end of each day.
  function restoreTask(cfg, today, id) {
    if (!cfg.tasks[id]) return cfg;
    let days = [];
    for (let i = cfg.versions.length - 1; i >= 0 && !days.length; i--) {
      days = DOWS.filter((d) => cfg.versions[i].days[d].includes(id));
    }
    return edit(cfg, today, true, (c, v) => {
      for (const d of days) if (!v.days[d].includes(id)) v.days[d].push(id);
      delete c.tasks[id].completed;
      delete c.tasks[id].deleted;
    });
  }

  // Finished tasks, newest first.
  const achievements = (cfg) => Object.values(cfg.tasks).filter((t) => t.completed)
    .sort((a, b) => (a.completed < b.completed ? 1 : a.completed > b.completed ? -1 : 0));

  // New order for one weekday. `ids` must be the same tasks that day already has.
  function reorder(cfg, today, dow, ids) {
    const cur = versionFor(cfg, today).days[dow];
    const next = ids.filter((id, i) => cur.includes(id) && ids.indexOf(id) === i);
    if (next.length !== cur.length || next.every((id, i) => id === cur[i])) return cfg;
    // A later version may hold slightly different tasks: order the ones it shares, keep the rest after.
    return edit(cfg, today, true, (c, v) => {
      const here = v.days[dow];
      v.days[dow] = next.filter((id) => here.includes(id)).concat(here.filter((id) => !next.includes(id)));
    });
  }

  // Rows for a Month grid: every task due at least once on the given dates, in a sensible order.
  // Each weekday has its own order, so a task is placed by where it usually sits in its day
  // (start = 0, end = 1) according to the schedule in force at the end of the month.
  function monthRows(cfg, dates) {
    const seen = [];
    for (const ds of dates) for (const id of dueIds(cfg, ds)) if (!seen.includes(id)) seen.push(id);
    const ref = versionFor(cfg, dates[dates.length - 1]);
    const score = (id) => {
      let sum = 0;
      let n = 0;
      for (const d of DOWS) {
        const i = ref.days[d].indexOf(id);
        if (i < 0) continue;
        sum += ref.days[d].length > 1 ? i / (ref.days[d].length - 1) : 0;
        n++;
      }
      return n ? sum / n : 2; // no longer scheduled: after the current tasks
    };
    const s = new Map(seen.map((id) => [id, score(id)]));
    return seen.slice().sort((a, b) => s.get(a) - s.get(b) || seen.indexOf(a) - seen.indexOf(b));
  }

  return { BEGINNING, MAX_NAME, cleanLink, seed, normalize, versionFor, dueIds, daysOf, saveTask, deleteTask, completeTask, restoreTask, achievements, reorder, monthRows };
})();
