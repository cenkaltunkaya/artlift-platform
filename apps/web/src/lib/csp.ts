/**
 * Güvenlik incelemesi madde 11 (23.12.2026): web sayfalarının İçerik Güvenlik Politikası (CSP). Ayrıntı:
 * docs/02-mimari.md §11 "İçerik güvenlik politikası".
 *
 * - Betik: yalnız her istekte yeni üretilen tek kullanımlık anahtarı (nonce) taşıyanlar ve onların yüklediği
 *   parçalar ('strict-dynamic'). Sayfaya sızdırılmış bir <script> ya da onclick="..." çalışmaz.
 *   Google Haritalar betiği bizim (nonce'lu) kodumuzun eklediği <script> olduğu için 'strict-dynamic' ile yüklenir.
 *   Haritalar 'unsafe-eval' ister (Google'ın önerdiği politika); yalnız harita anahtarı tanımlıysa eklenir.
 * - Worker: pdf.js işçisi kendi sitemizden, Haritalar işçileri blob: ile. Anlık bildirim service worker'ı (/sw.js) 'self'.
 * - Stil: React'in style="..." öznitelikleri ve Next'in stilleri için 'unsafe-inline' (stil üzerinden betik çalışmaz).
 * - Görsel: kendi sitemiz + data:/blob: (profil fotoğrafı kırpma, imza PNG'si, QR) + Google harita döşemeleri.
 * - Bağlantı: kendi sitemiz + data:/blob: (imza/fotoğraf yüklemeden önce fetch(dataUrl) ile dosyaya çevrilir).
 * - Çerçeve: PDF önizleme/yazdırma blob: çerçevesi; başka site bizi çerçeveye alamaz (frame-ancestors 'self').
 */
export const GOOGLE_MAPS_SOURCES = {
  script: ['https://maps.googleapis.com', 'https://maps.gstatic.com'],
  img: ['https://*.googleapis.com', 'https://*.gstatic.com', 'https://*.google.com', 'https://*.googleusercontent.com'],
  connect: ['https://*.googleapis.com', 'https://*.google.com', 'https://*.gstatic.com'],
  font: ['https://fonts.gstatic.com'],
  style: ['https://fonts.googleapis.com'],
  frame: ['https://*.google.com'],
};

export function buildCsp(opts: { nonce: string; dev?: boolean; maps?: boolean }): string {
  const m = opts.maps ? GOOGLE_MAPS_SOURCES : { script: [], img: [], connect: [], font: [], style: [], frame: [] };
  const evalSrc = opts.dev || opts.maps ? ["'unsafe-eval'"] : [];
  const d: Record<string, string[]> = {
    'default-src': ["'self'"],
    // 'self' ve https: yalnız 'strict-dynamic' bilmeyen eski tarayıcılar için yedek; yeni tarayıcılar yok sayar.
    'script-src': ["'self'", `'nonce-${opts.nonce}'`, "'strict-dynamic'", ...evalSrc, ...m.script],
    'script-src-attr': ["'none'"],
    'style-src': ["'self'", "'unsafe-inline'", ...m.style],
    'img-src': ["'self'", 'data:', 'blob:', ...m.img],
    'font-src': ["'self'", 'data:', ...m.font],
    // data:/blob: — imza ve fotoğraflar yüklenmeden önce `fetch(dataUrl).blob()` ile dosyaya çevrilir.
    'connect-src': ["'self'", 'data:', 'blob:', ...m.connect],
    'worker-src': ["'self'", 'blob:'],
    'frame-src': ["'self'", 'blob:', ...m.frame],
    'media-src': ["'self'", 'blob:', 'data:'],
    'manifest-src': ["'self'"],
    'object-src': ["'self'", 'blob:'],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'self'"],
  };
  return Object.entries(d)
    .map(([k, v]) => `${k} ${v.join(' ')}`)
    .join('; ');
}
