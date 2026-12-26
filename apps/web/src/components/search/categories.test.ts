import { describe, expect, it } from 'vitest';
import { hitScore, splitCategory } from './categories';

const words = { faults: 'arıza,arızalar', quotes: 'teklif,teklifler', workOrders: 'iş emri,iş emirleri', partRequests: 'parça talebi' };

describe('splitCategory', () => {
  it('tür adını başta ve sonda ayırır, harf farkı gözetmez', () => {
    expect(splitCategory('arıza', words)).toEqual({ key: 'faults', rest: '' });
    expect(splitCategory('ARIZA çınar sitesi', words)).toEqual({ key: 'faults', rest: 'çınar sitesi' });
    expect(splitCategory('Çınar teklifler', words)).toEqual({ key: 'quotes', rest: 'Çınar' });
    expect(splitCategory('is emri lale', words)).toEqual({ key: 'workOrders', rest: 'lale' });
  });
  it('kelimenin parçası ya da ortadaki kelime tür adı sayılmaz', () => {
    expect(splitCategory('arızalı kapı', words)).toBeNull();
    expect(splitCategory('kapı arıza notu', words)).toBeNull();
    expect(splitCategory('', words)).toBeNull();
  });
});

describe('hitScore', () => {
  it('birebir ve belge numarası eşleşmesi önce gelir', () => {
    expect(hitScore('çınar', 'Çınar')).toBeGreaterThan(hitScore('çınar', 'Çınar Sitesi'));
    expect(hitScore('AR-2026-0012', 'Lale – A1', 'AR-2026-0012 · Kapı')).toBe(5);
    expect(hitScore('çınar', 'Çınar Sitesi')).toBeGreaterThan(hitScore('çınar', 'Yeni Çınar'));
    expect(hitScore('çınar', 'Lale')).toBe(0);
  });
});
