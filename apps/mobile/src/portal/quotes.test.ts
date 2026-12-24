import { describe, expect, it } from 'vitest';
import { appRouteForUrl, notificationTarget } from '../push/channels';
import { awaitingCount, isZero, quoteMoney, sortQuotes } from './quotes';

describe('müşteri teklif onayı uygulamada (mobil-18)', () => {
  it('cevap bekleyen teklifler üstte, bitişi yakın olan önce', () => {
    const rows = [
      { id: 'a', canDecide: false, validUntil: null },
      { id: 'b', canDecide: true, validUntil: '2027-01-10' },
      { id: 'c', canDecide: true, validUntil: '2026-12-28' },
      { id: 'd', canDecide: false, validUntil: null },
    ];
    expect(sortQuotes(rows).map((r) => r.id)).toEqual(['c', 'b', 'a', 'd']);
    expect(awaitingCount(rows)).toBe(2);
    expect(awaitingCount(undefined)).toBe(0);
  });

  it('tutar metinden biçimlenir (kayan nokta yok), para birimi simgesiyle', () => {
    expect(quoteMoney('12500.5', 'TRY', 'tr')).toBe('12.500,50 ₺');
    expect(quoteMoney('99.00', 'EUR', 'en')).toBe('99.00 €');
    expect(quoteMoney(null, 'TRY', 'tr')).toBe('—');
    expect(isZero('0.00')).toBe(true);
    expect(isZero('10.00')).toBe(false);
  });

  it('teklif bildirimi ve bağlantısı artık uygulamadaki ekranı açar (tarayıcıya atıp yeniden giriş istemez)', () => {
    const id = '019b0000-0000-7000-8000-000000000001';
    const n = { type: 'portal.parts_approval_needed', data: { url: `/portal/quotes/${id}`, quoteId: id } };
    expect(notificationTarget(n, 'portal', () => false)).toEqual({ app: `/portal/quotes/${id}` });
    expect(appRouteForUrl('/portal/quotes', 'portal')).toBe('/portal/quotes');
    expect(appRouteForUrl(`https://panel.artlift.com.tr/portal/quotes/${id}`, 'portal')).toBe(`/portal/quotes/${id}`);
  });

  it('personel müşteri teklif ekranına gidemez (taraf ayrımı korunur)', () => {
    const id = '019b0000-0000-7000-8000-000000000001';
    expect(appRouteForUrl(`/portal/quotes/${id}`, 'field')).toBeNull();
    expect(appRouteForUrl(`/portal/quotes/${id}`, 'office')).toBeNull();
  });
});
