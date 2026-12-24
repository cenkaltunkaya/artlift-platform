/**
 * Çevrimdışı kuyruk yardımcıları (mimari M.3, 24.12.2026). Telefon/tarayıcı çekimsizken işlemi kuyruğa alır ve çekim
 * gelince aynı tekil kimlikle (`clientId`) yeniden gönderir; sunucu ikinci isteği yeni kayıt açmadan karşılar.
 */

/** Telefonun bildirdiği işlem anı en çok bu kadar eski olabilir; daha eskisi yok sayılır (sunucu anı kullanılır). */
export const OFFLINE_MAX_AGE_MS = 7 * 86_400_000;

/**
 * Telefonun bildirdiği işlem anı. Gelecekteki an sunucu anına çekilir (telefon saati ileride olabilir); `floor`dan
 * (ör. kaydın açılışı) önceki an `floor`a çekilir; 7 günden eski ya da bozuk değer yok sayılır (sunucu anı). İstek
 * bu yüzden reddedilmez: kuyruktaki kayıt saat hatası yüzünden "işlenemedi"ye düşmemeli.
 */
export function occurredAtOr(claimed: string | Date | null | undefined, now: Date, floor?: Date | null): Date {
  const t = claimed ? new Date(claimed).getTime() : Number.NaN;
  if (Number.isNaN(t) || now.getTime() - t > OFFLINE_MAX_AGE_MS) return now;
  return new Date(Math.min(now.getTime(), Math.max(t, floor ? Math.min(floor.getTime(), now.getTime()) : t)));
}

/** Tekil `client_id` dizini ihlali (aynı kimlikle eşzamanlı iki istek): ilk kayıt okunup dönülür, 500 verilmez. */
export const isUniqueClientId = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'P2002' && JSON.stringify((e as { meta?: unknown }).meta ?? {}).includes('client_id');
