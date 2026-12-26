import { z } from 'zod';

/**
 * Mesai saatleri ve nöbet haftası hesabı (Aşama 2).
 * Sunucu ve istemci aynı kodu kullanır. Saatler firmanın saat dilimine göre
 * (varsayılan Europe/Istanbul) yorumlanır; tarihler 'YYYY-MM-DD' metnidir.
 */
export const DEFAULT_TIME_ZONE = 'Europe/Istanbul';

/** Pazartesi = 0 ... Pazar = 6 */
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** "9:00", "9.00", "0900" gibi yazımlar "09:00" biçimine çevrilir. */
export function normalizeTime(v: string): string {
  const m = /^\s*(\d{1,2})[:.]?(\d{2})\s*$/.exec(v);
  return m ? `${m[1]!.padStart(2, '0')}:${m[2]}` : v;
}
const timeSchema = z.preprocess(
  (v) => (typeof v === 'string' ? normalizeTime(v) : v),
  z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'errors.invalid_time'),
);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date');

export const workDaySchema = z
  .object({ open: z.boolean(), start: timeSchema, end: timeSchema })
  .refine((d) => !d.open || d.start < d.end, { message: 'errors.time_range', path: ['end'] });

export const holidaySchema = z.object({
  date: isoDate,
  name: z.string().trim().max(80, 'errors.too_long').default(''),
});

export const workHoursSchema = z
  .object({
    days: z.array(workDaySchema).length(7),
    holidays: z.array(holidaySchema).max(300).default([]),
    /**
     * Denetim 24.12.2026 (backend-saha-12): açıksa tarihi değişmeyen resmi tatiller (1 Ocak, 23 Nisan, 1 Mayıs, 19 Mayıs,
     * 15 Temmuz, 30 Ağustos, 29 Ekim) listeye yazılmasa da HER YIL tatil sayılır. Varsayılan kapalı: açılınca o günlerde
     * arıza nöbetçiye düşer ve mesai dışı SMS'leri çıkar (firma kararı).
     */
    autoNationalHolidays: z.boolean().default(false),
    /** Nöbet haftası pazartesi bu saatte el değiştirir. */
    handoverTime: timeSchema.default('09:00'),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.holidays.forEach((h, i) => {
      if (seen.has(h.date)) ctx.addIssue({ code: 'custom', message: 'errors.duplicate_date', path: ['holidays', i, 'date'] });
      seen.add(h.date);
    });
  })
  .transform((v) => ({ ...v, holidays: [...v.holidays].sort((a, b) => a.date.localeCompare(b.date)) }));
export type WorkHours = z.output<typeof workHoursSchema>;

/** Proje sahibinin 08.12.2026 kararı: hafta içi 09:00–19:00, hafta sonu mesai yok. */
export const DEFAULT_WORK_HOURS: WorkHours = {
  days: WEEKDAYS.map((_, i) => ({ open: i < 5, start: '09:00', end: '19:00' })),
  holidays: [],
  autoNationalHolidays: false,
  handoverTime: '09:00',
};

/** Tarihi değişmeyen resmi tatiller (dini bayramlar her yıl elle eklenir). */
export const FIXED_NATIONAL_HOLIDAYS = [
  { md: '01-01', key: 'newYear' },
  { md: '04-23', key: 'sovereignty' },
  { md: '05-01', key: 'labour' },
  { md: '05-19', key: 'youth' },
  { md: '07-15', key: 'democracy' },
  { md: '08-30', key: 'victory' },
  { md: '10-29', key: 'republic' },
] as const;

/** Gün tatil mi: listedeki tatiller, ayar açıksa tarihi sabit resmi tatiller de (her yıl kendiliğinden). */
export function isHolidayDate(date: string, cfg: Pick<WorkHours, 'holidays'> & { autoNationalHolidays?: boolean }): boolean {
  if (cfg.holidays.some((h) => h.date === date)) return true;
  return cfg.autoNationalHolidays === true && FIXED_NATIONAL_HOLIDAYS.some((h) => h.md === date.slice(5));
}

