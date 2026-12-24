import { describe, expect, it } from 'vitest';
import { ReportGate } from './report-gate.js';

/** Denetim 24.12.2026, mimari-09: aynı anda en çok N ağır rapor hesaplanır; fazlası sırayla bekler. */
describe('ReportGate', () => {
  it('sınırdan fazlası aynı anda çalışmaz, sırayla ve hepsi tamamlanır', async () => {
    const gate = new ReportGate(2);
    let running = 0;
    let peak = 0;
    const order: number[] = [];
    const job = (i: number) =>
      gate.run(async () => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 15));
        running--;
        order.push(i);
        return i * 2;
      });
    const out = await Promise.all([1, 2, 3, 4, 5, 6].map(job));
    expect(out).toEqual([2, 4, 6, 8, 10, 12]);
    expect(peak).toBe(2);
    expect(order).toEqual([1, 2, 3, 4, 5, 6]);
    expect(gate.stats).toEqual({ active: 0, waiting: 0 });
  });

  it('hata veren rapor yerini bırakır; hata aynen yükselir', async () => {
    const gate = new ReportGate(1);
    await expect(gate.run(async () => Promise.reject(new Error('rapor hatası')))).rejects.toThrow('rapor hatası');
    expect(gate.stats).toEqual({ active: 0, waiting: 0 });
    expect(await gate.run(async () => 'tamam')).toBe('tamam');
  });
});
