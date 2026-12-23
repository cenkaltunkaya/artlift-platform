import { z } from 'zod';

/**
 * Ar-Ge tur 8: arızada hedef süre (müdahale = sahaya varış hedefi) ve canlı sayaç. Saf hesap: web, telefon ve sunucu
 * aynı fonksiyonu kullanır. Süre duvar saatiyle sayılır: mesai dışı ve tatil yok sayılmaz (gece açılan arızanın
 * sayacı da akar). Başlangıç arızanın açılış anı (`createdAt`), bitiş sahaya varış (`arrivedAt`).
 */
export const FAULT_TARGET_TIERS = ['TRAPPED', 'URGENT', 'NORMAL'] as const;
export type FaultTargetTier = (typeof FAULT_TARGET_TIERS)[number];

/** Varsayılanlar: mahsur 30 dk, acil 2 saat, normal 8 saat (açılıştan itibaren; mesai dışı da sayılır). */
export const DEFAULT_FAULT_TARGETS = { trappedMinutes: 30, urgentMinutes: 120, normalMinutes: 480 } as const;

export const faultTargetsSchema = z.object({
  trappedMinutes: z.coerce.number().int('errors.invalid_number').min(5, 'errors.invalid_number').max(1440, 'errors.invalid_number').default(DEFAULT_FAULT_TARGETS.trappedMinutes),
  urgentMinutes: z.coerce.number().int('errors.invalid_number').min(10, 'errors.invalid_number').max(2880, 'errors.invalid_number').default(DEFAULT_FAULT_TARGETS.urgentMinutes),
  normalMinutes: z.coerce.number().int('errors.invalid_number').min(30, 'errors.invalid_number').max(10080, 'errors.invalid_number').default(DEFAULT_FAULT_TARGETS.normalMinutes),
});
export type FaultTargets = z.output<typeof faultTargetsSchema>;

type TierInput = { trapped: boolean; urgent?: boolean | null };
type TimeInput = string | Date | number;
const ms = (v: TimeInput) => (typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : v.getTime());

/** Mahsur kalma önce gelir; "Acil" yalnız mahsur değilse geçerlidir. */
export const faultTargetTier = (f: TierInput): FaultTargetTier => (f.trapped ? 'TRAPPED' : f.urgent ? 'URGENT' : 'NORMAL');

export function faultTargetMinutes(f: TierInput, targets: FaultTargets): number {
  const tier = faultTargetTier(f);
  return tier === 'TRAPPED' ? targets.trappedMinutes : tier === 'URGENT' ? targets.urgentMinutes : targets.normalMinutes;
}

/**
 * REMAINING: varılmadı, süre var ("Kalan 12 dk"). OVERDUE: varılmadı, süre geçti ("Gecikti 5 dk").
 * ON_TIME: hedef içinde varıldı ("Hedefte"). LATE: geç varıldı ("8 dk geç vardı"). `minutes` tam dakikadır, en az 1
 * (ON_TIME'da 0).
 */
export type FaultTargetState = 'REMAINING' | 'OVERDUE' | 'ON_TIME' | 'LATE';
export type FaultTargetStatus = { state: FaultTargetState; minutes: number; dueAt: number; targetMinutes: number };

type StatusInput = { status: string; createdAt: TimeInput; arrivedAt?: TimeInput | null; postponedUntil?: string | Date | null };

/** 23.12.2026 (Cenk): ertelenen arızada hedef süre ertelenen günün bu saatinden (Türkiye) yeniden sayılır. */
export const FAULT_POSTPONE_START = '09:00';

/** 'YYYY-MM-DD' (Prisma `@db.Date` değeri UTC gece yarısıdır; ISO metni de kabul edilir). */
export const postponeDay = (v: string | Date | null | undefined): string | null => (!v ? null : typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10));

/** Ertelenen günün başlangıcı (09:00 Türkiye, sabit UTC+3). */
export const postponeStartMs = (day: string) => Date.parse(`${day}T${FAULT_POSTPONE_START}:00+03:00`);

/** Hedef sürenin başladığı an: açılış anı; ertelenmişse ertelenen günün 09:00'ı (hangisi sonraysa). */
export function faultTargetStart(f: { createdAt: TimeInput; postponedUntil?: string | Date | null }): number {
  const created = ms(f.createdAt);
  const day = postponeDay(f.postponedUntil);
  return day ? Math.max(created, postponeStartMs(day)) : created;
}

/**
 * Arızanın hedef durumu; `now` sunucu saatine göre verilmelidir (istemci saat farkını düzeltir). İptal edilen
 * arızada ve sahaya varılmadan kapatılan (ofisten giderilen) arızada durum yoktur (`null`). Ertelenen arızada süre
 * ertelenen günün 09:00'ından sayılır; o ana kadar (varılmadıysa) durum yoktur (docs/01 "Arıza erteleme").
 */
export function faultTargetStatus(f: StatusInput, targetMinutes: number | null | undefined, now: TimeInput): FaultTargetStatus | null {
  if (!targetMinutes || targetMinutes <= 0) return null;
  if (f.status === 'CANCELLED') return null;
  const start = faultTargetStart(f);
  if (!Number.isFinite(start)) return null;
  const dueAt = start + targetMinutes * 60_000;
  if (f.arrivedAt) {
    const late = ms(f.arrivedAt) - dueAt;
    if (late <= 0) return { state: 'ON_TIME', minutes: 0, dueAt, targetMinutes };
    return { state: 'LATE', minutes: Math.max(1, Math.ceil(late / 60_000)), dueAt, targetMinutes };
  }
  if (f.status === 'RESOLVED') return null;
  if (ms(now) < start) return null;
  const left = dueAt - ms(now);
  if (left > 0) return { state: 'REMAINING', minutes: Math.max(1, Math.ceil(left / 60_000)), dueAt, targetMinutes };
  return { state: 'OVERDUE', minutes: Math.max(1, Math.floor(-left / 60_000)), dueAt, targetMinutes };
}

/** Gösterim için saat + dakika ("1 sa 20 dk"). */
export const splitMinutes = (m: number) => ({ hours: Math.floor(m / 60), minutes: m % 60 });

/**
 * İstemci ile sunucu saati arasındaki fark (ms): `Date` yanıt başlığından. Başlık yoksa/okunamazsa `null`.
 * Sunucu saati = istemci saati + fark.
 */
export function clockOffsetFromDateHeader(header: string | null | undefined, receivedAt: number): number | null {
  if (!header) return null;
  const server = Date.parse(header);
  if (!Number.isFinite(server)) return null;
  // Başlık saniye hassasiyetindedir; yarım saniye eklemek ortalama hatayı sıfırlar.
  return server + 500 - receivedAt;
}
