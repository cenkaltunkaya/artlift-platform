import { describe, expect, it } from 'vitest';
import { displayDate, maskDate, monthGrid, parseDisplayDate, shiftMonth } from './date-input';

describe('tarih alanı (mobil-12)', () => {
  it('yazarken noktaları kendisi koyar', () => {
    expect(maskDate('2')).toBe('2');
    expect(maskDate('241')).toBe('24.1');
    expect(maskDate('24122')).toBe('24.12.2');
    expect(maskDate('24122026')).toBe('24.12.2026');
    expect(maskDate('24.12.2026999')).toBe('24.12.2026');
    expect(maskDate('24/12/2026')).toBe('24.12.2026');
  });
  it('gün.ay.yıl sunucunun beklediği yıl-ay-gün biçimine çevrilir', () => {
    expect(parseDisplayDate('24.12.2026')).toBe('2026-12-24');
    expect(parseDisplayDate('1.2.2027')).toBe('2027-02-01');
  });
  it('eksik ya da takvimde olmayan tarih kabul edilmez', () => {
    for (const x of ['', '24.12', '24.12.26', '31.02.2026', '00.01.2026', '12.13.2026', '2026-12-24']) expect(parseDisplayDate(x)).toBeNull();
    expect(parseDisplayDate('29.02.2028')).toBe('2028-02-29');
  });
  it('kayıtlı tarih ekranda gün.ay.yıl görünür', () => {
    expect(displayDate('2026-12-24')).toBe('24.12.2026');
    expect(displayDate('')).toBe('');
    expect(displayDate('bozuk')).toBe('');
  });
  it('takvim ızgarası Pazartesi başlar', () => {
    const g = monthGrid(2026, 12); // 1 Aralık 2026 Salı
    expect(g[0]).toEqual([null, 1, 2, 3, 4, 5, 6]);
    expect(g.at(-1)).toEqual([28, 29, 30, 31, null, null, null]);
    expect(monthGrid(2027, 2).flat().filter(Boolean)).toHaveLength(28);
  });
  it('ay ileri-geri yıl sınırını aşar', () => {
    expect(shiftMonth(2026, 12, 1)).toEqual({ y: 2027, m: 1 });
    expect(shiftMonth(2027, 1, -1)).toEqual({ y: 2026, m: 12 });
  });
});
