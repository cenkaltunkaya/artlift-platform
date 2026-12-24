import { describe, expect, it } from 'vitest';
import { QUOTE_PDF_LINK_TTL_S, signQuotePdfPath, verifyQuotePdfLink } from './quote-pdf-link.js';

describe('mobil-18 — imzalı teklif PDF adresi', () => {
  const secret = 'x'.repeat(32);
  const p = { tenantId: 't1', userId: 'u1', quoteId: 'q1' };
  const now = 1_800_000_000_000;
  const q = new URL(signQuotePdfPath(secret, p, now).path, 'http://x').searchParams;
  it('5 dakika geçerli, sonra değil; başka firma, kişi, teklif ya da anahtarla açılmaz', () => {
    expect(verifyQuotePdfLink(secret, p, q.get('e'), q.get('s'), now)).toBe(true);
    expect(verifyQuotePdfLink(secret, p, q.get('e'), q.get('s'), now + QUOTE_PDF_LINK_TTL_S * 1000)).toBe(false);
    for (const other of [{ tenantId: 't2' }, { userId: 'u2' }, { quoteId: 'q2' }]) expect(verifyQuotePdfLink(secret, { ...p, ...other }, q.get('e'), q.get('s'), now)).toBe(false);
    expect(verifyQuotePdfLink('y'.repeat(32), p, q.get('e'), q.get('s'), now)).toBe(false);
    expect(verifyQuotePdfLink(secret, p, undefined, ['a'], now)).toBe(false);
  });
});
