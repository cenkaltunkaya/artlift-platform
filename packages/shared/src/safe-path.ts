import { parseUrl } from './url.js';

/**
 * Giriş/şifre değişimi sonrası "next" adresi yalnız bu sitenin içindeki bir yol olabilir (açık yönlendirme koruması,
 * güvenlik incelemesi 22.12.2026). Tarayıcılar "\" işaretini "/" sayar: "/\kotu.site" ve "//kotu.site" başka siteye
 * gider; ayrıca sekme/satır sonu gibi görünmez karakterler adres çözülürken silinir. Bunların hepsi ana sayfaya döner.
 */
export function safeNextPath(v: string | null | undefined, fallback = '/'): string {
  if (!v || v.length > 2000) return fallback;
  if (!v.startsWith('/') || v.startsWith('//')) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(v)) return fallback;
  try {
    const u = parseUrl(v, 'https://yerel.invalid');
    if (u.origin !== 'https://yerel.invalid') return fallback;
    return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return fallback;
  }
}
