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
