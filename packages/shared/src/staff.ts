import { z } from 'zod';
import { fieldLocationSchema } from './location.js';
import { fx, fxAdd, fxCmp, fxDiv, fxIsZero, fxMin, fxNeg, fxSub, fxText, FX_ZERO, type Fixed } from './decimal.js';
import { addYears, calendarDateText, decimalText, moneyDateText, moneyText } from './quote.js';
import { LIST_CAP } from './account.js';
import { phoneSchema } from './schemas.js';
import { addDays, isHolidayDate, localParts, weekdayOf, weekStartOf, type WorkHours } from './workhours.js';

/**
 * Aşama 12 — personel: izin, mesai (giriş-çıkış), avans, harcama, zimmet, personel belgeleri, performans.
 * Yasal sayılar (izin kademeleri, 45 saat, 11 saat, 270 saat) firma ayarıdır; mali müşavir teyidine bağlıdır.
 * Hesaplar saf fonksiyonlardır: sunucu ve istemci aynı kodu kullanır. Tarihler 'YYYY-MM-DD', para metin ("1250.50").
 */

const isoDate = calendarDateText;
const monthText = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'errors.invalid_date');
const reason = z.string('errors.reason_required').trim().min(3, 'errors.reason_required').max(500, 'errors.too_long');
const note = z.string().trim().max(1000, 'errors.too_long').default('');
const positiveMoney = moneyText.refine((v) => fxCmp(fx(v), FX_ZERO) > 0, 'errors.amount_positive');

// ---------------------------------------------------------------- Sabit listeler

