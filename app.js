'use strict';

// Habit tracker.
// Ticks live in one localStorage entry: { "2027-01-15|fajr": true, ... }.
// The task list and weekly schedule live in another (see schedule.js); tasks.js is only the
// default for a device that has never edited them. Every view reads the same two objects.

(() => {
  const TICKS_KEY = 'habit-tracker:ticks:v1';
  const PREFS_KEY = 'habit-tracker:prefs:v1';
  const CONFIG_KEY = 'habit-tracker:config:v1';
  const S = HabitSchedule;

  const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const DAY_SHORT = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
  const MONTH_NAMES = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const THEMES = ['light', 'dark'];
  const THEME_LABEL = { light: 'المظهر: فاتح', dark: 'المظهر: داكن' };

  // In RTL "previous" sits on the right, so its arrow points right.
  const ICON_PREV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
  const ICON_NEXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';

  const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5]; // the week as shown in pickers: Saturday first
  const ICON_GRIP = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.7"/><circle cx="15" cy="6" r="1.7"/><circle cx="9" cy="12" r="1.7"/><circle cx="15" cy="12" r="1.7"/><circle cx="9" cy="18" r="1.7"/><circle cx="15" cy="18" r="1.7"/></svg>';
  const ICON_UP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>';
  const ICON_DOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  const ICON_EDIT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>';
  const ICON_LINK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 5h5v5"/><path d="M19 5l-8 8"/><path d="M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4"/></svg>';

  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- Arabic digits ----------
  // The code works with normal numbers everywhere. Only what is shown on screen is
  // converted: 0-9 become ٠-٩ and % becomes ٪. Saved data and dates are not touched.
  const ar = (s) => String(s).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]).replace(/%/g, '٪');
  function arabize(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!/[0-9%]/.test(node.nodeValue)) continue;
      if (node.parentElement && node.parentElement.closest('[data-latin]')) continue; // e.g. the account email
      node.nodeValue = ar(node.nodeValue);
    }
  }

  // ---------- dates: always local time, never UTC ----------
  const pad = (n) => String(n).padStart(2, '0');
  const dstr = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`; // m is 0-based
  const ymd = (d) => dstr(d.getFullYear(), d.getMonth(), d.getDate());
  const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const todayStr = () => ymd(new Date());
  const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
  const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();

  // A month is stored as one number (year * 12 + month) so +1 / -1 just works.
  const monthIndex = (y, m) => y * 12 + m;
  const fromIndex = (i) => ({ y: Math.floor(i / 12), m: i % 12 });
  const monthOf = (s) => { const d = parseYmd(s); return monthIndex(d.getFullYear(), d.getMonth()); };
  const parseMonth = (s) => { const [y, m] = s.split('-').map(Number); return monthIndex(y, m - 1); };
  const RANGE_START = parseMonth(RANGE.start);
  const RANGE_END = parseMonth(RANGE.end);

  const formatLong = (s) => { const d = parseYmd(s); return `${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`; };
  const monthLabel = (i) => { const { y, m } = fromIndex(i); return `${MONTH_NAMES[m]} ${y}`; };

  // The range from tasks.js, widened if needed so "today" is always reachable.
  function monthBounds() {
    const t = monthOf(todayStr());
    return { min: Math.min(RANGE_START, t), max: Math.max(RANGE_END, t) };
  }
  function dayBounds() {
    const { min, max } = monthBounds();
    const a = fromIndex(min);
    const b = fromIndex(max);
    return { min: dstr(a.y, a.m, 1), max: dstr(b.y, b.m, daysInMonth(b.y, b.m)) };
  }
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  // ---------- storage (every access is guarded) ----------
  let storageOk = true;

  function readJson(key) {
    let raw;
    try {
      raw = localStorage.getItem(key);
    } catch (e) {
      storageOk = false;
      return null;
    }
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (e) {
      // Keep the unreadable text aside instead of silently overwriting it.
      try { localStorage.setItem(`${key}:corrupt`, raw); } catch (e2) { /* ignore */ }
      return null;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      storageOk = true;
    } catch (e) {
      storageOk = false;
    }
    $('#storageWarning').hidden = storageOk;
    return storageOk;
  }

  const TICK_KEY_RE = /^\d{4}-\d{2}-\d{2}\|[A-Za-z0-9_-]+$/;
  function cleanTicks(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === true && TICK_KEY_RE.test(k)) out[k] = true;
    }
    return out;
  }

  let ticks = cleanTicks(readJson(TICKS_KEY)) || {};
  // Tasks and schedule: what the user saved, or the default from tasks.js.
  let config = S.normalize(readJson(CONFIG_KEY)) || S.seed(TASKS, SCHEDULE);
  let prefs = readJson(PREFS_KEY);
  if (!prefs || typeof prefs !== 'object' || !THEMES.includes(prefs.theme)) {
    // First visit: start from the device setting. After that only the button changes it.
    let dark = false;
    try { dark = window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) { /* ignore */ }
    prefs = { theme: dark ? 'dark' : 'light' };
    writeJson(PREFS_KEY, prefs);
  }
  try {
    localStorage.setItem('habit-tracker:probe', '1');
    localStorage.removeItem('habit-tracker:probe');
  } catch (e) {
    storageOk = false;
  }

  // ---------- schedule + ticks ----------
  const dueIds = (ds) => S.dueIds(config, ds);
  const isDue = (ds, id) => dueIds(ds).includes(id);
  const isDone = (ds, id) => ticks[`${ds}|${id}`] === true;
  const isFuture = (ds) => ds > todayStr();
  const pct = (a, b) => (b ? Math.round((a * 100) / b) : 0);

  // Every change to the tasks or schedule is saved through here.
  function saveConfig() {
    const ok = writeJson(CONFIG_KEY, config);
    try { localStorage.setItem(`${TICKS_KEY}:dirty`, '1'); } catch (e) { /* ignore */ }
    if (bridge.onSave) bridge.onSave();
    return ok;
  }

  // Every change to the ticks is saved through here.
  function saveTicks() {
    const ok = writeJson(TICKS_KEY, ticks);
    // Stays set until the cloud confirms it has this change (sync-core.js clears it).
    try { localStorage.setItem(`${TICKS_KEY}:dirty`, '1'); } catch (e) { /* ignore */ }
    if (bridge.onSave) bridge.onSave();
    return ok;
  }

  // ---------- cloud sync bridge ----------
  // sync.js (a separate module) signs the user in and mirrors the ticks to their account.
  // This file only shows the status and hands data in and out; it works the same if sync.js never loads.
  let sync = { state: 'loading' }; // loading | unset | error | out | in (+ email, pending)
  const bridge = window.HabitApp = {
    KEY: TICKS_KEY,
    get: () => ticks,
    normalize: (raw) => cleanTicks(raw) || {},
    toast: (m) => toast(m),
    onSave: null, signIn: null, signOut: null,
    // New data arrived from the account: keep it and redraw.
    replace(raw) {
      ticks = cleanTicks(raw) || {};
      writeJson(TICKS_KEY, ticks);
      render();
    },
    // The tasks and schedule, for the account: the text to store and when it was last edited.
    getConfig: () => ({ json: JSON.stringify(config), at: config.at }),
    // A newer task list arrived from the account.
    replaceConfig(json) {
      let next = null;
      try { next = S.normalize(JSON.parse(json)); } catch (e) { /* ignore */ }
      if (!next) return;
      config = next;
      writeJson(CONFIG_KEY, config);
      render();
    },
    setSync(next) {
      sync = next;
      const box = $('#syncBox'); if (box) box.innerHTML = syncBox();
      const hint = $('#syncHint'); if (hint) hint.innerHTML = syncHint();
    },
  };
  setTimeout(() => { if (sync.state === 'loading') bridge.setSync({ state: 'error' }); }, 15000);

  function syncBox() {
    const s = sync;
    if (s.state === 'in') return `
      <div class="syncline"><b dir="ltr" data-latin>${esc(s.email || '')}</b><span class="${s.pending ? 'wait' : 'ok'}">${s.pending ? 'في تغييرات مستنية النت' : 'كل حاجة محفوظة على حسابك'}</span></div>
      <button type="button" class="btn" data-action="sync-out">تسجيل الخروج</button>`;
    if (s.state === 'out') return `
      <p class="syncnote">البيانات دلوقتي على الجهاز ده بس. سجّل الدخول مرة واحدة وكل علامة هتتحفظ لوحدها على حسابك، وتظهر على أجهزتك التانية، وترجع لو اتمسحت من الجهاز.</p>
      <button type="button" class="btn primary" data-action="sync-in">تسجيل الدخول بجوجل</button>`;
    const msg = { loading: 'جاري التحميل…', unset: 'الحفظ على الحساب لسه مش متظبط.', error: 'الحفظ على الحساب مش متاح دلوقتي. افتح التطبيق تاني والنت شغال.' }[s.state];
    return `<p class="syncnote">${msg}</p>`;
  }
  const syncHint = () => (sync.state === 'out'
    ? '<button type="button" class="syncwarn" data-action="tab" data-view="settings">البيانات على الجهاز ده بس. دوس هنا عشان تتحفظ على حسابك ‹</button>' : '');

  // A task can be worded differently on some weekdays (nameByDay).
  const nameOn = (task, dow) => (task.nameByDay && task.nameByDay[dow] ? task.nameByDay[dow] : task.name);
  const taskName = (task, ds) => nameOn(task, parseYmd(ds).getDay());
  // For the Month row, which covers every weekday: "الجمعة: ٢٠٠٠ صلاة على النبي".
  const nameNotes = (task) => Object.entries(task.nameByDay || {}).map(([dow, n]) => `${DAY_NAMES[dow]}: ${n}`);

  // The one place a tick changes. Returns false when the change is not allowed.
  function setDone(ds, id, done) {
    if (isFuture(ds) || !isDue(ds, id)) return false;
    const key = `${ds}|${id}`;
    if (done) ticks[key] = true;
    else delete ticks[key];
    if (!saveTicks()) toast('تعذّر الحفظ — العلامة لن تبقى بعد إعادة التحميل');
    return true;
  }

  function taskStats(i, id) {
    const { y, m } = fromIndex(i);
    let goal = 0;
    let total = 0;
    for (let d = 1, n = daysInMonth(y, m); d <= n; d++) {
      const ds = dstr(y, m, d);
      if (!isDue(ds, id)) continue;
      goal++;
      if (isDone(ds, id)) total++;
    }
    return { goal, total };
  }

  function monthStats(i) {
    const { y, m } = fromIndex(i);
    let goal = 0;
    let total = 0;
    for (let d = 1, n = daysInMonth(y, m); d <= n; d++) {
      const ds = dstr(y, m, d);
      const ids = dueIds(ds);
      goal += ids.length;
      total += ids.filter((id) => isDone(ds, id)).length;
    }
    return { goal, total };
  }

  // ---------- state ----------
  const state = {
    view: 'today',
    day: todayStr(),
    month: clamp(monthOf(todayStr()), RANGE_START, RANGE_END),
    scrollMonth: true, // jump the grid to today's column on next render
    taskDay: new Date().getDay(), // the weekday shown on the «المهام» screen
    editing: null, // the task form when open: { id: string | null, days: [0..6] }
  };
  let lastToday = state.day;

  // ---------- rendering ----------
  const bar = (a, b) => {
    const p = pct(a, b);
    return `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}"><i style="width:${p}%"></i></div>`;
  };

  // ---------- trend chart (the "pulse" under the Month grid and the Year list) ----------
  // One line of completion % over time. Time runs right-to-left, same as the grid.
  const charts = {}; // id -> geometry + points, used by the touch/hover readout
  const UNIT_DAY = { one: 'يوم', two: 'يومين', many: 'أيام' };
  const UNIT_WEEK = { one: 'أسبوع', two: 'أسبوعين', many: 'أسابيع' };
  // A percentage wrapped in isolate marks so nearby text cannot reorder it.
  const pctText = (p) => `\u2067${p}%\u2069`;
  const lastN = (k, u) => (k === 1 ? `آخر ${u.one}` : k === 2 ? `آخر ${u.two}` : `آخر ${k} ${u.many}`);

  // Compare the last `w` points with the `w` before them. vals = [{done, due}].
  function trendOf(vals, w) {
    const n = vals.length;
    const k = Math.min(w, Math.floor(n / 2));
    if (k < 1) return null;
    const share = (a) => {
      let done = 0;
      let due = 0;
      for (const v of a) { done += v.done; due += v.due; }
      return pct(done, due);
    };
    const recent = share(vals.slice(n - k));
    const prev = share(vals.slice(n - 2 * k, n - k));
    const diff = recent - prev;
    return { k, recent, prev, dir: diff >= 5 ? 'up' : diff <= -5 ? 'down' : 'flat' };
  }

  function trendHtml(t, unit) {
    if (!t) return '<p class="chart-sub">لسه مفيش بيانات كافية لمعرفة الاتجاه.</p>';
    const badge = {
      up: '<span class="trend trend-up">▲ في طلوع</span>',
      down: '<span class="trend trend-down">▼ في نزول</span>',
      flat: '<span class="trend">● ثابت</span>',
    }[t.dir];
    return `<p class="chart-sub">${badge} ${lastN(t.k, unit)}: <b>${pctText(t.recent)}</b> — قبلها: <b>${pctText(t.prev)}</b></p>`;
  }

  const chartWidth = () => clamp(Math.min(document.documentElement.clientWidth - 32, 760) - 26, 240, 734);

  // pts = [{ p: 0..100, tip }] for the slots that already happened; slots = all slots
  // on the x axis (so the line grows across the chart as time passes).
  // pending = the last point is today and still in progress: it is drawn as a dashed
  // step with a hollow dot, so an unfinished day does not look like a crash.
  function chartHtml(id, title, pts, slots, ticks, trend, emptyText, pending) {
    const head = `<h3 class="chart-title">${title}</h3>`;
    if (!pts.length) {
      delete charts[id];
      return `<div class="chart-card">${head}<p class="chart-sub">${emptyText}</p></div>`;
    }
    const W = chartWidth();
    const H = 190;
    const padL = 12;
    const padR = 40;
    const padT = 22;
    const padB = 26;
    const iw = W - padL - padR;
    const ih = H - padT - padB;
    const x = (i) => padL + iw - (slots > 1 ? i / (slots - 1) : 0) * iw;
    const y = (p) => padT + ih - (p / 100) * ih;
    const f = (n) => n.toFixed(1);
    charts[id] = { pts, slots, W, padL, iw, padT, ih };

    const grid = [0, 50, 100].map((g) => `<line class="ch-grid" x1="${padL}" x2="${padL + iw}" y1="${f(y(g))}" y2="${f(y(g))}"/>
      <text class="ch-axis" direction="rtl" text-anchor="end" x="${padL + iw + 6}" y="${f(y(g) + 4)}">${g}%</text>`).join('');
    const xLabels = ticks.map((t) => `<text class="ch-axis" text-anchor="middle" x="${f(x(t.i))}" y="${H - 8}">${t.label}</text>`).join('');

    const last = pts.length - 1;
    const solidEnd = pending ? last - 1 : last; // last point joined by the solid line
    const line = pts.slice(0, solidEnd + 1).map((pt, i) => `${i ? 'L' : 'M'}${f(x(i))} ${f(y(pt.p))}`).join(' ');
    const area = solidEnd > 0 ? `${line} L${f(x(solidEnd))} ${f(y(0))} L${f(x(0))} ${f(y(0))} Z` : '';
    const lx = x(last);
    const ly = y(pts[last].p);
    const dash = pending && last > 0
      ? `<path class="ch-line ch-pending" d="M${f(x(last - 1))} ${f(y(pts[last - 1].p))} L${f(lx)} ${f(ly)}"/>`
      : '';
    const edge = pending ? 34 : 16;
    const labelX = clamp(lx, padL + edge, padL + iw - edge);
    const labelY = ly - 10 < 12 ? ly + 20 : ly - 10;

    return `<div class="chart-card">
      ${head}
      ${trend}
      <p class="chart-read" data-chart-read="${id}" data-default="المس الخط أو مرّر عليه لمعرفة التفاصيل.">المس الخط أو مرّر عليه لمعرفة التفاصيل.</p>
      <svg class="chart" data-chart="${id}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${title}">
        ${grid}${xLabels}
        ${area ? `<path class="ch-area" d="${area}"/><path class="ch-line" d="${line}"/>` : ''}${dash}
        <line class="ch-cross" y1="${padT}" y2="${padT + ih}" x1="0" x2="0" style="display:none"/>
        <circle class="ch-dot${pending ? ' ch-dot-pending' : ''}" cx="${f(lx)}" cy="${f(ly)}" r="4.5"/>
        <text class="ch-value" direction="rtl" text-anchor="middle" x="${f(labelX)}" y="${f(labelY)}">${pending ? 'اليوم ' : ''}${pctText(pts[last].p)}</text>
        <circle class="ch-dot ch-hover" cx="0" cy="0" r="5.5" style="display:none"/>
      </svg>
    </div>`;
  }

  function chartPointer(e) {
    const svg = e.target.closest && e.target.closest('svg[data-chart]');
    if (!svg) return;
    const c = charts[svg.dataset.chart];
    if (!c) return;
    const r = svg.getBoundingClientRect();
    const px = (e.clientX - r.left) * (c.W / r.width);
    const raw = c.slots > 1 ? ((c.padL + c.iw - px) / c.iw) * (c.slots - 1) : 0;
    const i = clamp(Math.round(raw), 0, c.pts.length - 1);
    const cx = c.padL + c.iw - (c.slots > 1 ? i / (c.slots - 1) : 0) * c.iw;
    const cy = c.padT + c.ih - (c.pts[i].p / 100) * c.ih;
    const cross = svg.querySelector('.ch-cross');
    const dot = svg.querySelector('.ch-hover');
    cross.setAttribute('x1', cx);
    cross.setAttribute('x2', cx);
    cross.style.display = '';
    dot.setAttribute('cx', cx);
    dot.setAttribute('cy', cy);
    dot.style.display = '';
    $(`[data-chart-read="${svg.dataset.chart}"]`).textContent = ar(c.pts[i].tip);
  }

  function chartLeave(e) {
    const svg = e.target;
    if (!svg.matches || !svg.matches('svg[data-chart]')) return;
    svg.querySelector('.ch-cross').style.display = 'none';
    svg.querySelector('.ch-hover').style.display = 'none';
    const read = $(`[data-chart-read="${svg.dataset.chart}"]`);
    if (read) read.textContent = read.dataset.default;
  }

  function monthChart(i, days, t) {
    const { m } = fromIndex(i);
    const vals = [];
    const pts = [];
    for (const x of days) {
      if (x.future) break;
      const ids = dueIds(x.ds);
      const done = ids.filter((id) => isDone(x.ds, id)).length;
      const p = pct(done, ids.length);
      vals.push({ done, due: ids.length, today: x.ds === t });
      pts.push({ p, tip: `${DAY_NAMES[x.dow]} ${x.d} ${MONTH_NAMES[m]}: ${done} من ${ids.length} (${pctText(p)})` });
    }
    // Today is still in progress, so it is drawn but not used to judge the direction.
    const settled = vals.filter((v) => !v.today);
    const step = chartWidth() < 420 ? 5 : 2;
    const ticks = days.filter((x) => x.d === 1 || x.d % step === 0).map((x) => ({ i: x.d - 1, label: x.d }));
    return chartHtml('month', 'نبض الشهر — نسبة الإنجاز كل يوم', pts, days.length, ticks,
      trendHtml(trendOf(settled, 7), UNIT_DAY), 'الشهر لم يبدأ بعد.', settled.length < vals.length);
  }

  function yearChart() {
    const { min, max } = dayBounds();
    const t = todayStr();
    const pts = [];
    const vals = [];
    const ticks = [];
    let slots = 0;
    let seenMonth = -1;
    for (let start = min; start <= max; start = addDays(start, 7), slots++) {
      const end = addDays(start, 6) > max ? max : addDays(start, 6);
      // Label the first week that touches each month.
      const em = monthOf(end);
      if (em !== seenMonth) {
        seenMonth = em;
        ticks.push({ i: slots, label: MONTH_NAMES[fromIndex(em).m] });
      }
      if (start > t) continue;
      let done = 0;
      let due = 0;
      for (let ds = start; ds <= end && ds <= t; ds = addDays(ds, 1)) {
        const ids = dueIds(ds);
        due += ids.length;
        done += ids.filter((id) => isDone(ds, id)).length;
      }
      const p = pct(done, due);
      const a = parseYmd(start);
      const b = parseYmd(end);
      vals.push({ done, due });
      pts.push({ p, tip: `أسبوع ${a.getDate()} ${MONTH_NAMES[a.getMonth()]} – ${b.getDate()} ${MONTH_NAMES[b.getMonth()]}: ${done} من ${due} (${pctText(p)})` });
    }
    // Early on, show about 3 months of room instead of squeezing a few weeks into a
    // corner of the full range. The window widens as the weeks add up.
    const shown = clamp(pts.length, Math.min(13, slots), slots);
    const visible = ticks.filter((tk) => tk.i < shown);
    const room = Math.floor(chartWidth() / 60);
    const every = Math.max(1, Math.ceil(visible.length / room));
    return chartHtml('year', 'نبض السنة — نسبة الإنجاز كل أسبوع', pts, shown, visible.filter((_, k) => k % every === 0),
      trendHtml(trendOf(vals, 4), UNIT_WEEK), 'لم تبدأ الفترة بعد.');
  }

  function renderToday() {
    const ds = state.day;
    const t = todayStr();
    const future = ds > t;
    const ids = dueIds(ds);
    const done = ids.filter((id) => isDone(ds, id)).length;
    const { min, max } = dayBounds();

    const status = ds === t
      ? '<span class="pill pill-today">اليوم</span>'
      : future
        ? '<span class="pill">يوم قادم — للعرض فقط</span>'
        : '<span class="pill">يوم سابق — يمكنك التعديل</span>';

    const items = ids.map((id) => {
      const checked = isDone(ds, id);
      const task = config.tasks[id];
      const name = taskName(task, ds);
      // The link opens in a new tab and sits outside the label, so tapping it never ticks the task.
      const link = task.link
        ? `<a class="task-link" href="${esc(task.link)}" target="_blank" rel="noopener noreferrer" aria-label="فتح لينك ${esc(name)}">${ICON_LINK}</a>`
        : '';
      return `<li class="task-row"><label class="task${checked ? ' done' : ''}${future ? ' locked' : ''}">
        <input type="checkbox" class="cb" data-date="${ds}" data-id="${id}"${checked ? ' checked' : ''}${future ? ' disabled' : ''}>
        <span>${esc(name)}</span>
      </label>${link}</li>`;
    }).join('');

    $('#view-today').innerHTML = `
      <div class="nav">
        <button type="button" class="icon-btn" data-action="prev-day" aria-label="اليوم السابق"${ds <= min ? ' disabled' : ''}>${ICON_PREV}</button>
        <div class="nav-title">
          <h2>${DAY_NAMES[parseYmd(ds).getDay()]}</h2>
          <p>${formatLong(ds)}</p>
          ${status}
        </div>
        <button type="button" class="icon-btn" data-action="next-day" aria-label="اليوم التالي"${ds >= max ? ' disabled' : ''}>${ICON_NEXT}</button>
      </div>
      ${ds !== t ? '<button type="button" class="btn link" data-action="go-today">الرجوع إلى اليوم</button>' : ''}
      <div id="syncHint">${syncHint()}</div>
      <div class="progress">
        <div class="progress-text"><span>الإنجاز</span><strong>${done} / ${ids.length}</strong></div>
        ${bar(done, ids.length)}
      </div>
      <ul class="tasks">${items}</ul>`;
  }

  function renderMonth() {
    const el = $('#view-month');
    const i = state.month;
    const { y, m } = fromIndex(i);
    const t = todayStr();
    const { min, max } = monthBounds();

    const oldWrap = el.querySelector('.grid-wrap');
    const keep = oldWrap && !state.scrollMonth ? { left: oldWrap.scrollLeft, top: oldWrap.scrollTop } : null;

    const days = [];
    for (let d = 1, n = daysInMonth(y, m); d <= n; d++) {
      const ds = dstr(y, m, d);
      const dow = parseYmd(ds).getDay();
      days.push({ d, ds, dow, future: ds > t, cls: `${ds === t ? ' today' : ''}${dow === 5 ? ' fri' : ''}` });
    }

    const head = days.map((x) => `<th class="c${x.cls}" scope="col">
        <button type="button" class="daybtn" data-action="open-day" data-date="${x.ds}" aria-label="${DAY_NAMES[x.dow]} ${formatLong(x.ds)}">
          <span class="dow">${DAY_SHORT[x.dow]}</span><span class="dnum">${x.d}</span>
        </button></th>`).join('');

    let body = '';
    let monthTotal = 0;
    let monthGoal = 0;
    for (const id of S.monthRows(config, days.map((x) => x.ds))) {
      const task = config.tasks[id];
      let total = 0;
      let goal = 0;
      let cells = '';
      for (const x of days) {
        if (!isDue(x.ds, task.id)) {
          cells += `<td class="c off${x.cls}"></td>`;
          continue;
        }
        goal++;
        const checked = isDone(x.ds, task.id);
        if (checked) total++;
        cells += `<td class="c${x.cls}"><label class="hit"><input type="checkbox" class="cb" data-date="${x.ds}" data-id="${task.id}" aria-label="${esc(taskName(task, x.ds))} — ${x.d} ${MONTH_NAMES[m]}"${checked ? ' checked' : ''}${x.future ? ' disabled' : ''}></label></td>`;
      }
      monthTotal += total;
      monthGoal += goal;
      const p = pct(total, goal);
      body += `<tr>
        <th class="name" scope="row">${esc(task.name)}${nameNotes(task).map((n) => `<small class="name-note">${esc(n)}</small>`).join('')}<span class="mini"><i style="width:${p}%"></i></span></th>
        ${cells}
        <td class="num">${total}</td><td class="num">${goal}</td><td class="num">${p}%</td>
        <td class="barcol">${bar(total, goal)}</td>
      </tr>`;
    }

    const foot = days.map((x) => {
      const ids = dueIds(x.ds);
      const done = ids.filter((id) => isDone(x.ds, id)).length;
      return `<td class="c sum${x.cls}">${x.future ? '' : `${done}<small>\u200F/\u200F${ids.length}</small>`}</td>`;
    }).join('');

    const monthPct = pct(monthTotal, monthGoal);
    el.innerHTML = `
      <div class="nav">
        <button type="button" class="icon-btn" data-action="prev-month" aria-label="الشهر السابق"${i <= min ? ' disabled' : ''}>${ICON_PREV}</button>
        <div class="nav-title">
          <h2>${monthLabel(i)}</h2>
          <p>أنجزت ${monthTotal} من ${monthGoal} (${pctText(monthPct)})</p>
        </div>
        <button type="button" class="icon-btn" data-action="next-month" aria-label="الشهر التالي"${i >= max ? ' disabled' : ''}>${ICON_NEXT}</button>
      </div>
      <div class="grid-wrap" tabindex="0" aria-label="جدول الشهر">
        <table class="grid">
          <thead><tr>
            <th class="name" scope="col">المهمة</th>${head}
            <th class="num" scope="col">المنجز</th><th class="num" scope="col">الهدف</th><th class="num" scope="col">%</th><th class="barcol" scope="col">التقدّم</th>
          </tr></thead>
          <tbody>${body}</tbody>
          <tfoot><tr>
            <th class="name" scope="row">مجموع اليوم</th>${foot}
            <td class="num">${monthTotal}</td><td class="num">${monthGoal}</td><td class="num">${monthPct}%</td>
            <td class="barcol">${bar(monthTotal, monthGoal)}</td>
          </tr></tfoot>
        </table>
      </div>
      ${monthChart(i, days, t)}
      <p class="hint">الخانة الرمادية = المهمة غير مقرّرة في ذلك اليوم. الأيام القادمة للعرض فقط. اضغط على رقم اليوم لفتحه في صفحة «اليوم». المنجز والهدف والنسبة في آخر الجدول.</p>`;

    if (keep) {
      const wrap = el.querySelector('.grid-wrap');
      wrap.scrollLeft = keep.left;
      wrap.scrollTop = keep.top;
    }
  }

  function renderYear() {
    const { min, max } = monthBounds();
    const current = monthOf(todayStr());
    let rows = '';
    for (let i = min; i <= max; i++) {
      const s = monthStats(i);
      const label = i > current
        ? '<span class="yp muted">لم يبدأ</span>'
        : `<span class="yp">${pct(s.total, s.goal)}%</span>`;
      rows += `<li><button type="button" class="year-row${i === current ? ' current' : ''}" data-action="open-month" data-month="${i}">
        <span class="ym">${monthLabel(i)}</span>${bar(s.total, s.goal)}${label}
      </button></li>`;
    }

    $('#view-year').innerHTML = `
      <h2 class="section-title">ملخص الشهور</h2>
      <p class="hint">نسبة الإنجاز الكلية لكل شهر. اضغط على الشهر لفتحه.</p>
      <ul class="year">${rows}</ul>
      ${yearChart()}
      ${achievementsHtml()}`;
  }

  // Tasks finished for good, grouped by the year they were finished in.
  function achievementsHtml() {
    const done = S.achievements(config);
    if (!done.length) {
      return `<h2 class="section-title">الإنجازات</h2>
        <p class="hint">لما تخلّص حاجة للأبد (كورس، بلاي ليست، كتاب) افتحها من شاشة «المهام» ودوس «خلّصتها للأبد». هتتشال من الأيام وتتسجّل هنا.</p>`;
    }
    const times = {}; // how many days each task was ticked
    for (const key of Object.keys(ticks)) { const id = key.slice(11); times[id] = (times[id] || 0) + 1; }
    const years = [...new Set(done.map((t) => t.completed.slice(0, 4)))];
    return `<h2 class="section-title">الإنجازات</h2>` + years.map((y) => {
      const list = done.filter((t) => t.completed.startsWith(y));
      const items = list.map((t) => `<li class="ach">
          <span class="ach-mark" aria-hidden="true">✓</span>
          <span class="ach-text"><b>${esc(t.name)}</b><small>خلصت يوم ${formatLong(t.completed)} · اتعملت ${times[t.id] || 0} يوم</small></span>
          ${t.link ? `<a class="task-link" href="${esc(t.link)}" target="_blank" rel="noopener noreferrer" aria-label="فتح لينك ${esc(t.name)}">${ICON_LINK}</a>` : ''}
          <button type="button" class="btn small" data-action="task-restore" data-id="${t.id}">تراجع</button>
        </li>`).join('');
      return `<h3 class="ach-year">${y} <small>(${list.length})</small></h3><ul class="ach-list">${items}</ul>`;
    }).join('');
  }

  // ---------- settings screen: account, backup ----------
  function renderSettings() {
    $('#view-settings').innerHTML = `
      <h2 class="section-title">الإعدادات</h2>
      <h3 class="sub-title">الحفظ على حسابك</h3>
      <div class="sync-card" id="syncBox">${syncBox()}</div>
      <h3 class="sub-title">النسخ الاحتياطي</h3>
      <p class="hint">نسخة يدوية في ملف، كاحتياط إضافي: صدّر ملفًا هنا، وتقدر تستورده على أي جهاز.</p>
      <div class="row">
        <button type="button" class="btn primary" data-action="export">تصدير نسخة احتياطية</button>
        <button type="button" class="btn" data-action="import">استيراد نسخة احتياطية</button>
      </div>
      <p class="hint">عدد العلامات المحفوظة: ${Object.keys(ticks).length}</p>`;
  }

  // ---------- «المهام» screen: add, edit, delete, and drag to reorder ----------
  let drag = null;    // a row being dragged: { li, list, pointerId }
  let pending = null; // a finger resting on a handle, not yet a drag: { handle, pointerId, x, y, timer }
  const HOLD_MS = 300;  // how long a finger must rest on the handle before the row lifts
  const HOLD_SLOP = 10; // moving further than this (px) first means "scrolling", not "dragging"

  function renderTasks(force) {
    const el = $('#view-tasks');
    // Leave an open form or a row in mid-drag alone when something else redraws the page.
    if (!force && (drag || (state.editing && el.querySelector('form[data-edit]')))) return;
    if (state.editing) { el.innerHTML = taskForm(); return; }

    // A task finished today stays due today (so its last tick counts) but no longer belongs in this list.
    const ids = S.versionFor(config, todayStr()).days[state.taskDay].filter((id) => !config.tasks[id].completed);
    const chips = WEEK_ORDER.map((d) => `<button type="button" class="chip${d === state.taskDay ? ' on' : ''}" data-action="task-day" data-dow="${d}" aria-pressed="${d === state.taskDay}">${DAY_NAMES[d]}</button>`).join('');
    const rows = ids.map((id, i) => {
      const task = config.tasks[id];
      const name = esc(nameOn(task, state.taskDay));
      return `<li class="task-edit" data-id="${id}">
        <button type="button" class="handle" aria-label="ترتيب ${name}: اضغط مطوّلًا ثم اسحب">${ICON_GRIP}</button>
        <span class="tname">${name}</span>
        ${task.link ? `<span class="has-link" title="فيها لينك">${ICON_LINK}</span>` : ''}
        <button type="button" class="icon-btn small move" data-action="task-up" data-id="${id}" aria-label="تحريك ${name} لأعلى"${i === 0 ? ' disabled' : ''}>${ICON_UP}</button>
        <button type="button" class="icon-btn small move" data-action="task-down" data-id="${id}" aria-label="تحريك ${name} لأسفل"${i === ids.length - 1 ? ' disabled' : ''}>${ICON_DOWN}</button>
        <button type="button" class="icon-btn small" data-action="task-edit" data-id="${id}" aria-label="تعديل ${name}">${ICON_EDIT}</button>
      </li>`;
    }).join('');

    el.innerHTML = `
      <h2 class="section-title">المهام</h2>
      <p class="hint">اختر اليوم، ثم رتّب مهامه بالسهمين، أو اضغط مطوّلًا على المقبض واسحب. أي تعديل يبدأ من النهارده، والأيام اللي فاتت بتفضل زي ما هي.</p>
      <div class="chips">${chips}</div>
      <ul class="tasks" id="sortList">${rows}</ul>
      ${ids.length ? '' : '<p class="hint">لا توجد مهام في هذا اليوم.</p>'}
      <button type="button" class="btn primary" data-action="task-new">+ مهمة جديدة</button>`;
  }

  function taskForm() {
    const { id, days } = state.editing;
    const task = id ? config.tasks[id] : { name: '', link: '' };
    const altDay = task.nameByDay ? Object.keys(task.nameByDay)[0] : '';
    const altName = altDay !== '' ? task.nameByDay[altDay] : '';
    const chips = WEEK_ORDER.map((d) => `<button type="button" class="chip${days.includes(d) ? ' on' : ''}" data-action="form-day" data-dow="${d}" aria-pressed="${days.includes(d)}">${DAY_NAMES[d]}</button>`).join('');
    const options = WEEK_ORDER.map((d) => `<option value="${d}"${String(d) === String(altDay) ? ' selected' : ''}>${DAY_NAMES[d]}</option>`).join('');
    return `<form class="task-form" data-edit novalidate>
      <h2 class="section-title">${id ? 'تعديل مهمة' : 'مهمة جديدة'}</h2>
      <label class="field"><span>الاسم</span>
        <input type="text" name="name" maxlength="${S.MAX_NAME}" value="${esc(task.name)}" autocomplete="off" enterkeyhint="done"></label>
      <div class="field"><span>الأيام</span><div class="chips">${chips}</div></div>
      <label class="field"><span>لينك (اختياري)</span>
        <input type="url" name="link" inputmode="url" dir="ltr" placeholder="https://quran.com/18" value="${esc(task.link || '')}" autocomplete="off" autocapitalize="off"></label>
      <div class="field"><span>اسم مختلف ليوم معين (اختياري)</span>
        <div class="alt">
          <select name="altDay" aria-label="اليوم"><option value="">بدون</option>${options}</select>
          <input type="text" name="altName" maxlength="${S.MAX_NAME}" value="${esc(altName)}" placeholder="الاسم في ذلك اليوم" aria-label="الاسم في ذلك اليوم" autocomplete="off">
        </div>
      </div>
      <p class="form-error" id="formError" role="alert" hidden></p>
      <div class="row">
        <button type="submit" class="btn primary">حفظ</button>
        <button type="button" class="btn" data-action="form-cancel">إلغاء</button>
      </div>
      ${id ? `<button type="button" class="btn finish" data-action="task-complete">✓ خلّصتها للأبد</button>
      <p class="hint">للحاجات اللي ليها نهاية (كورس، بلاي ليست): هتتشال من الأيام من بكرة وتتسجّل في إنجازاتك في صفحة «السنة».</p>
      <button type="button" class="btn danger" data-action="task-delete">مسح المهمة</button>` : ''}
    </form>`;
  }

  function submitTaskForm(form) {
    const error = (msg, field) => {
      const box = $('#formError');
      box.textContent = msg;
      box.hidden = false;
      if (field) form.elements[field].focus();
    };
    const altDay = form.elements.altDay.value;
    const altName = form.elements.altName.value.trim();
    if ((altDay === '') !== (altName === '')) {
      return error('للاسم المختلف: اختر اليوم واكتب الاسم، أو اترك الاتنين فاضيين.', altDay === '' ? 'altDay' : 'altName');
    }
    const result = S.saveTask(config, todayStr(), {
      id: state.editing.id,
      name: form.elements.name.value,
      days: state.editing.days,
      link: form.elements.link.value,
      nameByDay: altDay === '' ? null : { [altDay]: altName },
    });
    if (result.error === 'name') return error('اكتب اسم المهمة.', 'name');
    if (result.error === 'days') return error('اختر يومًا واحدًا على الأقل.');
    if (result.error === 'link') return error('اللينك غير صحيح. مثال: https://quran.com/18', 'link');
    config = result.cfg;
    const saved = saveConfig();
    state.editing = null;
    render();
    toast(saved ? 'تم الحفظ' : 'تم الحفظ لكن تعذّر التخزين على هذا الجهاز');
  }

  // Move one row up (-1) or down (+1) by exactly one place.
  function moveTask(id, step) {
    const li = document.querySelector(`#sortList > li[data-id="${id}"]`);
    const other = li && (step < 0 ? li.previousElementSibling : li.nextElementSibling);
    if (!other) return;
    li.parentElement.insertBefore(li, step < 0 ? other : other.nextElementSibling);
    commitOrder();
    render();
    // Keep the same button under the finger so it can be pressed again; if it is now at the
    // end of the list and disabled, fall back to the opposite one.
    const sel = (a) => `#sortList > li[data-id="${id}"] [data-action="${a}"]:not(:disabled)`;
    const again = document.querySelector(sel(step < 0 ? 'task-up' : 'task-down')) || document.querySelector(sel(step < 0 ? 'task-down' : 'task-up'));
    if (again) again.focus({ preventScroll: true });
  }

  // Save the order the rows are in now (after a drag or an arrow).
  function commitOrder() {
    const shown = [...document.querySelectorAll('#sortList > li')].map((li) => li.dataset.id);
    const hidden = S.versionFor(config, todayStr()).days[state.taskDay].filter((id) => !shown.includes(id)); // finished today
    const next = S.reorder(config, todayStr(), state.taskDay, shown.concat(hidden));
    if (next === config) return;
    config = next;
    saveConfig();
  }

  function scrollGridToToday() {
    const wrap = $('#view-month .grid-wrap');
    if (!wrap) return;
    const cell = wrap.querySelector('thead th.today');
    wrap.scrollTop = 0;
    wrap.scrollLeft = 0;
    if (cell) cell.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  function render() {
    renderToday();
    renderMonth();
    renderYear();
    renderTasks();
    renderSettings();
    for (const v of ['today', 'month', 'year', 'tasks', 'settings']) $(`#view-${v}`).hidden = v !== state.view;
    for (const b of document.querySelectorAll('.tabbar button, .topbar [data-view]')) {
      if (b.dataset.view === state.view) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    arabize($('main'));
    document.body.dataset.view = state.view; // lets CSS widen the page for the Month grid
    $('#storageWarning').hidden = storageOk;
    if (state.view === 'month' && state.scrollMonth) {
      scrollGridToToday();
      state.scrollMonth = false;
    }
  }

  // ---------- theme ----------
  function applyTheme() {
    const root = document.documentElement;
    root.dataset.theme = prefs.theme;
    $('#themeBtn').textContent = THEME_LABEL[prefs.theme];
    const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
    if (bg) $('meta[name="theme-color"]').setAttribute('content', bg);
  }

  // ---------- toast ----------
  let toastTimer = 0;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = ar(msg);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
  }

  // ---------- backup ----------
  function exportBackup() {
    const data = {
      app: 'habit-tracker',
      version: 1,
      exportedAt: new Date().toISOString(),
      config, // the tasks and weekly schedule
      ticks,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `habit-tracker-backup-${todayStr()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(`تم تصدير ${Object.keys(ticks).length} علامة`);
  }

  async function importBackup(file) {
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch (e) {
      toast('تعذّرت قراءة الملف: ليس ملف JSON صالحًا');
      return;
    }
    const incoming = data && data.app === 'habit-tracker' ? cleanTicks(data.ticks) : null;
    if (!incoming) {
      toast('هذا الملف ليس نسخة احتياطية من متتبّع العادات');
      return;
    }
    const before = Object.keys(ticks).length;
    const after = Object.keys(incoming).length;
    const ok = window.confirm(ar(
      `سيتم استبدال بياناتك الحالية (${before} علامة) ببيانات الملف (${after} علامة)، ومعها قائمة المهام لو الملف فيه قائمة.\n` +
      'لا يمكن التراجع عن ذلك. هل تريد المتابعة؟'
    ));
    if (!ok) return;
    ticks = incoming;
    // A backup made after the «المهام» screen existed also carries the task list.
    const cfg = S.normalize(data.config);
    if (cfg) { config = cfg; config.at = Math.max(Date.now(), cfg.at + 1); saveConfig(); }
    state.editing = null;
    const saved = saveTicks();
    render();
    toast(saved ? `تم الاستيراد: ${after} علامة` : 'تم الاستيراد لكن تعذّر الحفظ على هذا الجهاز');
  }

  // ---------- events ----------
  document.addEventListener('change', (e) => {
    const cb = e.target.closest('input.cb[data-date]');
    if (!cb) return;
    setDone(cb.dataset.date, cb.dataset.id, cb.checked);
    render(); // also puts the box back if the change was refused
  });

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn || btn.disabled) return;
    const days = dayBounds();
    const months = monthBounds();

    switch (btn.dataset.action) {
      case 'tab':
        state.view = btn.dataset.view;
        if (state.view === 'month') state.scrollMonth = true;
        window.scrollTo(0, 0);
        break;
      case 'prev-day': state.day = clamp(addDays(state.day, -1), days.min, days.max); break;
      case 'next-day': state.day = clamp(addDays(state.day, 1), days.min, days.max); break;
      case 'go-today': state.day = todayStr(); break;
      case 'open-day':
        state.day = btn.dataset.date;
        state.view = 'today';
        window.scrollTo(0, 0);
        break;
      case 'prev-month': state.month = clamp(state.month - 1, months.min, months.max); state.scrollMonth = true; break;
      case 'next-month': state.month = clamp(state.month + 1, months.min, months.max); state.scrollMonth = true; break;
      case 'open-month':
        state.month = clamp(Number(btn.dataset.month), months.min, months.max);
        state.view = 'month';
        state.scrollMonth = true;
        window.scrollTo(0, 0);
        break;
      case 'theme':
        prefs.theme = THEMES[(THEMES.indexOf(prefs.theme) + 1) % THEMES.length];
        writeJson(PREFS_KEY, prefs);
        applyTheme();
        return;
      case 'task-day': state.taskDay = Number(btn.dataset.dow); break;
      case 'task-up': moveTask(btn.dataset.id, -1); return;
      case 'task-down': moveTask(btn.dataset.id, 1); return;
      case 'task-new':
        state.editing = { id: null, days: [state.taskDay] };
        renderTasks(true);
        $('#view-tasks input[name="name"]').focus();
        window.scrollTo(0, 0);
        return;
      case 'task-edit':
        state.editing = { id: btn.dataset.id, days: S.daysOf(config, todayStr(), btn.dataset.id) };
        renderTasks(true);
        window.scrollTo(0, 0);
        return;
      case 'form-day': {
        const d = Number(btn.dataset.dow);
        const list = state.editing.days;
        const on = !list.includes(d);
        if (on) list.push(d); else list.splice(list.indexOf(d), 1);
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', String(on));
        return;
      }
      case 'form-cancel': state.editing = null; break;
      case 'task-delete': {
        const task = config.tasks[state.editing.id];
        if (!window.confirm(ar(`مسح «${task.name}»؟\nهتختفي من النهارده وطالع. الأيام اللي فاتت وعلاماتها هتفضل زي ما هي.`))) return;
        config = S.deleteTask(config, todayStr(), task.id);
        saveConfig();
        state.editing = null;
        break;
      }
      case 'task-complete': {
        const task = config.tasks[state.editing.id];
        if (!window.confirm(ar(`خلّصت «${task.name}» للأبد؟\nهتتشال من الأيام من بكرة، وتتسجّل في إنجازاتك. تقدر تتراجع من صفحة «السنة».`))) return;
        config = S.completeTask(config, todayStr(), task.id);
        saveConfig();
        state.editing = null;
        render();
        toast('مبروك! اتسجّلت في إنجازاتك');
        return;
      }
      case 'task-restore': {
        const task = config.tasks[btn.dataset.id];
        if (!task || !window.confirm(ar(`ترجّع «${task.name}» للأيام تاني؟ هتتشال من الإنجازات.`))) return;
        config = S.restoreTask(config, todayStr(), task.id);
        saveConfig();
        break;
      }
      case 'sync-in': if (bridge.signIn) bridge.signIn(); return;
      case 'sync-out': if (bridge.signOut) bridge.signOut(); return;
      case 'export': exportBackup(); return;
      case 'import': $('#importFile').click(); return;
      default: return;
    }
    render();
  });

  $('#importFile').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = ''; // so picking the same file again still fires
    if (file) importBackup(file);
  });

  document.addEventListener('submit', (e) => {
    const form = e.target.closest('form[data-edit]');
    if (!form) return;
    e.preventDefault();
    submitTaskForm(form);
  });

  // Drag a row by its handle to reorder that day's tasks.
  // With a mouse the row lifts at once. With a finger it lifts only after resting on the handle
  // for a moment: a swipe that starts on a handle scrolls the page as usual and moves nothing.
  const cancelPending = () => { if (pending) { clearTimeout(pending.timer); pending = null; } };
  function startDrag(handle, pointerId) {
    const li = handle.closest('li');
    if (!li || !li.isConnected) return;
    drag = { li, list: li.parentElement, pointerId };
    try { handle.setPointerCapture(pointerId); } catch (err) { /* ignore */ }
    li.classList.add('dragging');
    try { if (navigator.vibrate) navigator.vibrate(12); } catch (err) { /* ignore */ }
  }
  document.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest && e.target.closest('#sortList .handle');
    if (!handle || drag || pending) return;
    if (e.pointerType === 'mouse') {
      if (e.button !== 0) return;
      startDrag(handle, e.pointerId);
      e.preventDefault();
      return;
    }
    const id = e.pointerId;
    pending = { handle, pointerId: id, x: e.clientX, y: e.clientY, timer: setTimeout(() => { pending = null; startDrag(handle, id); }, HOLD_MS) };
  });
  // Once a row is lifted, the finger moves the row, not the page.
  document.addEventListener('touchmove', (e) => { if (drag && e.cancelable) e.preventDefault(); }, { passive: false });
  document.addEventListener('contextmenu', (e) => { if (e.target.closest && e.target.closest('#sortList .handle')) e.preventDefault(); });
  document.addEventListener('pointermove', (e) => {
    if (pending && e.pointerId === pending.pointerId && Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > HOLD_SLOP) cancelPending();
    if (!drag || e.pointerId !== drag.pointerId) return;
    // Put the row before the first other row whose middle is below the pointer.
    let before = null;
    for (const row of drag.list.children) {
      if (row === drag.li) continue;
      const r = row.getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) { before = row; break; }
    }
    if (before !== drag.li.nextElementSibling) drag.list.insertBefore(drag.li, before);
    // Near the top or bottom edge: scroll so a long list can be reordered end to end.
    if (e.clientY < 70) window.scrollBy(0, -14);
    else if (e.clientY > window.innerHeight - 130) window.scrollBy(0, 14);
  });
  const endDrag = (e) => {
    if (pending && e.pointerId === pending.pointerId) cancelPending();
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag.li.classList.remove('dragging');
    drag = null;
    commitOrder();
    render();
  };
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);


  // Chart readout: works with a finger or a mouse.
  document.addEventListener('pointermove', chartPointer);
  document.addEventListener('pointerdown', chartPointer);
  document.addEventListener('pointerleave', chartLeave, true);

  // The chart is drawn for the current page width, so redraw when the width changes.
  let lastWidth = window.innerWidth;
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    if (window.innerWidth === lastWidth) return; // phones fire resize when the address bar hides
    lastWidth = window.innerWidth;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(render, 150);
  });

  // Coming back to the page after midnight: move on to the new day.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    const t = todayStr();
    if (t !== lastToday) {
      if (state.day === lastToday) state.day = t;
      lastToday = t;
    }
    render();
  });

  // Another tab of this page changed the data.
  window.addEventListener('storage', (e) => {
    if (e.key !== TICKS_KEY) return;
    ticks = cleanTicks(readJson(TICKS_KEY)) || {};
    render();
  });

  applyTheme();
  render();
})();
