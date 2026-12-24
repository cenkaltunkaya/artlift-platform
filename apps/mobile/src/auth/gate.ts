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
  // mobil-20: zorunlu güncellemede oturum yoksa da güncelleme ekranında KALINIR (eskiden /update ile /login arasında
  // sonsuz yönlendirme olup ekran boş kalıyordu).
  if (update && last === 'update') return null;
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

/**
 * 24.12.2026 denetim (mobil-08): giriş yapılmamışken açılan asansör QR bağlantısı (`/q/<kod>`) unutulmaz. Kapı kişiyi
 * giriş ekranına gönderirken hedefi saklar; giriş (ve gerekiyorsa taraf seçimi) bitince o adrese devam edilir.
 * Yalnız QR bağlantısı saklanır (başka adresler taraf ana sayfasına düşer; yetkisiz ekran açılmasın).
 */
export function deepLinkToKeep(session: SessionState, pathname: string): string | null {
  if (session.status !== 'signedOut') return null;
  const m = pathname.match(/^\/q\/([^/?#]+)$/);
  return m ? `/q/${m[1]}` : null;
}

/** Saklanan hedefe şimdi gidilsin mi: oturum açık, taraf seçili ve kişi artık bir taraf ekranında (giriş akışı bitti). */
export function resumeDeepLink(a: { session: SessionState; pending: string | null; segments: readonly string[] }): string | null {
  if (!a.pending || a.session.status !== 'signedIn' || !a.session.side) return null;
  return (a.segments[0] ?? '') === a.session.side ? a.pending : null;
}
