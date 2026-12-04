// ============================================================
//  The DEFAULT schedule: what a device shows before anything is edited.
//  Day to day, tasks are added, edited, reordered and deleted from the «المهام» screen
//  in the app. Once that screen has been used, the saved list wins and this file is
//  ignored on that device (and on every device signed in to the same account).
// ============================================================

// Every unique task, once.
//   id   = permanent key used in saved data. NEVER change an id after you start
//          ticking, or that task's history is lost. Use a-z, 0-9, _ or - only.
//   name = what you see on screen. Rename it any time; history is kept.
//   nameByDay (optional) = a different name on some weekdays, e.g. { 5: '...' } for Friday.
//          It is still the same task with the same id; only the text changes on that day.
// The order here is the row order in the Month view.
const TASKS = [
  { id: 'fajr',          name: 'صلاة الفجر' },
  { id: 'azkar_morning', name: 'أذكار الصباح' },
  { id: 'duha',          name: 'صلاة الضحى' },
  { id: 'salawat',       name: '١٠٠٠ صلاة على النبي', nameByDay: { 5: '٢٠٠٠ صلاة على النبي' } },
  { id: 'istighfar',     name: '٥٠٠ استغفار' },
  { id: 'quran_review',  name: 'مراجعة نص ساعة قرآن' },
  { id: 'reading',       name: 'قراءة نصف ساعة' },
  { id: 'courses',       name: 'ساعتين كورسات ومذاكرة' },
  { id: 'sheikh_karim',  name: 'الشيخ كريم' },
  { id: 'sport',         name: 'رياضة (محو الأمية التربوية)' },
  { id: 'family_rest',   name: 'راحة مع الأهل' },
  { id: 'help_dad',      name: 'مساعدة بابا في المحل' },
  { id: 'kahf',          name: 'سورة الكهف' },
  { id: 'islah_hadith',  name: 'أحاديث إصلاح القلوب' },
  { id: 'zad_maad',      name: 'زاد المعاد في هدي خير العباد' },
  { id: 'umdat_ahkam',   name: 'عمدة الأحكام من كلام خير الأنام' },
  { id: 'tasmee',        name: 'تسميع قرآن لعبدالرحمن' },
  { id: 'go_out',        name: 'اخرج شوية' },
  { id: 'azkar_evening', name: 'أذكار المساء' },
  { id: 'qiyam',         name: 'قيام الليل' },
];

// Which tasks are due on which weekday, in the order shown in the Today view.
// Keys match JavaScript's Date.getDay(): 0 = Sunday … 6 = Saturday.
const SCHEDULE = {
  // الأحد
  0: ['fajr', 'azkar_morning', 'duha', 'salawat', 'istighfar', 'quran_review', 'reading', 'courses', 'azkar_evening', 'islah_hadith', 'qiyam'],
  // الاثنين
  1: ['fajr', 'azkar_morning', 'duha', 'salawat', 'istighfar', 'quran_review', 'reading', 'courses', 'azkar_evening', 'help_dad', 'qiyam'],
  // الثلاثاء
  2: ['fajr', 'azkar_morning', 'duha', 'salawat', 'istighfar', 'quran_review', 'reading', 'sheikh_karim', 'sport', 'islah_hadith', 'azkar_evening', 'qiyam'],
  // الأربعاء
  3: ['fajr', 'azkar_morning', 'duha', 'salawat', 'istighfar', 'quran_review', 'reading', 'family_rest', 'azkar_evening', 'courses', 'qiyam'],
  // الخميس
  4: ['fajr', 'azkar_morning', 'duha', 'salawat', 'istighfar', 'quran_review', 'reading', 'sport', 'azkar_evening', 'help_dad', 'qiyam'],
  // الجمعة
  5: ['fajr', 'azkar_morning', 'duha', 'salawat', 'istighfar', 'quran_review', 'reading', 'courses', 'kahf', 'islah_hadith', 'azkar_evening', 'zad_maad', 'qiyam'],
  // السبت
  6: ['fajr', 'azkar_morning', 'duha', 'salawat', 'istighfar', 'quran_review', 'reading', 'sport', 'courses', 'umdat_ahkam', 'azkar_evening', 'tasmee', 'go_out', 'qiyam'],
};

// First and last month shown in the Month and Year views (YYYY-MM, inclusive).
const RANGE = { start: '2026-12', end: '2027-12' };
