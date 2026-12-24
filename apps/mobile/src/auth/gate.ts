import type { SessionState, Side } from './session';

/**
 * Kapı yönlendirmesi (kök `_layout` Gate): oturum durumuna ve bulunulan yola göre gidilecek adres; yerinde kalınacaksa `null`.
 * Saf işlev; ekran ve yönlendirici bağımlılığı yoktur (birim testi: gate.test.ts).
 */

/** Güncelleme ekranındayken bile açılabilen yollar (bekleyen kayıtlar gönderilebilsin). */
export const ALLOWED_WHEN_OUTDATED = new Set(['update', 'outbox']);

export type GateInput = {
  session: SessionState;
  /** Zorunlu güncelleme var mı. */
  update: boolean;
  /** Bulunulan yolun parçaları (expo-router `useSegments`). */
  segments: readonly string[];
};

export function sideHome(side: Side): string {
  return `/${side}`;
}

export function gateRedirect({ session, update, segments }: GateInput): string | null {
  const first = segments[0] ?? '';
  const last = segments[segments.length - 1] ?? '';
  if (session.status === 'loading') return null;
  if (update && !ALLOWED_WHEN_OUTDATED.has(last)) return '/update';
  if (session.status === 'signedOut') return first === 'login' ? null : '/login';
  if (!session.side) return first === 'choose-side' ? null : '/choose-side';
  // Taraf seçiliyken `choose-side` açık kalabilir ("Ben > Ekranları değiştir"); seçimden sonraki geçişi `afterSidePick` verir.
  const allowedRoots = new Set<string>([session.side, 'account', 'q', 'update', 'choose-side']);
  return allowedRoots.has(first) ? null : sideHome(session.side);
}

/**
 * Taraf seçim ekranında bir karta dokunulunca gidilecek adres. Seçim ekranı kapı için "izinli" bir yol olduğundan kapı
 * buradan kendiliğinden çıkarmaz; ekran bu adrese kendisi geçer (mobil-01: seçimden sonra ekranda takılı kalıyordu).
 * Kişinin o tarafa yetkisi yoksa `null` (geçiş yok).
 */
export function afterSidePick(picked: Side, available: readonly Side[]): string | null {
  return available.includes(picked) ? sideHome(picked) : null;
}
