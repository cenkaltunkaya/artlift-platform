import { describe, expect, it } from 'vitest';
import { packageAge } from './package-age';

const now = new Date('2026-12-24T12:00:00+03:00');

describe('telefondaki paketin yaşı', () => {
  it('paket hiç inmediyse ya da tarih bozuksa bilgi yok', () => {
    expect(packageAge(null, now)).toBeNull();
    expect(packageAge('bozuk', now)).toBeNull();
  });
  it('yeni paket uyarı vermez', () => {
    expect(packageAge('2026-12-24T11:50:00+03:00', now)).toEqual({ sameDay: true, stale: false, unit: 'hours', count: 0 });
    expect(packageAge('2026-12-24T09:01:00+03:00', now)).toMatchObject({ stale: false, count: 2 });
  });
  it('3 saatten eski paket uyarı verir (saat olarak)', () => {
    expect(packageAge('2026-12-24T07:00:00+03:00', now)).toEqual({ sameDay: true, stale: true, unit: 'hours', count: 5 });
  });
  it('dünden kalan paket: tarih de yazılır; 24 saati geçince gün olarak', () => {
    // Dün 23:30 (Türkiye saati): 12,5 saat önce, ama bugün değil.
    expect(packageAge('2026-12-23T23:30:00+03:00', now)).toEqual({ sameDay: false, stale: true, unit: 'hours', count: 12 });
    expect(packageAge('2026-12-21T08:12:00+03:00', now)).toEqual({ sameDay: false, stale: true, unit: 'days', count: 3 });
  });
  it('gün sınırı Türkiye saatine göredir (UTC değil)', () => {
    // 24 Aralık 00:30 TSİ = 23 Aralık 21:30 UTC; bugün sayılır.
    expect(packageAge('2026-12-23T21:30:00Z', new Date('2026-12-24T02:00:00+03:00'))?.sameDay).toBe(true);
  });
  it('telefon saati geri alınmışsa eksi yaş çıkmaz', () => {
    expect(packageAge('2026-12-24T13:00:00+03:00', now)).toMatchObject({ stale: false, count: 0 });
  });
});
