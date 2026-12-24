import { describe, expect, it } from 'vitest';
import { todayRows } from './today-list';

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
