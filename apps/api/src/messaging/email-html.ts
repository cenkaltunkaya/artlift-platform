import { createHmac, timingSafeEqual } from 'node:crypto';
import { DESIGN_TOKENS } from '@artlift/shared';

const C = DESIGN_TOKENS.light;

/** HTML kaçışı: kullanıcı metni (bina adı, not) HTML olarak yorumlanmaz. */
export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * Düz metin gövdeden e-posta HTML'i: kaçışlı paragraflar, http(s) bağlantıları tıklanır, altta firma notu ve
 * (müşteri e-postalarında) "bu e-postaları almak istemiyorum" bağlantısı. Düz metin sürümü ayrıca gönderilir.
 */
export function emailHtml(opts: { body: string; company: string; color: string; footer: string; unsubscribe?: { text: string; url: string } | null; note?: string | null }) {
  const linkify = (line: string) =>
    escapeHtml(line).replace(/https?:\/\/[^\s<>"']+/g, (u) => `<a href="${u}" style="color:${opts.color}">${u}</a>`);
  const paragraphs = opts.body
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${p.split('\n').map(linkify).join('<br>')}</p>`)
    .join('');
  const note = opts.note ? `<p style="margin:0 0 14px;color:${C.muted}">${escapeHtml(opts.note)}</p>` : '';
  const unsub = opts.unsubscribe ? `<br><a href="${escapeHtml(opts.unsubscribe.url)}" style="color:${C.muted}">${escapeHtml(opts.unsubscribe.text)}</a>` : '';
  return `<!doctype html><html><body style="margin:0;padding:0;background:${C.canvas}"><div style="max-width:560px;margin:0 auto;padding:24px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:${C.ink};background:${C.surface}"><div style="font-weight:bold;font-size:17px;color:${opts.color};margin-bottom:16px">${escapeHtml(opts.company)}</div>${paragraphs}${note}<hr style="border:none;border-top:1px solid ${C.line};margin:20px 0"><div style="font-size:12px;color:${C.muted}">${escapeHtml(opts.footer)}${unsub}</div></div></body></html>`;
}

export function emailText(opts: { body: string; footer: string; unsubscribe?: { text: string; url: string } | null; note?: string | null }) {
  return [opts.body, opts.note ?? '', '--', opts.footer, opts.unsubscribe ? `${opts.unsubscribe.text}: ${opts.unsubscribe.url}` : ''].filter(Boolean).join('\n\n');
}

/** Abonelikten çıkış anahtarı: firma + adres, sunucu anahtarıyla imzalı (tahmin edilemez, süresiz). */
export function unsubscribeToken(secret: string, tenantId: string, email: string) {
  const e = Buffer.from(email.toLowerCase()).toString('base64url');
  const sig = createHmac('sha256', secret).update(`unsub:${tenantId}:${email.toLowerCase()}`).digest('base64url').slice(0, 32);
  return `${e}.${sig}`;
}

export function verifyUnsubscribeToken(secret: string, tenantId: string, token: string): string | null {
  const [e, sig] = token.split('.');
  if (!e || !sig) return null;
  let email: string;
  try {
    email = Buffer.from(e, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return null;
  const expected = unsubscribeToken(secret, tenantId, email).split('.')[1]!;
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b) ? email : null;
}
