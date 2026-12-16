import { describe, expect, it } from 'vitest';
import {
  agingBucket,
  calculateCharge,
  firstWorkdayOfMonth,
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
});
