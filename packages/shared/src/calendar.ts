import { z } from 'zod';
import { daysBetween } from './quote.js';
import { addDays, weekStartOf } from './workhours.js';

/**
 * Ar-Ge tur 11: ofisin "Tek takvim"i (salt okunur). Bakım planı, yıllık denetim randevuları, izinler, nöbet ve resmi
 * tatiller tek takvimde; teknisyene göre süzülür. Yeni tablo yok; kurallar docs/01 "Ar-Ge tur 11" (Takvim: maddeleri).
 */

/** Bir istekte en çok bu kadar gün (ay görünümünün 6 haftalık ızgarası 42 gün; iki ay yan yana sığar). */
export const CALENDAR_MAX_DAYS = 62;

/** Takvimdeki öğe türleri; web renkleri ve açıklama bu sırayla. */
export const CALENDAR_KINDS = ['MAINTENANCE', 'INSPECTION', 'WORKORDER', 'TASK', 'LEAVE', 'ONCALL', 'HOLIDAY'] as const;
export type CalendarKind = (typeof CALENDAR_KINDS)[number];

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v, 'errors.invalid_date');

/** Gün sayısı (iki uç dahil): 2026-12-01 → 2026-12-31 = 31. */
export const calendarDayCount = (from: string, to: string) => daysBetween(from, to) + 1;

export const calendarQuerySchema = z
  .object({ from: day, to: day, technicianId: z.uuid().optional() })
  .refine((v) => v.to >= v.from, { message: 'errors.date_range', path: ['to'] })
  .refine((v) => calendarDayCount(v.from, v.to) <= CALENDAR_MAX_DAYS, { message: 'errors.calendar_range_too_long', path: ['to'] });
export type CalendarQuery = z.output<typeof calendarQuerySchema>;

/** Gün aralığındaki her gün (iki uç dahil). */
export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * Ay görünümünün ızgarası: ayın ilk gününün haftasının pazartesisinden son gününün haftasının pazarına (4–6 hafta).
 * `month` 'YYYY-MM'. Dönen `from`/`to` takvim isteğinin aralığıdır (en çok 42 gün).
 */
export function monthGrid(month: string): { from: string; to: string; weeks: string[][] } {
  const first = `${month}-01`;
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const from = weekStartOf(first);
  const to = addDays(weekStartOf(last), 6);
  const days = eachDay(from, to);
  const weeks: string[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return { from, to, weeks };
}

/** Tarih [start, end] aralığında mı (iki uç dahil, 'YYYY-MM-DD'). */
export const inRange = (date: string, start: string, end: string) => date >= start && date <= end;
