import { describe, expect, it } from 'vitest';
import { fx, fxAllocate, fxText } from './decimal.js';
import {
  calculateQuoteTotals,
  createContractSchema,
  createQuoteSchema,
  defaultContractEnd,
  increaseByPercent,
  istanbulDate,
  monthlyPriceOf,
  quoteLineSchema,
  quoteDisplayNumber,
} from './quote.js';
import { createCustomerSchema } from './registry.js';

describe('ondalık aritmetik', () => {
  it('kayan nokta hatası yok, yarım yukarı yuvarlar', () => {
    expect(fxText(fx('0.1'))).toBe('0.10');
    // 0.1 + 0.2 kayan noktada 0.30000000000000004 olurdu
    const t = calculateQuoteTotals({ lines: [{ quantity: '1', unitPrice: '0.1', vatRate: 0 }, { quantity: '1', unitPrice: '0.2', vatRate: 0 }], withholdingTenths: 0, addVat: true });
    expect(t.net).toBe('0.30');
    expect(fxText(fx('2.345'))).toBe('2.35');
    expect(fxText(fx('-2.345'))).toBe('-2.35');
    expect(fxText(fx(1.005))).toBe('1.01');
  });

  it('paylaştırma toplamı birebir tutar', () => {
    const parts = fxAllocate(fx('10.00'), [fx('1'), fx('1'), fx('1')]);
    expect(parts.map((p) => fxText(p))).toEqual(['3.34', '3.33', '3.33']);
  });
});

describe('teklif toplamları', () => {
  it('kalem bazında yuvarlama, indirimler, KDV dökümü', () => {
    const t = calculateQuoteTotals({
      lines: [
        { quantity: '3', unitPrice: '33.333', vatRate: 20 }, // 99.999 → 100.00
        { quantity: '2.5', unitPrice: '100', discountType: 'PERCENT', discountValue: '10', vatRate: '20' }, // 250 − 25 = 225
        { quantity: '1', unitPrice: '500', discountType: 'AMOUNT', discountValue: '50', vatRate: '10' }, // 450
      ],
      withholdingTenths: 0,
      addVat: true,
    });
    expect(t.lines.map((l) => l.net)).toEqual(['100.00', '225.00', '450.00']);
    expect(t.gross).toBe('850.00');
    expect(t.lineDiscount).toBe('75.00');
    expect(t.net).toBe('775.00');
    expect(t.vatBreakdown).toEqual([
      { rate: '20', base: '325.00', vat: '65.00' },
      { rate: '10', base: '450.00', vat: '45.00' },
    ]);
    expect(t.vat).toBe('110.00');
    expect(t.grandTotal).toBe('885.00');
    expect(t.cost).toBeNull();
  });

  it('genel indirim kalemlere paylaştırılır, KDV indirimli tutardan', () => {
    const t = calculateQuoteTotals({
      lines: [
        { quantity: '1', unitPrice: '100', vatRate: 20 },
        { quantity: '1', unitPrice: '200', vatRate: 20 },
      ],
      discountType: 'AMOUNT',
      discountValue: '30',
      withholdingTenths: 0,
      addVat: true,
    });
    expect(t.subtotal).toBe('300.00');
    expect(t.generalDiscount).toBe('30.00');
    expect(t.lines.map((l) => l.generalDiscount)).toEqual(['10.00', '20.00']);
    // Gösterilen satır tutarı genel indirimden öncedir; satırların toplamı ara toplamdır.
    expect(t.lines.map((l) => l.amount)).toEqual(['100.00', '200.00']);
    expect(t.net).toBe('270.00');
    expect(t.vat).toBe('54.00');
    expect(t.grandTotal).toBe('324.00');
  });

  it('tevkifat: 7/10 ve 9/10', () => {
    const base = { lines: [{ quantity: '1', unitPrice: '1000', vatRate: 20 }], addVat: true };
    const t7 = calculateQuoteTotals({ ...base, withholdingTenths: 7 });
    expect(t7.vat).toBe('200.00');
    expect(t7.withholding).toBe('140.00');
    expect(t7.totalWithVat).toBe('1200.00');
    expect(t7.grandTotal).toBe('1060.00');
    const t9 = calculateQuoteTotals({ lines: [{ quantity: '1', unitPrice: '333.33', vatRate: 20 }], addVat: true, withholdingTenths: 9 });
    expect(t9.vat).toBe('66.67');
    expect(t9.withholding).toBe('60.00'); // 60.003 → 60.00
    expect(t9.grandTotal).toBe('340.00');
  });

  it('carinin KDV ayarı kapalıysa KDV ve tevkifat sıfır', () => {
    const t = calculateQuoteTotals({ lines: [{ quantity: '2', unitPrice: '50', vatRate: 20 }], addVat: false, withholdingTenths: 5 });
    expect(t.vat).toBe('0.00');
    expect(t.withholding).toBe('0.00');
    expect(t.grandTotal).toBe('100.00');
  });

  it('iç maliyet ve kâr', () => {
    const t = calculateQuoteTotals({
      lines: [
        { quantity: '2', unitPrice: '150', vatRate: 20, unitCost: '100' },
        { quantity: '1', unitPrice: '400', vatRate: 20, laborCost: '250' },
        { quantity: '1', unitPrice: '50', vatRate: 20 },
      ],
      withholdingTenths: 0,
      addVat: true,
    });
    expect(t.lines.map((l) => l.cost)).toEqual(['200.00', '250.00', null]);
    expect(t.cost).toBe('450.00');
    expect(t.profit).toBe('300.00');
    expect(t.profitRate).toBe('40.00');
  });

  it('işçilik maliyeti birim başınadır: 24 saat × 450 ₺ maliyet = 10.800 ₺ (kullanıcı denemesi, yetkili-derya F2)', () => {
    const t = calculateQuoteTotals({
      lines: [
        { quantity: '24', unitPrice: '900', vatRate: 20, laborCost: '450' },
        { quantity: '3', unitPrice: '1000', vatRate: 20, unitCost: '400', laborCost: '100' },
      ],
      withholdingTenths: 0,
      addVat: true,
    });
    expect(t.lines.map((l) => l.cost)).toEqual(['10800.00', '1500.00']);
    expect(t.lines.map((l) => l.profit)).toEqual(['10800.00', '1500.00']);
    expect(t.cost).toBe('12300.00');
    expect(t.profit).toBe('12300.00');
    expect(t.profitRate).toBe('50.00');
  });

  it('yardımcılar', () => {
    expect(increaseByPercent('1000.00', '12.5')).toBe('1125.00');
    expect(increaseByPercent('333.33', 10)).toBe('366.66');
    expect(monthlyPriceOf('3000.00', '12')).toBe('250.00');
    expect(defaultContractEnd('2026-01-01')).toBe('2026-12-31');
    expect(defaultContractEnd('2028-02-29')).toBe('2029-02-28');
    expect(istanbulDate(new Date('2026-12-30T22:30:00Z'))).toBe('2026-12-31');
    expect(quoteDisplayNumber('TKL-2026-0012', 1)).toBe('TKL-2026-0012 / Rev.1');
    expect(quoteDisplayNumber('TKL-2026-0012', 0)).toBe('TKL-2026-0012');
  });
});

