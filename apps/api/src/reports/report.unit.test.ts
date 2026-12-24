import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  comparisonRanges,
  durationStats,
  faultTimings,
  istanbulRangeBounds,
  median,
  monthsBetween,
  percentChange,
  REPORT_CATALOG,
  REPORT_EXPORT_KEYS,
  reportRange,
  visibleReportCatalog,
} from '@artlift/shared';
import { buildWorkbook, excelDateTime, excelDay, looksLikeFormula } from '../common/xlsx.js';
import { EXPORT_DEFS } from './export-defs.js';

/** Aşama 13 birim testleri: dönem hesabı, süre istatistiği, Excel yazıcısı, dışa aktarma tanımları. Sabit tarihler. */

describe('dönem ve karşılaştırma', () => {
  it('bu ay = ayın tamamı; geçen ay; çeyrek; son 12 ay', () => {
    expect(reportRange('this_month', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(reportRange('last_month', '2026-01-10')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(reportRange('this_quarter', '2026-05-10')).toEqual({ from: '2026-04-01', to: '2026-06-30' });
    expect(reportRange('last_12_months', '2026-12-17')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(monthsBetween({ from: '2025-11-01', to: '2026-02-28' })).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ]);
  });

  it('karşılaştırma: tam ayda önceki ay, değilse aynı uzunlukta önceki günler; geçen yıl ay sonu eşlenir', () => {
    expect(comparisonRanges({ from: '2026-03-01', to: '2026-03-31' })).toEqual({
      previous: { from: '2026-02-01', to: '2026-02-28' },
      previousYear: { from: '2025-03-01', to: '2025-03-31' },
    });
    expect(comparisonRanges({ from: '2028-02-01', to: '2028-02-29' }).previousYear).toEqual({
      from: '2027-02-01',
      to: '2027-02-28',
    });
    expect(comparisonRanges({ from: '2026-12-07', to: '2026-12-13' }).previous).toEqual({
      from: '2026-11-30',
      to: '2026-12-06',
    });
  });

  it('K4: Türkiye günü sınırı — 31 Ocak 23:30 ocak içinde, 1 Şubat 00:00 değil', () => {
    const { start, end } = istanbulRangeBounds({ from: '2026-01-01', to: '2026-01-31' });
    expect(start.toISOString()).toBe('2025-12-31T21:00:00.000Z');
    expect(end.toISOString()).toBe('2026-01-31T21:00:00.000Z');
    const t = new Date('2026-01-31T20:30:00Z').getTime();
    expect(t >= start.getTime() && t < end.getTime()).toBe(true);
    expect(new Date('2026-01-31T21:00:00Z').getTime() < end.getTime()).toBe(false);
  });

  it('K3: yüzde değişim; önceki yoksa/0 ise null ("—")', () => {
    expect(percentChange('12000.00', '10000.00')).toBe(20);
    expect(percentChange(5, 0)).toBeNull();
    expect(percentChange(5, null)).toBeNull();
    expect(percentChange(1, 3)).toBe(-66.7);
  });
});

describe('arıza süreleri', () => {
  it('K5: 20/25/30/180 → ortalama 64, orta değer 27,5; boşlar sayılmaz', () => {
    expect(durationStats([20, 25, 30, 180, null])).toEqual({ avg: 64, median: 27.5, count: 4 });
    expect(median([])).toBeNull();
  });

  it('üstlenme yalnız havuzdan mesai içi; varış atamadan; çözüm bildirimden', () => {
    const base = new Date('2026-01-10T09:00:00Z');
    const plus = (m: number) => new Date(base.getTime() + m * 60_000);
    expect(
      faultTimings({
        createdAt: base,
        assignedAt: plus(5),
        arrivedAt: plus(35),
        resolvedAt: plus(95),
        assignMethod: 'CLAIM',
        outOfHours: false,
      }),
    ).toEqual({
      claim: 5,
      arrival: 30,
      onSite: 60,
      resolution: 95,
    });
    expect(
      faultTimings({
        createdAt: base,
        assignedAt: plus(5),
        arrivedAt: null,
        resolvedAt: null,
        assignMethod: 'CLAIM',
        outOfHours: true,
      }).claim,
    ).toBeNull();
    expect(
      faultTimings({
        createdAt: base,
        assignedAt: plus(5),
        arrivedAt: null,
        resolvedAt: null,
        assignMethod: 'ASSIGN',
        outOfHours: false,
      }).claim,
    ).toBeNull();
  });
});

describe('Excel yazıcısı', () => {
  const sheet = (buf: Buffer, n = 1) =>
    strFromU8(unzipSync(new Uint8Array(buf))[`xl/worksheets/sheet${n}.xml`]!);

  it('formül enjeksiyonu: = + - @ ile başlayan metin "metin" olarak işaretlenir; para ve tarih sayı hücresi', () => {
    expect(looksLikeFormula('=HYPERLINK("x")')).toBe(true);
    expect(looksLikeFormula('@SUM(A1)')).toBe(true);
    expect(looksLikeFormula('Gül Apt.')).toBe(false);
    const buf = buildWorkbook([
      {
        name: 'Veri',
        rows: [
          ['Ad', 'Tutar', 'Tarih', 'Zaman'],
          ['=1+1', { m: '1234.50' }, { d: '2026-01-31' }, { dt: new Date('2026-01-31T20:30:00Z') }],
        ],
      },
    ]);
    const xml = sheet(buf);
    expect(xml).toContain('<c r="A2" t="inlineStr" s="5"><is><t xml:space="preserve">=1+1</t></is></c>');
    expect(xml).not.toContain('<f>');
    expect(xml).toContain('<c r="B2" s="4"><v>1234.50</v></c>');
    expect(xml).toContain(`<c r="C2" s="2"><v>${excelDay('2026-01-31')}</v></c>`);
    expect(excelDay('2026-01-31')).toBe(46053);
    // 20:30Z = 23:30 Türkiye → aynı gün
    expect(excelDateTime(new Date('2026-01-31T20:30:00Z')).startsWith('46053.')).toBe(true);
  });

  it('kontrol karakterleri atılır, XML kaçışı yapılır; sayfa adı temizlenir', () => {
    const buf = buildWorkbook([{ name: 'A/B:C', rows: [['x'], ['<a&b>\u0001']] }]);
    expect(sheet(buf)).toContain('&lt;a&amp;b&gt;</t>');
    const wb = strFromU8(unzipSync(new Uint8Array(buf))['xl/workbook.xml']!);
    expect(wb).toContain('name="A B C"');
  });
});

describe('dışa aktarma tanımları ve menü', () => {
  it('her Excel anahtarının tanımı var; maliyet sütunları izin bağlı; iletişim sütunları işaretli', () => {
    for (const k of REPORT_EXPORT_KEYS) expect(EXPORT_DEFS[k], k).toBeDefined();
    const costCols = (k: (typeof REPORT_EXPORT_KEYS)[number]) =>
      EXPORT_DEFS[k].columns.filter((c) => c.cost).map((c) => c.key);
    expect(costCols('materials')).toEqual(['lastPurchaseCost', 'purchasePrice', 'stockValue']);
    expect(costCols('quotes')).toEqual(['costTotal', 'profit']);
    // Teklif takip Excel'i maliyetsizdir (ayrı DTO).
    expect(costCols('quote-tracking')).toEqual([]);
    expect(costCols('stock-movements')).toEqual(['unitCost']);
    expect(EXPORT_DEFS['account-balances'].columns.filter((c) => c.contact).map((c) => c.key)).toEqual([
      'phone',
      'email',
    ]);
    expect(EXPORT_DEFS.faults.columns.filter((c) => c.contact).map((c) => c.key)).toEqual(['reporterPhone']);
    expect(EXPORT_DEFS.profit.permissions).toEqual([
      'report.profit',
      'stock.view_cost',
      'workorder.view_cost',
      'quote.view_cost',
    ]);
  });

  it('menü: yetkisi olmayan başlık hiç çıkmaz', () => {
    const has = (set: string[]) => (p: string) => set.includes(p);
    const office = visibleReportCatalog(has(['report.read', 'fault.read']));
    expect(office.map((g) => g.key)).toEqual(['dashboard', 'fault']);
    // Yönetim paneli başlığında yalnız gün sonu özeti kalır (panelin kendisi report.dashboard ister).
    expect(office[0]!.items.map((i) => i.key)).toEqual(['daySummary']);
    expect(visibleReportCatalog(has([]))).toEqual([]);
    expect(visibleReportCatalog(() => true)).toHaveLength(REPORT_CATALOG.length);
  });
});
