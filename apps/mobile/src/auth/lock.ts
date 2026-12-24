/**
 * mobil-26 (4) — yüz/parmak izi kilidi kararı (saf; testli).
 * Açılışta ayar okunana kadar içerik ÖRTÜLÜ durur ('checking'): ayar açıksa bir an bile içerik görünmez.
 * Arka planda 5 dakikadan uzun kalındıysa dönüşte yeniden kilitlenir.
 */
export type LockState = 'checking' | 'locked' | 'open';
export const LOCK_AFTER_MS = 5 * 60_000;

/** Ayar okununca: açık → kilitli, kapalı → açık. */
export const lockAfterRead = (biometricOn: boolean): LockState => (biometricOn ? 'locked' : 'open');

/** Uygulama öne geldiğinde yeniden kilit gerekir mi. */
export function shouldRelock(backgroundAt: number | null, now: number): boolean {
  return backgroundAt != null && now - backgroundAt > LOCK_AFTER_MS;
}

/** Örtü görünür mü (oturum yoksa kilit de yok). */
export const coverVisible = (state: LockState, signedIn: boolean): boolean => signedIn && state !== 'open';
