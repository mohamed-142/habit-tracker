'use strict';

// Habit tracker. Data comes from tasks.js (TASKS, SCHEDULE, RANGE).
// Ticks live in one localStorage entry: { "2027-01-15|fajr": true, ... }.
// Every view reads and writes that same object.

(() => {
  const TICKS_KEY = 'habit-tracker:ticks:v1';
  const PREFS_KEY = 'habit-tracker:prefs:v1';

  const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const DAY_SHORT = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
  const MONTH_NAMES = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const THEMES = ['light', 'dark'];
  const THEME_LABEL = { light: 'المظهر: فاتح', dark: 'المظهر: داكن' };

  // In RTL "previous" sits on the right, so its arrow points right.
  const ICON_PREV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
  const ICON_NEXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';

  const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
  for (const [dow, ids] of Object.entries(SCHEDULE)) {
    for (const id of ids) {
      if (!TASK_BY_ID.has(id)) console.warn(`tasks.js: SCHEDULE[${dow}] uses unknown task id "${id}"`);
    }
  }

  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
  const dueIds = (ds) => (SCHEDULE[parseYmd(ds).getDay()] || []).filter((id) => TASK_BY_ID.has(id));
  const isDue = (ds, id) => dueIds(ds).includes(id);
  const isDone = (ds, id) => ticks[`${ds}|${id}`] === true;
  const isFuture = (ds) => ds > todayStr();
  const pct = (a, b) => (b ? Math.round((a * 100) / b) : 0);

  // The one place a tick changes. Returns false when the change is not allowed.
  function setDone(ds, id, done) {
    if (isFuture(ds) || !isDue(ds, id)) return false;
    const key = `${ds}|${id}`;
    if (done) ticks[key] = true;
    else delete ticks[key];
    if (!writeJson(TICKS_KEY, ticks)) toast('تعذّر الحفظ — العلامة لن تبقى بعد إعادة التحميل');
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
    let goal = 0;
    let total = 0;
    for (const t of TASKS) {
      const s = taskStats(i, t.id);
      goal += s.goal;
      total += s.total;
    }
    return { goal, total };
  }

  // ---------- state ----------
  const state = {
    view: 'today',
    day: todayStr(),
    month: clamp(monthOf(todayStr()), RANGE_START, RANGE_END),
    scrollMonth: true, // jump the grid to today's column on next render
  };
  let lastToday = state.day;

  // ---------- rendering ----------
  const bar = (a, b) => {
    const p = pct(a, b);
    return `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}"><i style="width:${p}%"></i></div>`;
  };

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
      return `<li><label class="task${checked ? ' done' : ''}${future ? ' locked' : ''}">
        <input type="checkbox" class="cb" data-date="${ds}" data-id="${id}"${checked ? ' checked' : ''}${future ? ' disabled' : ''}>
        <span>${esc(TASK_BY_ID.get(id).name)}</span>
      </label></li>`;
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
      <div class="progress">
        <div class="progress-text"><span>الإنجاز</span><strong dir="ltr">${done} / ${ids.length}</strong></div>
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
    for (const task of TASKS) {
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
        cells += `<td class="c${x.cls}"><label class="hit"><input type="checkbox" class="cb" data-date="${x.ds}" data-id="${task.id}" aria-label="${esc(task.name)} — ${x.d} ${MONTH_NAMES[m]}"${checked ? ' checked' : ''}${x.future ? ' disabled' : ''}></label></td>`;
      }
      monthTotal += total;
      monthGoal += goal;
      const p = pct(total, goal);
      body += `<tr>
        <th class="name" scope="row">${esc(task.name)}<span class="mini"><i style="width:${p}%"></i></span></th>
        ${cells}
        <td class="num">${total}</td><td class="num">${goal}</td><td class="num" dir="ltr">${p}%</td>
        <td class="barcol">${bar(total, goal)}</td>
      </tr>`;
    }

    const foot = days.map((x) => {
      const ids = dueIds(x.ds);
      const done = ids.filter((id) => isDone(x.ds, id)).length;
      return `<td class="c sum${x.cls}">${x.future ? '' : `<span dir="ltr">${done}<small>/${ids.length}</small></span>`}</td>`;
    }).join('');

    const monthPct = pct(monthTotal, monthGoal);
    el.innerHTML = `
      <div class="nav">
        <button type="button" class="icon-btn" data-action="prev-month" aria-label="الشهر السابق"${i <= min ? ' disabled' : ''}>${ICON_PREV}</button>
        <div class="nav-title">
          <h2>${monthLabel(i)}</h2>
          <p>أنجزت ${monthTotal} من ${monthGoal} <span dir="ltr">(${monthPct}%)</span></p>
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
            <td class="num">${monthTotal}</td><td class="num">${monthGoal}</td><td class="num" dir="ltr">${monthPct}%</td>
            <td class="barcol">${bar(monthTotal, monthGoal)}</td>
          </tr></tfoot>
        </table>
      </div>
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
        : `<span class="yp" dir="ltr">${pct(s.total, s.goal)}%</span>`;
      rows += `<li><button type="button" class="year-row${i === current ? ' current' : ''}" data-action="open-month" data-month="${i}">
        <span class="ym">${monthLabel(i)}</span>${bar(s.total, s.goal)}${label}
      </button></li>`;
    }

    $('#view-year').innerHTML = `
      <h2 class="section-title">ملخص الشهور</h2>
      <p class="hint">نسبة الإنجاز الكلية لكل شهر. اضغط على الشهر لفتحه.</p>
      <ul class="year">${rows}</ul>
      <h2 class="section-title">النسخ الاحتياطي</h2>
      <p class="hint">البيانات محفوظة على هذا الجهاز فقط. لنقلها بين الهاتف واللابتوب: صدّر ملفًا هنا ثم استورده على الجهاز الآخر.</p>
      <div class="row">
        <button type="button" class="btn primary" data-action="export">تصدير نسخة احتياطية</button>
        <button type="button" class="btn" data-action="import">استيراد نسخة احتياطية</button>
      </div>
      <p class="hint">عدد العلامات المحفوظة: ${Object.keys(ticks).length}</p>`;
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
    for (const v of ['today', 'month', 'year']) $(`#view-${v}`).hidden = v !== state.view;
    for (const b of document.querySelectorAll('.tabbar button')) {
      if (b.dataset.view === state.view) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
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
    el.textContent = msg;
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
      tasks: TASKS.map((t) => ({ id: t.id, name: t.name })), // for humans; import ignores it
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
    const ok = window.confirm(
      `سيتم استبدال بياناتك الحالية (${before} علامة) ببيانات الملف (${after} علامة).\n` +
      'لا يمكن التراجع عن ذلك. هل تريد المتابعة؟'
    );
    if (!ok) return;
    ticks = incoming;
    const saved = writeJson(TICKS_KEY, ticks);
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
