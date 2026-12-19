import { describe, expect, it } from 'vitest';
import { buildPlan } from './plan.js';
import type { Cell, Table } from './table.js';

/** Asansör listesinde yalnız bakım ücreti farklı satırlar; her satır ayrı cari/bina/asansör. */
function elevators(prices: Cell[], extra: Record<string, Cell> = {}): Table {
  return {
    headers: ['cari kod', 'cari adi', 'bina adi', 'asansor adi', 'bakim ucreti', ...Object.keys(extra)],
    rows: prices.map((p, i) => ({ 'cari kod': `C${i}`, 'cari adi': `Cari ${i}`, 'bina adi': `Bina ${i}`, 'asansor adi': `Asansör ${i}`, 'bakim ucreti': p, ...extra, __row: i + 2 })),
  };
}

const prices = (t: Table) => {
  const plan = buildPlan(null, t);
  const all = plan.customers.flatMap((c) => c.buildings.flatMap((b) => b.elevators));
  all.sort((a, b) => a.row - b.row);
  return { values: all.map((e) => e.importData.maintenancePrice), warnings: plan.warnings.filter((w) => w.code.endsWith('_PRICE')) };
};

describe('veri aktarımı: Türkçe biçimli bakım ücreti (kayan nokta yok)', () => {
  it('Türkçe binlik ve kuruş ayracı doğru okunur', () => {
    const r = prices(elevators(['1.500', '1.500,00', '1500,5', '1500', '1.250,75 TL', '₺2.000', 1750.5, '1500.50', '']));
    expect(r.values).toEqual(['1500.00', '1500.00', '1500.50', '1500.00', '1250.75', '2000.00', '1750.50', '1500.50', null]);
    expect(r.warnings).toEqual([]);
  });

  it('okunamayan, eksi veya kuruştan fazla haneli tutar boş kalır ve önizlemede satır uyarısı olur', () => {
    const r = prices(elevators(['bin beş yüz', '-1500', '1.500,005', '1.50.0', 1500.555]));
    expect(r.values).toEqual([null, null, null, null, null]);
    expect(r.warnings.map((w) => [w.code, w.row, w.params.value])).toEqual([
      ['INVALID_PRICE', 2, 'bin beş yüz'],
      ['INVALID_PRICE', 3, '-1500'],
      ['INVALID_PRICE', 4, '1.500,005'],
      ['INVALID_PRICE', 5, '1.50.0'],
      ['INVALID_PRICE', 6, '1500.555'],
    ]);
    expect(r.warnings[0]).toMatchObject({ file: 'elevators', params: { name: 'Asansör 0', field: 'maintenancePrice' } });
  });

  it('belirsiz "1,500" (1,5 mi 1.500 mü?) tahmin edilmez: boş kalır, uyarı verir', () => {
    const r = prices(elevators(['1,500', '12,500', '12,50', '1500,500']));
    // "1500,500": binlik grubu olamaz (4 hane), kuruş ayracıdır; sondaki sıfır hane sayılmaz.
    expect(r.values).toEqual([null, null, '12.50', '1500.50']);
    expect(r.warnings.map((w) => w.code)).toEqual(['AMBIGUOUS_PRICE', 'AMBIGUOUS_PRICE']);
  });

  it('tam sayı alanlarında da Türkçe binlik okunur ("1.000" kg → 1000)', () => {
    const plan = buildPlan(null, elevators(['1.500'], { kapasite: '1.000' }));
    expect(plan.customers[0]!.buildings[0]!.elevators[0]!.data.capacityKg).toBe(1000);
  });
});
