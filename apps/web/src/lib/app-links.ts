/**
 * Aşama 14 (mimari M.7): uygulama bağlantıları. Uygulama yüklüyse bu yollar uygulamada, değilse web'de açılır.
 * Değerler ortam değişkenlerinden gelir; ayarlanmamışsa yer tutucu döner (mağaza kaydından önce doğrulama başarısız
 * olur, zararsızdır). Gizli değildir.
 */
export const APP_BUNDLE_ID_DEFAULT = 'tr.com.artlift.app';
/** Apple takım kimliği yer tutucusu (10 karakter). Gerçek değer: APPLE_TEAM_ID. */
export const APPLE_TEAM_ID_PLACEHOLDER = 'XXXXXXXXXX';
/** Android imza parmak izi yer tutucusu. Gerçek değer(ler): ANDROID_CERT_SHA256 (virgülle birden fazla). */
export const ANDROID_SHA256_PLACEHOLDER = Array.from({ length: 32 }, () => '00').join(':');

/** Uygulamada açılan yollar: asansör QR'ı, kısa form, saha, portal ve bildirim adresleri. */
export const APP_LINK_PATHS = [
  '/q/*',
  '/f/*',
  '/field',
  '/field/*',
  '/portal',
  '/portal/*',
  '/faults/*',
  '/part-requests/*',
  '/maintenance/*',
  '/work-orders/*',
  '/inspections/*',
  '/staff/approvals',
  '/me/*',
] as const;

export function appLinkConfig(env: Record<string, string | undefined> = process.env) {
  const bundleId = env.MOBILE_BUNDLE_ID?.trim() || APP_BUNDLE_ID_DEFAULT;
  const teamId = env.APPLE_TEAM_ID?.trim() || APPLE_TEAM_ID_PLACEHOLDER;
  const fingerprints = (env.ANDROID_CERT_SHA256 ?? '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  return { bundleId, appId: `${teamId}.${bundleId}`, fingerprints: fingerprints.length ? fingerprints : [ANDROID_SHA256_PLACEHOLDER] };
}

export const JSON_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' };
