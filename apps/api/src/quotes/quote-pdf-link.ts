import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * mobil-18 (24.12.2026 denetim) — telefon uygulamasından teklif PDF'i. Uygulamanın oturumu tarayıcıya taşınmaz; yetkisi
 * denetlenmiş müşteriye yalnız O teklifin PDF'ini açan, 5 dakika geçerli imzalı adres verilir. Adres oturum açmaz,
 * başka kayda/uca erişim vermez. İmza: firma + kişi + teklif + bitiş anı.
 */
export const QUOTE_PDF_LINK_TTL_S = 5 * 60;

type Subject = { tenantId: string; userId: string; quoteId: string };
const signature = (secret: string, p: Subject & { exp: number }) =>
  createHmac('sha256', secret).update(`quote-pdf:${p.tenantId}:${p.userId}:${p.quoteId}:${p.exp}`).digest('base64url');

export function signQuotePdfPath(secret: string, p: Subject, nowMs = Date.now()) {
  const exp = Math.floor(nowMs / 1000) + QUOTE_PDF_LINK_TTL_S;
  return { path: `/public/quote-pdf/${p.quoteId}?u=${p.userId}&e=${exp}&s=${signature(secret, { ...p, exp })}`, expiresAt: new Date(exp * 1000).toISOString() };
}

export function verifyQuotePdfLink(secret: string, p: Subject, e: unknown, s: unknown, nowMs = Date.now()): boolean {
  if (typeof e !== 'string' || typeof s !== 'string' || !/^\d{1,12}$/.test(e)) return false;
  const exp = Number(e);
  if (exp * 1000 <= nowMs) return false;
  const a = Buffer.from(s);
  const b = Buffer.from(signature(secret, { ...p, exp }));
  return a.length === b.length && timingSafeEqual(a, b);
}