export const EMPLOYMENT_TYPES = ['FULL_TIME', 'PART_TIME'] as const;
export const LEAVE_TYPES = ['ANNUAL', 'EXCUSE', 'SICK', 'UNPAID', 'ADMIN'] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];
export const LEAVE_STATUSES = ['REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export const LEAVE_LEDGER_KINDS = ['OPENING', 'ACCRUAL', 'USAGE', 'ADJUSTMENT', 'REVERSAL'] as const;
export const ONCALL_DECISIONS = ['NONE', 'HANDED_OVER', 'LEFT_EMPTY'] as const;
export const ATTENDANCE_KINDS = ['CHECK_IN', 'CHECK_OUT'] as const;
export const ATTENDANCE_SOURCES = ['BUTTON', 'AUTO', 'OFFICE'] as const;
export const ADVANCE_STATUSES = ['REQUESTED', 'APPROVED', 'REJECTED', 'PAID', 'CLOSED', 'CANCELLED'] as const;
export const STAFF_LEDGER_KINDS = ['ADVANCE', 'DEDUCTION', 'CASH_REPAY', 'EXPENSE_OWED', 'REIMBURSED', 'OFFSET', 'ASSET_DAMAGE', 'ADJUSTMENT', 'REVERSAL'] as const;
export type StaffLedgerKind = (typeof STAFF_LEDGER_KINDS)[number];
export const EXPENSE_STATUSES = ['SUBMITTED', 'APPROVED', 'REJECTED'] as const;
export const EXPENSE_PAYMENT_SOURCES = ['OWN', 'COLLECTION_CASH', 'COMPANY_CARD'] as const;
export const EXPENSE_REF_TYPES = ['FAULT', 'MAINTENANCE', 'WORK_ORDER'] as const;
export const ASSET_TYPES = ['TOOL', 'MEASURING', 'VEHICLE', 'PHONE', 'SAFETY', 'OTHER'] as const;
export const ASSET_STATUSES = ['IN_STOCK', 'ASSIGNED', 'IN_REPAIR', 'LOST', 'SCRAPPED'] as const;
export const ASSET_RETURN_CONDITIONS = ['OK', 'DAMAGED', 'LOST'] as const;
export const STAFF_DOCUMENT_TYPES = ['MYK', 'ISG', 'DRIVING_LICENSE', 'WORK_AT_HEIGHT', 'HEALTH_CHECK', 'OTHER'] as const;
export const PERFORMANCE_PERIODS = ['MONTH', 'QUARTER', 'YEAR'] as const;
export type PerformancePeriod = (typeof PERFORMANCE_PERIODS)[number];

// ---------------------------------------------------------------- Firma ayarları

const tierSchema = z.object({
  /** Tamamlanan kıdem yılı bu sayıya eşit veya büyükse */
  fromYears: z.coerce.number().int().min(1).max(60),
  days: z.coerce.number().int().min(0).max(60),
});

export const staffSettingsSchema = z.object({
  leave: z
    .object({
      /** İş Kanunu md. 53: 1–5 yıl 14, 6–14 yıl 20, 15 yıl ve üstü 26 iş günü (tamamlanan yıl). */
      tiers: z.array(tierSchema).min(1).max(10).default([
        { fromYears: 1, days: 14 },
        { fromYears: 6, days: 20 },
        { fromYears: 15, days: 26 },
      ]),
      /** 18 yaşında veya altında / 50 yaşında veya üstünde en az bu kadar gün */
      youngMaxAge: z.coerce.number().int().min(0).max(30).default(18),
      oldMinAge: z.coerce.number().int().min(30).max(80).default(50),
      ageMinDays: z.coerce.number().int().min(0).max(60).default(20),
      /** Cumartesi: WORK_HOURS (mesai ayarında açıksa sayılır), COUNT (her zaman), SKIP (hiç sayılmaz) */
      saturday: z.enum(['WORK_HOURS', 'COUNT', 'SKIP']).default('WORK_HOURS'),
      /** Aynı gün izinli teknisyen sınırı (aşılırsa uyarı, engel değil) */
      maxConcurrent: z.coerce.number().int().min(1).max(50).default(1),
      /** Mazeret izni alt türleri (anahtar; özel ad da yazılabilir) */
      excuseSubtypes: z.array(z.string().trim().min(1).max(60)).max(30).default(['MARRIAGE', 'BEREAVEMENT', 'PATERNITY', 'OTHER']),
    })
    .default({ tiers: [{ fromYears: 1, days: 14 }, { fromYears: 6, days: 20 }, { fromYears: 15, days: 26 }], youngMaxAge: 18, oldMinAge: 50, ageMinDays: 20, saturday: 'WORK_HOURS', maxConcurrent: 1, excuseSubtypes: ['MARRIAGE', 'BEREAVEMENT', 'PATERNITY', 'OTHER'] }),
  attendance: z
    .object({
      /** Yasal haftalık çalışma süresi (saat). Ofis mesai saatinden (arıza yönlendirmesi) ayrıdır. */
      weeklyHours: z.coerce.number().min(1).max(80).default(45),
      /** 7,5 saati aşan günde ara dinlenme (dakika); 4–7,5 saatte 30, 4 saate kadar 15 dakika düşülür */
      dailyBreakMinutes: z.coerce.number().int().min(0).max(180).default(60),
      dailyMaxHours: z.coerce.number().min(1).max(24).default(11),
      yearlyOvertimeLimitHours: z.coerce.number().int().min(1).max(1000).default(270),
      /** Yıllık fazla çalışma bu orana ulaşınca uyarı (yüzde) */
      yearlyOvertimeWarnPercent: z.coerce.number().int().min(1).max(100).default(90),
      /** "Günü bitirmeyi unuttun" hatırlatması: mesai bitişinden bu kadar saat sonra */
      reminderHoursAfterEnd: z.coerce.number().min(0).max(8).default(2),
      /** Sabah "Mesaini başlatmayı unutma" hatırlatması (19.12.2026, sahip isteği): mesai başlangıcından bu kadar dakika sonra */
      startReminder: z.boolean().default(true),
      startReminderMinutes: z.coerce.number().int().min(0).max(120).default(5),
      /** Akşam "Mesaini bitirmeyi unutma" hatırlatması: mesai bitişinden bu kadar dakika sonra */
      endReminder: z.boolean().default(true),
      endReminderMinutes: z.coerce.number().int().min(0).max(120).default(0),
      /** Telefon saati sunucudan bu kadar dakika farklıysa kayıt işaretlenir */
      clockSkewMinutes: z.coerce.number().int().min(1).max(120).default(10),
      /** Nöbet çağrısında "Yola çıktım" denmemişse varıştan geri sayılan yol süresi (dakika) */
      calloutTravelMinutes: z.coerce.number().int().min(0).max(240).default(30),
      /** Ayın bu gününden sonra önceki ay kilitlenmemişse ofise uyarı */
      lockReminderDay: z.coerce.number().int().min(1).max(28).default(5),
    })
    .default({ weeklyHours: 45, dailyBreakMinutes: 60, dailyMaxHours: 11, yearlyOvertimeLimitHours: 270, yearlyOvertimeWarnPercent: 90, reminderHoursAfterEnd: 2, startReminder: true, startReminderMinutes: 5, endReminder: true, endReminderMinutes: 0, clockSkewMinutes: 10, calloutTravelMinutes: 30, lockReminderDay: 5 }),
  expense: z
    .object({
      categories: z.array(z.string().trim().min(1).max(60)).min(1).max(40).default(['FUEL', 'TOLL_PARKING', 'MATERIAL', 'MEAL', 'CARGO', 'OTHER']),
    })
    .default({ categories: ['FUEL', 'TOLL_PARKING', 'MATERIAL', 'MEAL', 'CARGO', 'OTHER'] }),
  /** Personel belgesi bitiş uyarı eşikleri (gün; 0 = bitiş günü) */
  documentWarnDays: z.array(z.coerce.number().int().min(0).max(365)).max(5).default([60, 30, 0]),
  /** Kalibrasyon, araç muayene/sigorta/kasko bitiş uyarısı (gün) */
  assetWarnDays: z.coerce.number().int().min(1).max(180).default(30),
  performance: z
    .object({
      shortMaintenanceMinutes: z.coerce.number().int().min(1).max(120).default(10),
      endOfMonthDays: z.coerce.number().int().min(1).max(15).default(5),
    })
    .default({ shortMaintenanceMinutes: 10, endOfMonthDays: 5 }),
});
export type StaffSettings = z.output<typeof staffSettingsSchema>;
export const DEFAULT_STAFF_SETTINGS: StaffSettings = staffSettingsSchema.parse({});

// ---------------------------------------------------------------- Yıllık izin hakkı

/** İki gün arasında tamamlanan tam yıl sayısı (29 Şubat doğumlu: 1 Mart'ta dolar). */
export function fullYears(from: string, to: string): number {
  let n = Number(to.slice(0, 4)) - Number(from.slice(0, 4));
  if (addYears(from, n) > to) n--;
  return Math.max(0, n);
}

/** Kıdem yıl dönümleri (1. yıldan başlayarak, `upTo` dahil). */
export function anniversaries(seniorityStart: string, upTo: string): { years: number; date: string }[] {
  const out: { years: number; date: string }[] = [];
  for (let n = 1; n <= 80; n++) {
    const d = addYears(seniorityStart, n);
    if (d > upTo) break;
    out.push({ years: n, date: d });
  }
  return out;
}

/**
 * Bir yıl dönümünde yazılacak yıllık izin günü: kademe + yaş istisnası (en az `ageMinDays`) + kişiye özel ek gün.
 * İlk yıl dolmadan (years < 1) hak yoktur.
 */
export function leaveEntitlement(years: number, age: number | null, s: StaffSettings['leave'], extraDays = '0'): string {
  if (years < 1) return '0.0';
  const tiers = [...s.tiers].sort((a, b) => a.fromYears - b.fromYears);
  let days = 0;
  for (const t of tiers) if (years >= t.fromYears) days = t.days;
  if (age !== null && (age <= s.youngMaxAge || age >= s.oldMinAge)) days = Math.max(days, s.ageMinDays);
  return fxText(fxAdd(fx(days), fx(extraDays)), 1);
}

// ---------------------------------------------------------------- İzin günü sayımı

/** İzinden düşülen gün mü? Mesai takviminde kapalı günler ve resmi tatiller düşülmez. */
export function isLeaveWorkday(date: string, cfg: Pick<WorkHours, 'days' | 'holidays'>, saturday: StaffSettings['leave']['saturday'] = 'WORK_HOURS'): boolean {
  if (isHolidayDate(date, cfg)) return false;
  const wd = weekdayOf(date);
  if (wd === 5 && saturday !== 'WORK_HOURS') return saturday === 'COUNT';
  return cfg.days[wd]?.open ?? false;
}

export interface LeaveSpan {
  startDate: string;
  endDate: string;
  /** İlk gün yarım (öğleden sonra başlar) */
  startHalf?: boolean;
  /** Son gün yarım (öğlene kadar) */
  endHalf?: boolean;
}

/** Düşülecek iş günü (yarım gün 0,5). Sonuç tek ondalıklı metin ("2.0"). */
export function countLeaveDays(span: LeaveSpan, cfg: Pick<WorkHours, 'days' | 'holidays'>, saturday: StaffSettings['leave']['saturday'] = 'WORK_HOURS'): string {
  if (span.endDate < span.startDate) return '0.0';
  let halves = 0;
  for (let d = span.startDate, i = 0; d <= span.endDate && i < 400; d = addDays(d, 1), i++) {
    if (!isLeaveWorkday(d, cfg, saturday)) continue;
    let h = 2;
    if (d === span.startDate && span.startHalf) h = 1;
    if (d === span.endDate && span.endHalf && d !== span.startDate) h = 1;
    if (d === span.endDate && d === span.startDate && (span.startHalf || span.endHalf)) h = 1;
    halves += h;
  }
  return `${Math.floor(halves / 2)}.${halves % 2 ? 5 : 0}`;
}

/** Bir izin aralığının dokunduğu nöbet haftaları (pazartesi). */
export function weeksOverlapping(startDate: string, endDate: string): string[] {
  const out: string[] = [];
  for (let w = weekStartOf(startDate); w <= endDate; w = addDays(w, 7)) out.push(w);
  return out;
}

// ---------------------------------------------------------------- Mesai / puantaj

export interface TimesheetDayInput {
  date: string;
  checkIn: Date | null;
  checkOut: Date | null;
  /** Çıkış tahmini (gece taraması veya yol süresi) */
  estimated?: boolean;
  /** Nöbet çağrı süresi (dakika) */
  calloutMinutes?: number;
  calloutEstimated?: boolean;
  /** O gün onaylı izin türü */
  leave?: LeaveType | null;
}

export interface TimesheetDay {
  date: string;
  dayType: 'WORKDAY' | 'CLOSED' | 'HOLIDAY';
  checkIn: string | null;
  checkOut: string | null;
  estimated: boolean;
  grossMinutes: number;
  breakMinutes: number;
  workedMinutes: number;
  normalMinutes: number;
  overtimeMinutes: number;
  closedDayMinutes: number;
  holidayMinutes: number;
  calloutMinutes: number;
  calloutEstimated: boolean;
  leave: LeaveType | null;
  warnings: string[];
}

export interface TimesheetSummary {
  workedMinutes: number;
  normalMinutes: number;
  /** Haftalık sınırı aşan + kapalı günde çalışılan süre */
  overtimeMinutes: number;
  closedDayMinutes: number;
  holidayMinutes: number;
  calloutMinutes: number;
  leaveDays: number;
  daysOver: number;
}

/** İş Kanunu md. 68: 4 saate kadar 15 dk, 4–7,5 saat 30 dk, 7,5 saatten fazla ayardaki süre (varsayılan 1 saat). */
export function breakFor(grossMinutes: number, dailyBreakMinutes: number): number {
  if (grossMinutes <= 0) return 0;
  if (grossMinutes <= 240) return Math.min(15, grossMinutes);
  if (grossMinutes <= 450) return 30;
  return dailyBreakMinutes;
}

const hhmm = (d: Date | null) => {
  if (!d) return null;
  const m = localParts(d).minutes;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/**
 * Aylık puantaj. `days` ayın tüm günlerini ve haftalık hesap için ayı saran haftaların günlerini içermelidir.
 * Haftalık sınırı (45 saat) aşan süre haftanın son çalışılan saatlerine yazılır (fazla çalışma); kapalı günde çalışma
 * tamamen fazla çalışmadır, resmi tatilde çalışma ayrı sütundur. Ücret hesaplanmaz.
 */
export function computeTimesheet(
  month: string,
  days: TimesheetDayInput[],
  cfg: Pick<WorkHours, 'days' | 'holidays'>,
  s: StaffSettings['attendance'],
): { days: TimesheetDay[]; summary: TimesheetSummary } {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const first = `${month}-01`;
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
  const from = weekStartOf(first);
  const to = addDays(weekStartOf(last), 6);
  const limit = Math.round(s.weeklyHours * 60);
  const out: TimesheetDay[] = [];
  let weekTotal = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (weekdayOf(d) === 0) weekTotal = 0;
    const inp = byDate.get(d);
    const holiday = isHolidayDate(d, cfg);
    const open = cfg.days[weekdayOf(d)]?.open ?? false;
    const dayType: TimesheetDay['dayType'] = holiday ? 'HOLIDAY' : open ? 'WORKDAY' : 'CLOSED';
    const gross = inp?.checkIn && inp.checkOut ? Math.max(0, Math.round((inp.checkOut.getTime() - inp.checkIn.getTime()) / 60_000)) : 0;
    const brk = breakFor(gross, s.dailyBreakMinutes);
    const worked = Math.max(0, gross - brk);
    let normal = 0;
    let overtime = 0;
    let closed = 0;
    let hol = 0;
    if (dayType === 'HOLIDAY') hol = worked;
    else if (dayType === 'CLOSED') {
      closed = worked;
      overtime = worked;
    } else {
      const room = Math.max(0, limit - weekTotal);
      normal = Math.min(worked, room);
      overtime = worked - normal;
      weekTotal += worked;
    }
    const warnings: string[] = [];
    if (worked > s.dailyMaxHours * 60) warnings.push('DAY_OVER_LIMIT');
    if (inp?.checkIn && !inp.checkOut) warnings.push('NO_CHECK_OUT');
    if (d >= first && d <= last)
      out.push({
        date: d,
        dayType,
        checkIn: hhmm(inp?.checkIn ?? null),
        checkOut: hhmm(inp?.checkOut ?? null),
        estimated: Boolean(inp?.estimated),
        grossMinutes: gross,
        breakMinutes: brk,
        workedMinutes: worked,
        normalMinutes: normal,
        overtimeMinutes: overtime,
        closedDayMinutes: closed,
        holidayMinutes: hol,
        calloutMinutes: inp?.calloutMinutes ?? 0,
        calloutEstimated: Boolean(inp?.calloutEstimated),
        leave: inp?.leave ?? null,
        warnings,
      });
  }
  const sum = (k: keyof TimesheetDay) => out.reduce((a, r) => a + (r[k] as number), 0);
  return {
    days: out,
    summary: {
      workedMinutes: sum('workedMinutes'),
      normalMinutes: sum('normalMinutes'),
      overtimeMinutes: sum('overtimeMinutes'),
      closedDayMinutes: sum('closedDayMinutes'),
      holidayMinutes: sum('holidayMinutes'),
      calloutMinutes: sum('calloutMinutes'),
      leaveDays: out.filter((r) => r.leave).length,
      daysOver: out.filter((r) => r.warnings.includes('DAY_OVER_LIMIT')).length,
    },
  };
}

/**
 * Nöbet haftasında 24 saat kesintisiz dinlenme var mı? Çalışma aralıkları (giriş-çıkış + çağrılar) dışındaki en uzun
 * boşluk 24 saatten kısaysa false. Hafta [start, end) anları.
 */
export function hasWeeklyRest(intervals: { start: Date; end: Date }[], weekStart: Date, weekEnd: Date, hours = 24): boolean {
  const list = intervals
    .map((i) => ({ s: Math.max(i.start.getTime(), weekStart.getTime()), e: Math.min(i.end.getTime(), weekEnd.getTime()) }))
    .filter((i) => i.e > i.s)
    .sort((a, b) => a.s - b.s);
  let cursor = weekStart.getTime();
  let best = 0;
  for (const i of list) {
    best = Math.max(best, i.s - cursor);
    cursor = Math.max(cursor, i.e);
  }
  best = Math.max(best, weekEnd.getTime() - cursor);
  return best >= hours * 3_600_000;
}

// ---------------------------------------------------------------- Avans ve harcama (para: metin, float yok)

/** Taksit planı: eşit taksitler, kuruş farkı son taksitte. firstMonth "2027-01". */
export function installmentPlan(amount: string, count: number, firstMonth: string): { month: string; amount: string }[] {
  const n = Math.max(1, Math.floor(count));
  const total = fx(amount);
  const each = fxDiv(total, fx(n), 2);
  const out: { month: string; amount: string }[] = [];
  let used: Fixed = FX_ZERO;
  for (let i = 0; i < n; i++) {
    const [y, m] = firstMonth.split('-').map(Number) as [number, number];
    const idx = y * 12 + (m - 1) + i;
    const month = `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
    const a = i === n - 1 ? fxSub(total, used) : each;
    used = fxAdd(used, a);
    out.push({ month, amount: fxText(a, 2) });
  }
  return out;
}

/**
 * Bir ay için maaştan düşülecek tutar: o aya kadar planlanan toplam − şimdiye kadar düşülen/ödenen; kalan borçla sınırlı.
 * Erken iade/mahsup sonraki taksitleri azaltır, gecikmiş taksit sonraki aya eklenir.
 */
export function dueForMonth(plan: { month: string; amount: string }[], month: string, reducedSoFar: string, outstanding: string): string {
  let planned: Fixed = FX_ZERO;
  for (const p of plan) if (p.month <= month) planned = fxAdd(planned, fx(p.amount));
  let due = fxSub(planned, fx(reducedSoFar));
  if (fxCmp(due, FX_ZERO) < 0) due = FX_ZERO;
  const out = fx(outstanding);
  if (fxCmp(out, FX_ZERO) <= 0) return '0.00';
  return fxText(fxMin(due, out), 2);
}

/**
 * "Tahsilat parasından" harcama: personel kasasındaki tutar kadarı kasadan düşer, aşan kısım "kendi cebimden" sayılır
 * (kayıt reddedilmez; personel kasası eksiye düşmez).
 */
export function splitCollectionCash(amount: string, cashBalance: string): { cashPart: string; ownPart: string } {
  const a = fx(amount);
  let bal = fx(cashBalance);
  if (fxCmp(bal, FX_ZERO) < 0) bal = FX_ZERO;
  const cash = fxMin(a, bal);
  return { cashPart: fxText(cash, 2), ownPart: fxText(fxSub(a, cash), 2) };
}

export const moneyIsZero = (v: string) => fxIsZero(fx(v));
export const moneyNeg = (v: string) => fxText(fxNeg(fx(v)), 2);

// ---------------------------------------------------------------- Performans (puan yok, sayılar var)

/** Tanımlar değişirse artırılır; ay anlık görüntüsüne yazılır. */
export const PERFORMANCE_VERSION = 1;

/** Dönemin ilk ve son günü. date: "2027-03" */
export function performanceRange(period: PerformancePeriod, month: string): { from: string; to: string; months: string[] } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const startMonth = period === 'MONTH' ? m : period === 'QUARTER' ? Math.floor((m - 1) / 3) * 3 + 1 : 1;
  const count = period === 'MONTH' ? 1 : period === 'QUARTER' ? 3 : 12;
  const months = Array.from({ length: count }, (_, i) => `${y}-${String(startMonth + i).padStart(2, '0')}`);
  const lastMonth = startMonth + count - 1;
  const lastDay = new Date(Date.UTC(y, lastMonth, 0)).getUTCDate();
  return { from: `${months[0]}-01`, to: `${y}-${String(lastMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`, months };
}

/** Oran (0–1, 3 hane); payda sıfırsa null (veri yok — "0" ile karıştırılmasın). */
export function rate(n: number, d: number): number | null {
  if (!d) return null;
  return Math.round((n / d) * 1000) / 1000;
}

/** Ortalama (tam sayı dakika); liste boşsa null. */
export function average(values: number[]): number | null {
  if (!values.length) return null;
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

/** Ayın son N gününe düşen tamamlamalar ("YYYY-MM-DD" yerel günler). */
export function isInLastDays(date: string, n: number): boolean {
  const [y, m] = date.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Number(date.slice(8, 10)) > last - n;
}

/**
 * Tekrar eden arıza: kapattığı arızadan sonraki `days` gün içinde aynı asansörde yeni arıza açıldı ("kullanıcı hatası"
 * sebepli yeni arızalar ve iptal edilenler hariç). Dönen: tekrar eden ilk arızaların kimlikleri.
 */
export function repeatedFaults(
  closed: { id: string; elevatorId: string; resolvedAt: Date }[],
  others: { id: string; elevatorId: string; createdAt: Date; cause: string | null; status: string }[],
  days: number,
): string[] {
  const next = eventsAfter(others.filter((o) => o.status !== 'CANCELLED' && o.cause !== 'USER_ERROR'));
  return closed.filter((c) => next(c.elevatorId, c.resolvedAt, days, c.id)).map((c) => c.id);
}

/**
 * "Bu andan sonraki N gün içinde aynı asansörde kayıt var mı" sorusu. Kayıtlar asansöre göre ayrılıp tarihe göre sıralanır
 * ve ikili aramayla bulunur: her kaydı her kayıtla karşılaştırmak uzun dönem raporunda sunucuyu kilitliyordu (mimari-09).
 */
function eventsAfter(events: { id?: string; elevatorId: string; createdAt: Date }[]) {
  const byElevator = new Map<string, { id?: string; at: number }[]>();
  for (const e of events) {
    const item = { id: e.id, at: e.createdAt.getTime() };
    const list = byElevator.get(e.elevatorId);
    if (list) list.push(item);
    else byElevator.set(e.elevatorId, [item]);
  }
  for (const list of byElevator.values()) list.sort((a, b) => a.at - b.at);
  return (elevatorId: string, after: Date, days: number, exceptId?: string): boolean => {
    const list = byElevator.get(elevatorId) ?? [];
    const from = after.getTime();
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]!.at > from) hi = mid;
      else lo = mid + 1;
    }
    while (exceptId !== undefined && list[lo]?.id === exceptId) lo++;
    const hit = list[lo];
    return !!hit && hit.at <= from + days * 86_400_000;
  };
}

/** Bakımdan sonraki N gün içinde aynı asansörde arıza açılan bakımlar. */
export function faultsAfterMaintenance(
  maint: { id: string; elevatorId: string; completedAt: Date }[],
  faults: { elevatorId: string; createdAt: Date; status: string }[],
  days = 7,
): string[] {
  const next = eventsAfter(faults.filter((f) => f.status !== 'CANCELLED').map((f) => ({ elevatorId: f.elevatorId, createdAt: f.createdAt })));
  return maint.filter((mm) => next(mm.elevatorId, mm.completedAt, days)).map((mm) => mm.id);
}

/** Sayısal ölçütlerin firma ortalaması (isimsiz). null değerler ortalamaya girmez. */
export function averageMetrics<T extends Record<string, number | null>>(rows: T[]): Record<keyof T, number | null> {
  const keys = new Set(rows.flatMap((r) => Object.keys(r)));
  const out: Record<string, number | null> = {};
  for (const k of keys) {
    const vals = rows.map((r) => r[k]).filter((v): v is number => typeof v === 'number');
    out[k] = vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 1000) / 1000 : null;
  }
  return out as Record<keyof T, number | null>;
}

// ---------------------------------------------------------------- Uç nokta şemaları

export const staffProfileSchema = z
  .object({
    hireDate: isoDate,
    /** Boşsa işe giriş tarihi */
    seniorityStart: isoDate.nullish(),
    birthDate: isoDate.nullish(),
    jobTitle: z.string().trim().max(120, 'errors.too_long').default(''),
    employmentType: z.enum(EMPLOYMENT_TYPES).default('FULL_TIME'),
    extraLeaveDays: decimalText(1, 0, 60).default('0.0'),
    emergencyName: z.string().trim().max(120, 'errors.too_long').nullish(),
    emergencyPhone: phoneSchema.nullish().or(z.literal('').transform(() => null)),
    version: z.number().int().optional(),
  });
export type StaffProfileInput = z.input<typeof staffProfileSchema>;

export const staffArchiveSchema = z.object({ reason: z.string().trim().max(500, 'errors.too_long').default(''), terminatedOn: isoDate.optional(),
  /** Açık arıza, iş emri, asansör sorumluluğu ve nöbeti devralacak kişi (boş: arızalar havuza, diğerleri boşalır). */
  successorId: z.string().uuid('errors.invalid').nullish(),
});

export const leaveLedgerEntrySchema = z.object({
  kind: z.enum(['OPENING', 'ADJUSTMENT']),
  /** İşaretli: + hak, − düşüm */
  days: decimalText(1, -400, 400).refine((v) => !fxIsZero(fx(v)), 'errors.amount_zero'),
  effectiveOn: isoDate,
  reason: z.string().trim().max(500, 'errors.too_long').default(''),
});

export const leaveRequestSchema = z
  .object({
    /** Ofis personel adına girebilir */
    userId: z.uuid().optional(),
    type: z.enum(LEAVE_TYPES),
    subtype: z.string().trim().max(60, 'errors.too_long').default(''),
    startDate: isoDate,
    endDate: isoDate,
    startHalf: z.boolean().default(false),
    endHalf: z.boolean().default(false),
    note: z.string().trim().max(500, 'errors.too_long').default(''),
    clientId: z.uuid().optional(),
  })
  .refine((v) => v.endDate >= v.startDate, { message: 'errors.date_range', path: ['endDate'] })
  .refine((v) => Date.parse(v.endDate) - Date.parse(v.startDate) <= 366 * 86_400_000, { message: 'errors.date_range', path: ['endDate'] });

export const leavePreviewSchema = z
  .object({
    userId: z.uuid().optional(),
    type: z.enum(LEAVE_TYPES),
    startDate: isoDate,
    endDate: isoDate,
    startHalf: z.boolean().default(false),
    endHalf: z.boolean().default(false),
  })
  .refine((v) => v.endDate >= v.startDate, { message: 'errors.date_range', path: ['endDate'] });

export const leaveApproveSchema = z.object({
  note: z.string().trim().max(500, 'errors.too_long').default(''),
  /** Nöbet çakışması kararı: her çakışan hafta için devredilecek kişi veya null ("nöbetsiz kalsın") */
  onCall: z.array(z.object({ weekStart: isoDate, userId: z.uuid().nullable() })).max(60).default([]),
});
export const leaveRejectSchema = z.object({ note: z.string().trim().max(500, 'errors.too_long').default('') });
export const leaveCancelSchema = z.object({ reason: z.string().trim().max(500, 'errors.too_long').default('') });
export const leaveShortenSchema = z.object({ endDate: isoDate, endHalf: z.boolean().default(false), reason });
export const leaveListSchema = z.object({
  month: monthText.optional(),
  userId: z.uuid().optional(),
  status: z.enum(LEAVE_STATUSES).optional(),
  type: z.enum(LEAVE_TYPES).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export const monthQuerySchema = z.object({ month: monthText });

/** Aşama 14: konum nesnesi `capturedAt` ve `source` (LIVE/PREVIOUS) alanlarıyla genişledi (bkz. location.ts). */
const coordinate = fieldLocationSchema;

/** "Günü başlat / bitir": konum yalnızca bu anda bir kez alınır (alınamazsa null → "konumsuz"). */
export const attendanceEventSchema = z.object({
  kind: z.enum(ATTENDANCE_KINDS),
  /** Telefonun saati (çevrimdışı kuyrukta bekleyen kayıt için dokunma anı) */
  at: z.iso.datetime({ offset: true }),
  /**
   * Telefonun gönderim anındaki saati. Çevrimdışı bekleyen kayıtta dokunma anı ile sunucu anı doğal olarak farklıdır;
   * saat farkı bu alanla ölçülür (yoksa dokunma anıyla).
   */
  sentAt: z.iso.datetime({ offset: true }).optional(),
  clientId: z.uuid(),
  location: coordinate.nullable().default(null),
});
export const attendanceCorrectSchema = z.object({ at: z.iso.datetime({ offset: true }), reason });
export const attendanceManualSchema = z.object({ userId: z.uuid(), kind: z.enum(ATTENDANCE_KINDS), at: z.iso.datetime({ offset: true }), reason });
export const attendanceCorrectionRequestSchema = z.object({ workDate: isoDate, note: z.string().trim().min(3, 'errors.required').max(500, 'errors.too_long') });
export const timesheetQuerySchema = z.object({ month: monthText, userId: z.uuid().optional() });
export const timesheetLockSchema = z.object({ month: monthText, userIds: z.array(z.uuid()).max(500).optional() });

export const advanceCreateSchema = z.object({
  userId: z.uuid().optional(),
  amount: positiveMoney,
  reason: z.string().trim().min(2, 'errors.required').max(500, 'errors.too_long'),
  installments: z.coerce.number().int().min(1).max(24).default(1),
  clientId: z.uuid().optional(),
});
export const advanceApproveSchema = z.object({ note: z.string().trim().max(500, 'errors.too_long').default(''), installments: z.coerce.number().int().min(1).max(24).optional() });
export const advancePaySchema = z.object({ cashAccountId: z.uuid(), paidOn: moneyDateText.optional(), firstDeductionMonth: monthText.optional() });
export const advanceDeductionSchema = z.object({ month: monthText, amount: positiveMoney.optional() });
export const advanceListSchema = z.object({ status: z.enum(ADVANCE_STATUSES).optional(), userId: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(500).default(LIST_CAP.advances) });

export const staffLedgerEntrySchema = z.object({
  kind: z.enum(['ASSET_DAMAGE', 'ADJUSTMENT']),
  /** İşaretli: + personel borçlanır, − firma personele borçlanır */
  amount: decimalText(2, -1_000_000_000, 1_000_000_000, { strict: true }).refine((v) => !fxIsZero(fx(v)), 'errors.amount_zero'),
  reason,
  assetAssignmentId: z.uuid().optional(),
});
export const staffReimburseSchema = z.object({ amount: positiveMoney, cashAccountId: z.uuid(), note: z.string().trim().max(300, 'errors.too_long').default('') });
export const staffRepaySchema = z.object({ amount: positiveMoney, cashAccountId: z.uuid(), advanceId: z.uuid().optional(), note: z.string().trim().max(300, 'errors.too_long').default('') });
export const staffOffsetSchema = z.object({ advanceId: z.uuid(), amount: positiveMoney });
export const staffLedgerReverseSchema = z.object({ reason });

export const expenseCreateSchema = z.object({
  userId: z.uuid().optional(),
  spentOn: moneyDateText,
  category: z.string().trim().min(1, 'errors.required').max(60, 'errors.too_long'),
  amount: positiveMoney,
  vatAmount: moneyText.nullish(),
  paymentSource: z.enum(EXPENSE_PAYMENT_SOURCES),
  refType: z.enum(EXPENSE_REF_TYPES).nullish(),
  refId: z.uuid().nullish(),
  /** Fiş fotoğrafı yoksa gerekçe zorunlu */
  noReceiptReason: z.string().trim().max(300, 'errors.too_long').default(''),
  note,
  clientId: z.uuid(),
});
export const expenseDecisionSchema = z.object({ note: z.string().trim().max(500, 'errors.too_long').default('') });

/**
 * Onaylar: satırdan veya seçip toplu onay (19.12.2026, ofisin günlük hızı). Her kalem kendi türünün izniyle ayrı
 * denetlenir ve ayrı işlemde onaylanır; kişinin kendi talebi atlanır (SELF_APPROVAL_FORBIDDEN).
 */
export const APPROVAL_BULK_KINDS = ['leave', 'advance', 'expense', 'attendance'] as const;
export type ApprovalBulkKind = (typeof APPROVAL_BULK_KINDS)[number];
export const APPROVAL_BULK_MAX = 50;
export const approvalBulkSchema = z.object({
  items: z
    .array(z.object({ kind: z.enum(APPROVAL_BULK_KINDS), id: z.uuid() }))
    .min(1, 'errors.required')
    .max(APPROVAL_BULK_MAX, 'errors.too_many'),
});
export type ApprovalBulkResult = {
  results: { kind: ApprovalBulkKind; id: string; ok: boolean; code?: string; meta?: Record<string, unknown> }[];
  approved: number;
  /** Kişinin kendi talebi olduğu için atlananlar */
  skippedOwn: number;
  /** Başka nedenle atlananlar (incelenmeli, artık beklemiyor, yetki yok…) */
  skipped: number;
};
export const expenseListSchema = z.object({
  userId: z.uuid().optional(),
  status: z.enum(EXPENSE_STATUSES).optional(),
  category: z.string().trim().max(60).optional(),
  paymentSource: z.enum(EXPENSE_PAYMENT_SOURCES).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  refType: z.enum(EXPENSE_REF_TYPES).optional(),
  refId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(2000).default(200),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

const assetFields = {
  name: z.string().trim().min(2, 'errors.required').max(160, 'errors.too_long'),
  type: z.enum(ASSET_TYPES),
  serial: z.string().trim().max(80, 'errors.too_long').nullish(),
  plate: z.string().trim().max(20, 'errors.too_long').nullish(),
  purchasedOn: isoDate.nullish(),
  value: moneyText.nullish(),
  calibrationUntil: isoDate.nullish(),
  vehicleInspectionUntil: isoDate.nullish(),
  insuranceUntil: isoDate.nullish(),
  cascoUntil: isoDate.nullish(),
  note: z.string().trim().max(1000, 'errors.too_long').nullish(),
};
export const assetCreateSchema = z.object(assetFields);
export const assetUpdateSchema = z
  .object(assetFields)
  .partial()
  .extend({ status: z.enum(['IN_STOCK', 'IN_REPAIR', 'LOST', 'SCRAPPED']).optional(), archived: z.boolean().optional(), version: z.number().int() });
export const assetListSchema = z.object({ type: z.enum(ASSET_TYPES).optional(), status: z.enum(ASSET_STATUSES).optional(), userId: z.uuid().optional(), q: z.string().trim().max(100).optional() });
export const assetAssignSchema = z.object({
  userId: z.uuid(),
  condition: z.string().trim().max(500, 'errors.too_long').default(''),
  signerName: z.string().trim().max(120, 'errors.too_long').default(''),
  clientId: z.uuid().optional(),
  /** Araç el değiştirirken araç deposu: yeni sahibine geçsin veya eski sahibinde kalsın (merkeze transfer stok ekranından) */
  depotAction: z.enum(['TRANSFER_TO_NEW_OWNER', 'KEEP']).optional(),
});
export const assetSignSchema = z.object({ signerName: z.string().trim().min(2, 'errors.required').max(120, 'errors.too_long'), clientId: z.uuid().optional() });
export const assetReturnSchema = z.object({
  condition: z.enum(ASSET_RETURN_CONDITIONS),
  note: z.string().trim().max(500, 'errors.too_long').default(''),
  signerName: z.string().trim().max(120, 'errors.too_long').default(''),
  signatureMissingReason: z.string().trim().max(300, 'errors.too_long').default(''),
  clientId: z.uuid().optional(),
});

export const staffDocumentSchema = z.object({
  type: z.enum(STAFF_DOCUMENT_TYPES),
  title: z.string().trim().max(160, 'errors.too_long').default(''),
  docNo: z.string().trim().max(80, 'errors.too_long').default(''),
  issuedOn: isoDate.nullish(),
  validUntil: isoDate.nullish(),
});
// Denetim test-15: `.partial()` varsayılanı olan alanları (title, docNo → '') gönderilmese de dolduruyordu; yalnız tarihi
// düzelten istek belge numarasını siliyordu. Düzeltmede varsayılan yok: gönderilmeyen alan değişmez.
export const staffDocumentUpdateSchema = staffDocumentSchema
  .partial()
  .extend({ title: staffDocumentSchema.shape.title.unwrap().optional(), docNo: staffDocumentSchema.shape.docNo.unwrap().optional(), archived: z.boolean().optional(), version: z.number().int() });

export const performanceQuerySchema = z.object({ period: z.enum(PERFORMANCE_PERIODS).default('MONTH'), month: monthText });
export const performanceRecordsSchema = performanceQuerySchema.extend({ metric: z.string().trim().min(1).max(60) });

/** Kişiye özel izin bakiyesi hareketinin işareti (yalnızca kullanım/düzeltme eksi olabilir). */
export const leaveDaysNeg = (days: string) => fxText(fxNeg(fx(days)), 1);
export const leaveDaysSum = (values: string[]) => fxText(values.reduce((a, v) => fxAdd(a, fx(v)), FX_ZERO), 1);
export const leaveDaysSub = (a: string, b: string) => fxText(fxSub(fx(a), fx(b)), 1);
export const leaveDaysCmp = (a: string, b: string) => fxCmp(fx(a), fx(b));