/** Verilen yıl için tatil sayılmayan sabit resmi tatiller (listede yok ve kendiliğinden sayma kapalı). */
export function missingFixedHolidays(year: number, cfg: Pick<WorkHours, 'holidays'> & { autoNationalHolidays?: boolean }): { date: string; key: string }[] {
  return FIXED_NATIONAL_HOLIDAYS.map((h) => ({ date: `${year}-${h.md}`, key: h.key })).filter((h) => !isHolidayDate(h.date, cfg));
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

const partsCache = new Map<string, Intl.DateTimeFormat>();
/** Bir anın firmanın saat dilimindeki tarihi, dakikası ve haftanın günü. */
export function localParts(at: Date, timeZone = DEFAULT_TIME_ZONE): { date: string; minutes: number; weekday: number } {
  let fmt = partsCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    partsCache.set(timeZone, fmt);
  }
  const p = Object.fromEntries(fmt.formatToParts(at).map((x) => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, minutes: Number(p.hour) * 60 + Number(p.minute), weekday: weekdayOf(date) };
}

/** 'YYYY-MM-DD' için Pazartesi=0 ... Pazar=6 */
export function weekdayOf(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** Takvimde var olan gün mü: "2026-02-30" ya da "2026-13-01" değil (JS bunları sessizce başka güne kaydırır). */
export function isCalendarDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Tarihin içinde bulunduğu haftanın pazartesisi. */
export function weekStartOf(date: string): string {
  return addDays(date, -weekdayOf(date));
}

export function isMonday(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && weekdayOf(date) === 0;
}

/** Verilen an mesai içinde mi? Tatil günleri tamamen mesai dışıdır. */
export function isWorkingTime(at: Date, cfg: WorkHours, timeZone = DEFAULT_TIME_ZONE): boolean {
  const { date, minutes, weekday } = localParts(at, timeZone);
  if (isHolidayDate(date, cfg)) return false;
  const day = cfg.days[weekday];
  if (!day?.open) return false;
  // "23:59" bitiş günün sonu demektir: 00:00–23:59 açık gün, gece yarısından önceki son dakikayı kapalı saymasın.
  const end = day.end === '23:59' ? 24 * 60 : minutesOf(day.end);
  return minutes >= minutesOf(day.start) && minutes < end;
}

/**
 * Anın düştüğü nöbet haftasının pazartesisi. Devir saatinden önceki saatler
 * bir önceki güne sayılır: pazartesi 03:00 önceki haftanın nöbetidir.
 */
export function onCallWeekAt(at: Date, cfg: Pick<WorkHours, 'handoverTime'>, timeZone = DEFAULT_TIME_ZONE): string {
  const { date, minutes } = localParts(at, timeZone);
  const dutyDate = minutes < minutesOf(cfg.handoverTime) ? addDays(date, -1) : date;
  return weekStartOf(dutyDate);
}

const mondaySchema = z.string().refine(isMonday, 'errors.not_monday');

/** Bir nöbet haftasına kişi atama / boşaltma. */
export const setOnCallWeekSchema = z.object({
  userId: z.uuid().nullable(),
  note: z.string().trim().max(200, 'errors.too_long').default(''),
});

/** Sıralı personel listesiyle haftaları dönüşümlü doldurur. */
export const onCallRotationSchema = z
  .object({
    startWeek: mondaySchema,
    weeks: z.coerce.number().int().min(1).max(52),
    userIds: z.array(z.uuid()).min(1, 'errors.required').max(30),
    /** false: dolu haftalara dokunulmaz. */
    overwrite: z.boolean().default(false),
  })
  .refine((v) => new Set(v.userIds).size === v.userIds.length, { message: 'errors.duplicate_user', path: ['userIds'] });

export const onCallListSchema = z.object({
  from: mondaySchema.optional(),
  weeks: z.coerce.number().int().min(1).max(53).default(12),
});

// ---------------------------------------------------------------- Personele özel mesai saati (24.12.2026, Cenk)

/**
 * Kişinin kendi mesai saati: ikisi birlikte boş = firmanın mesai saatleri geçerli. Doluysa firmanın açık günlerinde
 * başlangıç/bitiş bu saatlerdir (hangi günlerin açık olduğu ve tatiller yine firma ayarından gelir).
 */
export const staffWorkHoursSchema = z
  .object({ start: timeSchema.nullable(), end: timeSchema.nullable() })
  .refine((v) => (v.start === null) === (v.end === null), { message: 'errors.required', path: ['end'] })
  .refine((v) => v.start === null || v.end === null || v.start < v.end, { message: 'errors.time_range', path: ['end'] });
export type StaffWorkHours = z.output<typeof staffWorkHoursSchema>;

/** Firma mesai saatlerine kişinin kendi başlangıç/bitişini uygular (açık günler ve tatiller değişmez). */
export function personalWorkHours(cfg: WorkHours, own: { start: string | null; end: string | null } | null | undefined): WorkHours {
  if (!own?.start || !own.end) return cfg;
  return { ...cfg, days: cfg.days.map((d) => (d.open ? { ...d, start: own.start!, end: own.end! } : d)) };
}

/** O günün mesai başlangıcı/bitişi; kapalı gün veya tatilse null. */
export function shiftOn(cfg: WorkHours, date: string): { start: string; end: string } | null {
  if (isHolidayDate(date, cfg)) return null;
  const day = cfg.days[weekdayOf(date)];
  return day?.open ? { start: day.start, end: day.end } : null;
}

/** Kapalı günde çalışılırsa "Günü bitir" hatırlatmasının saati: ilk açık günün bitişi. */
export function fallbackEnd(cfg: WorkHours): string {
  return cfg.days.find((d) => d.open)?.end ?? '19:00';
}

/** Ana sayfadaki "Günü başlat / Günü bitir" hatırlatması mesai başlangıcından/bitişinden bu kadar dakika önce çıkar. */
export const ATTENDANCE_PROMPT_LEAD_MINUTES = 15;

/**
 * Ana sayfa hatırlatması (24.12.2026, Cenk): sabah mesai başlangıcına 15 dk kala "Günü başlat" çıkar, basılana kadar
 * kalır (mesai bitişine kadar). Gün başlatılınca kaybolur; mesai bitişine 15 dk kala "Günü bitir" çıkar ve basılana
 * kadar kalır (gece yarısını geçse de). Kapalı gün, tatil ve izinli günde sabah hatırlatması çıkmaz.
 */
export function attendancePrompt(input: {
  /** Firmanın saat dilimindeki şu anki dakika (00:00'dan beri). */
  minutes: number;
  /** Bugünün mesaisi (kişiye özel saat uygulanmış); kapalı gün/tatilse null. */
  shift: { start: string; end: string } | null;
  /** Kapalı günde çalışılıyorsa bitiş hatırlatmasının saati. */
  endTime: string;
  checkedIn: boolean;
  /** Bugün zaten "Günü başlat" denmiş mi (gün bitmiş olabilir). */
  startedToday: boolean;
  onLeave: boolean;
  /** Açık giriş önceki güne ait (gece yarısını geçti): "Günü bitir" hemen görünür. */
  carriedOver: boolean;
}): 'start' | 'end' | null {
  const lead = ATTENDANCE_PROMPT_LEAD_MINUTES;
  if (input.checkedIn) {
    if (input.carriedOver) return 'end';
    const end = input.shift?.end ?? input.endTime;
    return input.minutes >= minutesOf(end) - lead ? 'end' : null;
  }
  if (!input.shift || input.startedToday || input.onLeave) return null;
  const end = input.shift.end === '23:59' ? 24 * 60 : minutesOf(input.shift.end);
  return input.minutes >= minutesOf(input.shift.start) - lead && input.minutes < end ? 'start' : null;
}

/** Ana sayfa "Mesai takip" satırının durumu (26.12.2026, Cenk); sıra listedeki sıradır. */
export const ATTENDANCE_BOARD_STATES = ['NOT_STARTED', 'WORKING', 'DONE', 'LEAVE', 'OFF'] as const;
export type AttendanceBoardState = (typeof ATTENDANCE_BOARD_STATES)[number];
