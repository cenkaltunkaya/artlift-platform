import { istanbulDate } from './quote.js';
import { taskDueIso } from './task.js';
import { addDays } from './workhours.js';

/**
 * Görevler 3. adım (24.12.2026, Cenk'in onayladığı plan): tekrarlayan görev ve hızlı eklemede tarih tanıma.
 * Kurallar docs/01 "Görev: Todoist düzeni" → "Tekrarlayan görev" ve "Hızlı eklemede tarih tanıma".
 */

/** Tekrar: her gün, hafta içi her gün, her hafta, her ay, her yıl. */
export const TASK_RECURRENCES = ['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const;
export type TaskRecurrence = (typeof TASK_RECURRENCES)[number];

/** Görev eki: fotoğraf veya PDF, görev başına en çok 10 dosya, dosya başına 10 MB. */
export const TASK_FILE_MAX = 10;
export const TASK_FILE_MAX_BYTES = 10 * 1024 * 1024;

const istanbulTime = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Istanbul' }).format(d);
/** 0 = pazartesi … 6 = pazar. */
const weekday = (date: string) => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Tarihi aya/yıla göre ileri al; ayın 31'i kısa ayda ayın son gününe iner. Gün `anchorDay` ile korunur. */
function addMonths(date: string, n: number, anchorDay: number) {
  const [y, m] = date.split('-').map(Number) as [number, number];
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const d = Math.min(anchorDay, daysInMonth(ny, nm));
  return `${ny}-${String(nm).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function step(date: string, rule: TaskRecurrence, anchorDay: number): string {
  switch (rule) {
    case 'DAILY':
      return addDays(date, 1);
    case 'WEEKDAYS': {
      let d = addDays(date, 1);
      while (weekday(d) >= 5) d = addDays(d, 1);
      return d;
    }
    case 'WEEKLY':
      return addDays(date, 7);
    case 'MONTHLY':
      return addMonths(date, 1, anchorDay);
    case 'YEARLY':
      return addMonths(date, 12, anchorDay);
  }
}

/**
 * Tamamlanan tekrarlayan görevin bir sonraki son zamanı (Türkiye saatiyle aynı saat). Görev gecikmişse birikmez:
 * bugünden sonraki ilk tekrar günü seçilir (her gün tekrarlayan ve 3 gün geciken görev yarına geçer).
 */
export function nextTaskDue(dueAt: Date, rule: TaskRecurrence, now: Date = new Date()): Date {
  const time = istanbulTime(dueAt);
  let date = istanbulDate(dueAt);
  const anchorDay = Number(date.slice(8, 10));
  const today = istanbulDate(now);
  // En az bir adım; sonra bugünü geçene kadar.
  do date = step(date, rule, anchorDay);
  while (date <= today);
  return new Date(taskDueIso(date, time));
}

// ---------- Hızlı eklemede tarih tanıma ----------

export type QuickTaskParse = {
  /** Tarih/saat sözcükleri çıkarılmış başlık. */
  title: string;
  date: string | null;
  time: string | null;
  recurrence: TaskRecurrence | null;
  /** Tanınan parçalar (ekranda gösterilir). */
  matched: string[];
};

const WEEKDAYS: Record<string, number> = { pazartesi: 0, salı: 1, sali: 1, çarşamba: 2, carsamba: 2, perşembe: 3, persembe: 3, cuma: 4, cumartesi: 5, pazar: 6 };
const MONTHS: Record<string, number> = {
  ocak: 1, oca: 1, şubat: 2, şub: 2, subat: 2, sub: 2, mart: 3, mar: 3, nisan: 4, nis: 4, mayıs: 5, may: 5, mayis: 5, haziran: 6, haz: 6,
  temmuz: 7, tem: 7, ağustos: 8, ağu: 8, agustos: 8, agu: 8, eylül: 9, eyl: 9, eylul: 9, ekim: 10, eki: 10, kasım: 11, kas: 11, kasim: 11, aralık: 12, ara: 12, aralik: 12,
};
// Türkçe ek: "yarına", "cumaya", "pazartesiye", "14:00'te" gibi.
const SUFFIX = `(?:'?(?:ye|ya|e|a|de|da|te|ta|den|dan))?`;
const B = `(?<![\\p{L}\\d])`;
const E = `(?![\\p{L}\\d])`;
const rx = (body: string) => new RegExp(`${B}(?:${body})${E}`, 'iu');

/**
 * "Buton siparişi yarın 14:00", "Ametal'i ara cuma", "Ekstre gönder her ay 25 ara", "Toplantı haftaya salı saat 10"
 * gibi yazıdan gün, saat ve tekrar çıkarır. Tanınmayan yazı başlıkta kalır. Geçmiş gün verilirse (ör. bugün 20
 * Aralık'ken "5 ocak") gelecek yıl alınır.
 */
export function parseQuickTask(text: string, now: Date = new Date()): QuickTaskParse {
  let rest = ` ${text} `;
  const matched: string[] = [];
  const take = (re: RegExp, valid: (m: RegExpMatchArray) => boolean = () => true): RegExpMatchArray | null => {
    const m = rest.match(re);
    if (!m || !valid(m)) return null;
    matched.push(m[0].trim());
    rest = rest.slice(0, m.index!) + ' ' + rest.slice(m.index! + m[0].length);
    return m;
  };
  const today = istanbulDate(now);
  let date: string | null = null;
  let time: string | null = null;
  let recurrence: TaskRecurrence | null = null;

  // Tekrar
  if (take(rx(`hafta\\s*içi\\s+her\\s+gün|her\\s+hafta\\s*içi`))) recurrence = 'WEEKDAYS';
  else if (take(rx(`her\\s+gün`))) recurrence = 'DAILY';
  else if (take(rx(`her\\s+hafta`))) recurrence = 'WEEKLY';
  else if (take(rx(`her\\s+ay`))) recurrence = 'MONTHLY';
  else if (take(rx(`her\\s+yıl|her\\s+sene`))) recurrence = 'YEARLY';

  // Saat: "14:00", "saat 14", "saat 14.30", "14:00'te"
  const t1 = take(rx(`(?:saat\\s+)?([01]?\\d|2[0-3]):([0-5]\\d)${SUFFIX}`)) ?? take(rx(`saat\\s+([01]?\\d|2[0-3])(?:[.]([0-5]\\d))?${SUFFIX}`));
  if (t1) time = `${t1[1]!.padStart(2, '0')}:${t1[2] ?? '00'}`;

  // Gün
  const weekdayAlt = Object.keys(WEEKDAYS).sort((a, b) => b.length - a.length).join('|');
  const monthAlt = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
  let m: RegExpMatchArray | null;
  if (take(rx(`bugün${SUFFIX}|bu\\s*gün`))) date = today;
  else if (take(rx(`öbür\\s*gün${SUFFIX}|ertesi\\s*gün${SUFFIX}`))) date = addDays(today, 2);
  else if (take(rx(`yarın${SUFFIX}`))) date = addDays(today, 1);
  else if ((m = take(rx(`haftaya\\s+(${weekdayAlt})${SUFFIX}`)))) {
    const target = WEEKDAYS[m[1]!.toLocaleLowerCase('tr')]!;
    date = addDays(addDays(today, -weekday(today) + 7), target);
  } else if ((m = take(rx(`(${weekdayAlt})${SUFFIX}`)))) {
    const target = WEEKDAYS[m[1]!.toLocaleLowerCase('tr')]!;
    date = addDays(today, (target - weekday(today) + 7) % 7);
  } else if (take(rx(`haftaya`))) date = addDays(today, 7);
  else if ((m = take(rx(`(\\d{1,2})\\s+(${monthAlt})\\.?(?:\\s+(\\d{4}))?${SUFFIX}`), (x) => !!dayMonth(Number(x[1]), MONTHS[x[2]!.toLocaleLowerCase('tr')]!, x[3], today))))
    date = dayMonth(Number(m[1]), MONTHS[m[2]!.toLocaleLowerCase('tr')]!, m[3], today);
  else if ((m = take(rx(`(\\d{1,2})[./](\\d{1,2})(?:[./](\\d{4}))?${SUFFIX}`), (x) => !!dayMonth(Number(x[1]), Number(x[2]), x[3], today))))
    date = dayMonth(Number(m[1]), Number(m[2]), m[3], today);

  // Saat verildi, gün yok: saat geçtiyse yarın, geçmediyse bugün. Tekrar verildi, gün yok: bugün.
  if (!date && time) date = Date.parse(taskDueIso(today, time)) > now.getTime() ? today : addDays(today, 1);
  if (!date && recurrence) date = today;

  const title = rest.replace(/\s+/g, ' ').trim();
  // Her şey tarih sözcüğüyse başlık boş kalmasın: yazı olduğu gibi başlık olur.
  if (!title) return { title: text.trim(), date: null, time: null, recurrence: null, matched: [] };
  return { title, date, time, recurrence, matched };
}

function dayMonth(day: number, month: number, year: string | undefined, today: string): string | null {
  if (month < 1 || month > 12) return null;
  let y = year ? Number(year) : Number(today.slice(0, 4));
  if (day < 1 || day > daysInMonth(y, month)) return null;
  const fmt = (yy: number) => `${yy}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (!year && fmt(y) < today) y += 1;
  return fmt(y);
}
