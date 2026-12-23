/**
 * Aşama 14 — telefondaki gönderim kuyruğunun yanıt sınıflandırması (mimari M.3). Saf fonksiyonlar: mobil uygulama
 * (ve ileride web kuyruğu) aynı kuralı kullanır.
 *
 * | Yanıt                                   | Ne olur                                                         |
 * |-----------------------------------------|-----------------------------------------------------------------|
 * | 2xx                                     | SENT: gönderildi; dosyalar silinir                              |
 * | Ağ hatası, zaman aşımı, 408, 429, 5xx   | RETRY: kuyruk durur, artan aralıkla (30 sn → 15 dk) tekrar dener |
 * | 401                                     | REFRESH: token yenilenir, tekrar denenir                        |
 * | 401 + SESSION_WIPE                      | WIPE: yerel veri silinir, giriş ekranı                          |
 * | 426 (APP_UPDATE_REQUIRED)               | RETRY: saha gönderim uçları muaftır; yine de gelirse beklenir   |
 * | 400, 403, 404, 409, 410, 422            | UNPROCESSED: ham kayıt POST /field/unprocessed'e, kuyruk geçer  |
 */

export type OutboxOutcome = 'SENT' | 'RETRY' | 'REFRESH' | 'WIPE' | 'UNPROCESSED';

export interface OutboxResponse {
  /** HTTP durum kodu; ağ hatası/zaman aşımında boş. */
  status?: number | null;
  /** Hata gövdesindeki `code` (ör. SESSION_WIPE, MAINTENANCE_ALREADY_DONE). */
  code?: string | null;
}

const UNPROCESSED_STATUSES = new Set([400, 403, 404, 409, 410, 422]);

export function classifyOutboxResponse(r: OutboxResponse): OutboxOutcome {
  const s = r.status ?? 0;
  if (!s) return 'RETRY';
  if (s >= 200 && s < 300) return 'SENT';
  if (s === 401) return r.code === 'SESSION_WIPE' ? 'WIPE' : 'REFRESH';
  if (UNPROCESSED_STATUSES.has(s)) return 'UNPROCESSED';
  if (s === 408 || s === 429 || s >= 500) return 'RETRY';
  if (s === 426) return 'RETRY';
  // Diğer 4xx (ör. 413 çok büyük) kendiliğinden düzelmez: kayıt işlenemedi olarak ofise gider.
  if (s >= 400 && s < 500) return 'UNPROCESSED';
  return 'RETRY';
}

/** Tekrar deneme aralığı: 30 sn, 1 dk, 2 dk, 4 dk ... en fazla 15 dk. `attempt` 1'den başlar. */
export const OUTBOX_RETRY_MIN_MS = 30_000;
export const OUTBOX_RETRY_MAX_MS = 15 * 60_000;
export function outboxRetryDelayMs(attempt: number): number {
  const n = Math.max(1, Math.floor(attempt));
  return Math.min(OUTBOX_RETRY_MAX_MS, OUTBOX_RETRY_MIN_MS * 2 ** Math.min(n - 1, 10));
}

/** Telefondaki 12 saat hatırlatması: en eski bekleyen kayıttan bu kadar sonra bir kez yerel bildirim. */
export const OUTBOX_REMINDER_HOURS = 12;
export const outboxReminderDue = (oldestPendingAt: Date | null, now: Date) =>
  !!oldestPendingAt && now.getTime() - oldestPendingAt.getTime() >= OUTBOX_REMINDER_HOURS * 3_600_000;

/**
 * Ar-Ge tur 6 kalanları (23.12.2026): kural retleri. Form taşımayan saha işlemleri (başlatma, varış, gördüm, yola çıktım,
 * sonra döneceğim, kurtarıldı, ilk konum, giriş-çıkış) iş kuralı yüzünden reddedilirse ofisin yapacağı bir şey yoktur:
 * kayıt ofise ("işlenemeyen saha kaydı") iletilmez, teknisyene ne yapacağı söylenir. Form taşıyan kayıtlar (bakım formu,
 * arıza kapanışı, parça talebi …) veri kaybolmasın diye her zaman ofise gider. Bilinmeyen kodlar da ofise gider.
 */
export const RULE_REJECTION_ACTIONS = ['MAINTENANCE_START', 'FAULT_ARRIVE', 'ATTENDANCE', 'OTHER'] as const;
export const RULE_REJECTION_CODES = [
  'ANOTHER_FAULT_IN_PROGRESS',
  'ANOTHER_MAINTENANCE_IN_PROGRESS',
  'QR_REQUIRED',
  'QR_PERMISSION_INVALID',
  'LOCATION_REQUIRED',
  'LOCATION_TOO_FAR',
  'BUILDING_LOCATION_REQUIRED',
  'LOCATION_REF_MISMATCH',
  'LOCATION_INACCURATE',
  'FAULT_NOT_ASSIGNED',
  'FAULT_NOT_IN_PROGRESS',
  'FAULT_ALREADY_TAKEN',
  'FAULT_CLOSED',
  'FAULT_NOT_TRAPPED',
  'FAULT_ELEVATOR_MISMATCH',
  'FAULT_ASSIGNED_ON_ELEVATOR',
  'FAULT_HAS_PART_REQUEST',
  'NO_OPEN_PART_REQUEST',
  'MAINTENANCE_ALREADY_DONE',
  'MAINTENANCE_IN_PROGRESS_BY_OTHER',
  'MAINTENANCE_DELETED',
  'ELEVATOR_CODE_NOT_FOUND',
  'ELEVATOR_ARCHIVED',
  'ELEVATOR_INSTALLING',
  'CUSTOMER_IS_PROSPECT',
  'TIMESHEET_LOCKED',
] as const;
export type RuleRejectionCode = (typeof RULE_REJECTION_CODES)[number];

export function isRuleRejection(action: string | null | undefined, code: string | null | undefined): boolean {
  if (!action || !code) return false;
  return (RULE_REJECTION_ACTIONS as readonly string[]).includes(action) && (RULE_REJECTION_CODES as readonly string[]).includes(code);
}
