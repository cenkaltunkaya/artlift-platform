import { describe, expect, it } from 'vitest';
import {
  accountFitsMethod,
  agingBucket,
  calculateCharge,
  firstWorkdayOfMonth,
  manualEntrySchema,
  monthRange,
  openingMappingSchema,
  parseAmountCell,
  paymentCreateSchema,
  previousPeriod,
  proportionalTaxes,
  singleOpeningSchema,
} from './account.js';
import { vatFromGross } from './quote.js';
import { DEFAULT_WORK_HOURS } from './workhours.js';

describe('cari hesap hesapları', () => {
  it('K4: KDV dahil fiyattan KDV içinden ayrılır; tevkifat KDV üzerinden', () => {
    expect(vatFromGross('1200', 20)).toEqual({ net: '1000.00', vat: '200.00' });
    expect(vatFromGross('100', 20)).toEqual({ net: '83.33', vat: '16.67' });
    expect(calculateCharge({ amount: '1200', vatRate: 20, addVat: false, withholdingTenths: 7 })).toEqual({
      net: '1000.00',
      vat: '200.00',
      withholding: '140.00',
      total: '1060.00',
      vatRate: '20',
      withholdingTenths: 7,
    });
    // KDV ekle açıkken fiyat KDV hariçtir.
    expect(calculateCharge({ amount: '1500', vatRate: 20, addVat: true, withholdingTenths: 0 })).toMatchObject({ net: '1500.00', vat: '300.00', withholding: '0.00', total: '1800.00' });
    // Kayan nokta hatası yok.
    expect(calculateCharge({ amount: '0.1', vatRate: 20, addVat: true, withholdingTenths: 0 }).total).toBe('0.12');
  });

  it('kısmi tutarda vergiler oranla bölünür', () => {
    expect(proportionalTaxes('200000', { net: '500000', vat: '100000', withholding: '0' })).toEqual({ net: '200000.00', vat: '40000.00', withholding: '0.00', total: '240000.00' });
    expect(proportionalTaxes('100', { net: '300', vat: '60', withholding: '42' })).toEqual({ net: '100.00', vat: '20.00', withholding: '14.00', total: '106.00' });
  });

  it('Excel tutar hücreleri (BAYT biçimleri) kayan nokta olmadan okunur', () => {
    expect(parseAmountCell('1.234,56')).toBe('1234.56');
    expect(parseAmountCell('1234.56')).toBe('1234.56');
    expect(parseAmountCell('-1.234,56')).toBe('-1234.56');
    expect(parseAmountCell('(1.234,56)')).toBe('-1234.56');
    expect(parseAmountCell('1.234,56 B')).toBe('1234.56');
    expect(parseAmountCell('1.234,56 A')).toBe('-1234.56');
    expect(parseAmountCell('-')).toBe('0.00');
    expect(parseAmountCell('₺ 2.500,00')).toBe('2500.00');
    expect(parseAmountCell(1500.5)).toBe('1500.50');
    expect(parseAmountCell('')).toBeNull();
    expect(parseAmountCell(null)).toBeNull();
    expect(parseAmountCell('abc')).toBe('invalid');
  });

  it('yaşlandırma dilimleri ve dönem yardımcıları', () => {
    expect([0, 30, 31, 60, 61, 90, 91].map(agingBucket)).toEqual(['d0_30', 'd0_30', 'd31_60', 'd31_60', 'd61_90', 'd61_90', 'd90_plus']);
    expect(monthRange('2027-02')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(previousPeriod('2027-01')).toBe('2026-12');
    // 1 Ocak 2027 Cuma (yılbaşı tatili) → 4 Ocak Pazartesi; 1 Mayıs 2027 Cumartesi → 3 Mayıs.
    expect(firstWorkdayOfMonth('2027-01', DEFAULT_WORK_HOURS)).toBe('2027-01-04');
    expect(firstWorkdayOfMonth('2027-02', DEFAULT_WORK_HOURS)).toBe('2027-02-01');
  });

  it('şemalar: sahada online tür yok, çek no zorunlu, açılış sıfır olamaz, eşleme anahtar ister', () => {
    const base = { customerId: '0190b5d2-0000-7000-8000-000000000001', amount: '100', payerName: 'Ayşe' };
    expect(paymentCreateSchema.safeParse({ ...base, method: 'ONLINE' }).success).toBe(false);
    expect(paymentCreateSchema.safeParse({ ...base, method: 'CHEQUE' }).success).toBe(false);
    expect(paymentCreateSchema.safeParse({ ...base, method: 'CHEQUE', cheque: { chequeNo: '123', dueOn: '2027-03-01' } }).success).toBe(true);
    expect(paymentCreateSchema.safeParse({ ...base, amount: '0', method: 'CASH' }).success).toBe(false);
    expect(singleOpeningSchema.safeParse({ date: '2027-02-01', balance: '0' }).success).toBe(false);
    expect(singleOpeningSchema.safeParse({ date: '2027-02-01', balance: '-150.50' }).success).toBe(true);
    expect(openingMappingSchema.safeParse({ balance: 'bakiye' }).success).toBe(false);
    expect(openingMappingSchema.safeParse({ code: 'cari kodu' }).success).toBe(false);
    expect(openingMappingSchema.safeParse({ code: 'cari kodu', debit: 'borc', credit: 'alacak' }).success).toBe(true);
  });

  it('tutar kuruştan fazla hane alamaz (tahsilat, elle borç, açılış): yuvarlanmaz, reddedilir', () => {
    const base = { customerId: '0190b5d2-0000-7000-8000-000000000001', payerName: 'Ayşe', method: 'CASH' };
    const pay = paymentCreateSchema.safeParse({ ...base, amount: '10.555' });
    expect(pay.success).toBe(false);
    expect(pay.error!.issues[0]).toMatchObject({ path: ['amount'], message: 'errors.money_scale' });
    expect(paymentCreateSchema.parse({ ...base, amount: '10.55' }).amount).toBe('10.55');
    const manual = { customerId: base.customerId, direction: 'DEBIT', description: 'Denetim', reason: 'Yıllık denetim' };
    expect(manualEntrySchema.safeParse({ ...manual, amount: '1.000,005' }).error!.issues[0]!.message).toBe('errors.money_scale');
    expect(manualEntrySchema.parse({ ...manual, amount: '1000.00' }).amount).toBe('1000.00');
    // Tevkifat verilmezse boş kalır (sunucu carinin varsayılanını uygular).
    expect(manualEntrySchema.parse({ ...manual, amount: '1000' }).withholdingTenths).toBeUndefined();
    expect(singleOpeningSchema.safeParse({ date: '2027-02-01', balance: '-150.505' }).error!.issues[0]!.message).toBe('errors.money_scale');
    // KDV oranı para değil: 2 haneye yuvarlanmaya devam eder.
    expect(manualEntrySchema.parse({ ...manual, amount: '10', vatRate: '18.505' }).vatRate).toBe('18.51');
  });

  it('ödeme türü giriş hesabını belirler: nakit kasaya, havale/kart bankaya, çek kasa veya bankaya', () => {
    expect(accountFitsMethod('CASH', 'CASH')).toBe(true);
    expect(accountFitsMethod('CASH', 'STAFF')).toBe(true);
    expect(accountFitsMethod('CASH', 'BANK')).toBe(false);
    expect(accountFitsMethod('TRANSFER', 'CASH')).toBe(false);
    expect(accountFitsMethod('TRANSFER', 'STAFF')).toBe(false);
    expect(accountFitsMethod('TRANSFER', 'BANK')).toBe(true);
    expect(accountFitsMethod('CARD', 'CASH')).toBe(false);
    expect(accountFitsMethod('CARD', 'BANK')).toBe(true);
    expect(accountFitsMethod('CHEQUE', 'CASH')).toBe(true);
    expect(accountFitsMethod('CHEQUE', 'STAFF')).toBe(true);
    expect(accountFitsMethod('CHEQUE', 'BANK')).toBe(true);
    expect(accountFitsMethod('CHEQUE', 'ONLINE')).toBe(false);
  });

  it('elle borç ön izlemesi: net + KDV − tevkifat = toplam', () => {
    expect(calculateCharge({ amount: '1000', vatRate: '20', addVat: true, withholdingTenths: 5 })).toMatchObject({ net: '1000.00', vat: '200.00', withholding: '100.00', total: '1100.00' });
  });
});