describe('teklif/sözleşme şemaları', () => {
  it('para metni: virgül, nokta, sayı; kayan nokta yok', () => {
    const l = quoteLineSchema.parse({ name: 'İşçilik', unitPrice: '1.234,5', quantity: 2, vatRate: 20 });
    expect(l).toMatchObject({ unitPrice: '1234.50', quantity: '2.000', vatRate: '20.00' });
    expect(quoteLineSchema.safeParse({ name: 'x', unitPrice: 'abc' }).success).toBe(false);
    expect(quoteLineSchema.safeParse({ unitPrice: '10' }).success).toBe(false);
    expect(quoteLineSchema.safeParse({ name: 'x', discountType: 'PERCENT', discountValue: '120' }).success).toBe(false);
  });

  it('tevkifat yalnızca 0/2/5/7/9', () => {
    const base = { type: 'REPAIR', customerId: '01a24bec-774f-7419-837a-10b8daef5ef9' };
    // Verilmezse boş kalır; sunucu carinin varsayılan tevkifatını uygular.
    expect(createQuoteSchema.parse(base).withholdingTenths).toBeUndefined();
    expect(createQuoteSchema.parse({ ...base, withholdingTenths: 5 }).withholdingTenths).toBe(5);
    expect(createQuoteSchema.safeParse({ ...base, withholdingTenths: 3 }).success).toBe(false);
  });

  it('para alanı kuruştan fazla haneyi yuvarlamaz, reddeder; miktar ve oran eskisi gibi', () => {
    const err = (v: unknown) => {
      const r = quoteLineSchema.safeParse({ name: 'x', unitPrice: v });
      return r.success ? null : r.error.issues[0]!.message;
    };
    expect(err('10.555')).toBe('errors.money_scale');
    expect(err('1.000,005')).toBe('errors.money_scale');
    expect(err(10.555)).toBe('errors.money_scale');
    expect(err('10.5')).toBeNull();
    expect(err('10.500')).toBeNull(); // sondaki sıfır hane sayılmaz
    expect(err(0.1 + 0.2)).toBeNull(); // kayan nokta gürültüsü (0.30000000000000004) hata değil
    expect(quoteLineSchema.parse({ name: 'x', unitPrice: '10.50' }).unitPrice).toBe('10.50');
    expect(quoteLineSchema.parse({ name: 'x', unitPrice: 0.1 + 0.2 }).unitPrice).toBe('0.30');
    // Miktar 3 hane alır (fazlası yine yuvarlanır), KDV oranı 2 hane
    expect(quoteLineSchema.parse({ name: 'x', quantity: '1.2345' }).quantity).toBe('1.235');
    expect(quoteLineSchema.parse({ name: 'x', quantity: '2.125' }).quantity).toBe('2.125');
    expect(quoteLineSchema.parse({ name: 'x', vatRate: '18.5' }).vatRate).toBe('18.50');
  });

  it('sözleşme: bitiş başlangıçtan önce olamaz, aynı asansör iki kez olmaz', () => {
    const id = '01a24bec-774f-7419-837a-10b8daef5ef9';
    expect(createContractSchema.safeParse({ customerId: id, startDate: '2026-02-01', endDate: '2026-01-01' }).success).toBe(false);
    expect(
      createContractSchema.safeParse({ customerId: id, startDate: '2026-01-01', elevators: [{ elevatorId: id, monthlyPrice: '1' }, { elevatorId: id, monthlyPrice: '2' }] }).success,
    ).toBe(false);
  });

  it('aday cari ad + telefonla açılır', () => {
    expect(createCustomerSchema.safeParse({ name: 'Aday', status: 'PROSPECT' }).success).toBe(false);
    expect(createCustomerSchema.parse({ name: 'Aday', status: 'PROSPECT', phone: '0532 111 22 33' }).status).toBe('PROSPECT');
    expect(createCustomerSchema.parse({ name: 'Müşteri' }).status).toBe('ACTIVE');
  });
});
