import { describe, expect, it } from 'vitest';
import { compareToday, quantityText, todayRows, type TodaySortRow } from './today-list';

const r = (id: string, status: string) => ({ m: { id, status } });

describe('Bugün bakım listesi (mobil-17)', () => {
  const rows = [r('a', 'IN_PROGRESS'), r('b', 'PLANNED'), r('c', 'COMPLETED'), r('d', 'COMPLETED')];
  it('tamamlanan bakımlar kapalı gelir: yalnız açık işler ve "Tamamlananlar (2)" satırı çizilir', () => {
    const out = todayRows(rows, false);
    expect(out.map((x) => x.key)).toEqual(['a', 'b', 'completed-toggle']);
    expect(out[2]).toMatchObject({ kind: 'completedToggle', count: 2, open: false });
  });
  it('açılınca tamamlananlar satırın altında gelir', () => {
    expect(todayRows(rows, true).map((x) => x.key)).toEqual(['a', 'b', 'completed-toggle', 'c', 'd']);
  });
  it('tamamlanan yoksa satır da yoktur; 300 açık bakımda 300 satır', () => {
    expect(todayRows([r('a', 'PLANNED')], false).map((x) => x.kind)).toEqual(['maintenance']);
    expect(todayRows(Array.from({ length: 300 }, (_, i) => r(`m${i}`, 'PLANNED')), false)).toHaveLength(300);
  });
});


describe('mobil-26 (7) — yakından uzağa sıralama tutarlı', () => {
  const r = (over: Partial<TodaySortRow>): TodaySortRow => ({ status: 'PLANNED', dist: null, planRank: 1, region: 'A', code: 'A-1', ...over });
  it('konumu olmayan bina aynı durumda sona düşer; sıra girişe bağlı değildir', () => {
    const rows = [r({ code: 'X', dist: null, planRank: 0 }), r({ code: 'far', dist: 900 }), r({ code: 'near', dist: 50 })];
    const sorted = (xs: TodaySortRow[]) => [...xs].sort((a, b) => compareToday(a, b, 'nearest')).map((x) => x.code);
    expect(sorted(rows)).toEqual(['near', 'far', 'X']);
    expect(sorted([...rows].reverse())).toEqual(['near', 'far', 'X']);
    expect(sorted([rows[1]!, rows[0]!, rows[2]!])).toEqual(['near', 'far', 'X']);
  });
  it('durum her zaman önce: süren iş uzakta da olsa üstte', () => {
    const rows = [r({ code: 'p', dist: 10 }), r({ code: 'i', status: 'IN_PROGRESS', dist: 5000 }), r({ code: 'c', status: 'COMPLETED', dist: 1 })];
    expect([...rows].sort((a, b) => compareToday(a, b, 'nearest')).map((x) => x.code)).toEqual(['i', 'p', 'c']);
  });
  it('plana göre: geciken önce, sonra bölge ve kod', () => {
    const rows = [r({ code: 'b', region: 'B' }), r({ code: 'late', planRank: 0, region: 'Z' }), r({ code: 'a', region: 'A' })];
    expect([...rows].sort((a, b) => compareToday(a, b, 'plan')).map((x) => x.code)).toEqual(['late', 'a', 'b']);
  });
});

describe('mobil-26 (6) — stok adedi dile göre', () => {
  it('tr ve en ayrı biçim', () => {
    expect(quantityText('1250.5', 'tr')).toBe('1.250,5');
    expect(quantityText('1250.5', 'en')).toBe('1,250.5');
    expect(quantityText('3.000', 'tr')).toBe('3');
    expect(quantityText(null, 'tr')).toBe('—');
  });
});
