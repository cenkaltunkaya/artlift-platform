import { describe, expect, it } from 'vitest';
import { balanceSide, buildPayment, emptyCollectDraft, fillBalanceText, moneyText, searchCustomers } from './payment';

const C = '00000000-0000-7000-8000-000000000001';
const d = (p: Partial<ReturnType<typeof emptyCollectDraft>> = {}) => ({ ...emptyCollectDraft('00000000-0000-7000-8000-0000000000aa'), payerName: 'Kemal Öztürk', ...p });

describe('Tahsilat formu (web ile aynı kural, tutar metin)', () => {
  it('Türkçe yazılan tutar "1250.50" metni olarak gider', () => {
    const r = buildPayment(d({ amount: '1.250,50' }), C, { maintenanceId: 'm1' });
    expect(r).toEqual({ ok: true, body: { clientId: d().clientId, customerId: C, amount: '1250.50', method: 'CASH', payerName: 'Kemal Öztürk', maintenanceId: 'm1' } });
    if (r.ok) expect(typeof r.body.amount).toBe('string');
  });
  it('boş, sıfır, eksi ve fazla kuruş reddedilir', () => {
    expect(buildPayment(d({ amount: '' }), C)).toMatchObject({ ok: false, errors: { amount: 'errors.amount_positive' } });
    expect(buildPayment(d({ amount: '0,00' }), C)).toMatchObject({ ok: false, errors: { amount: 'errors.amount_positive' } });
    expect(buildPayment(d({ amount: '-5' }), C)).toMatchObject({ ok: false, errors: { amount: 'errors.invalid_number' } });
    expect(buildPayment(d({ amount: '10,555' }), C)).toMatchObject({ ok: false, errors: { amount: 'errors.money_scale' } });
    expect(buildPayment(d({ amount: 'abc' }), C)).toMatchObject({ ok: false, errors: { amount: 'errors.invalid_number' } });
  });
  it('ödeyen adı zorunlu; çekte numara ve vade zorunlu', () => {
    expect(buildPayment(d({ amount: '100', payerName: ' K ' }), C)).toMatchObject({ ok: false, errors: { payerName: 'errors.required' } });
    expect(buildPayment(d({ amount: '100', method: 'CHEQUE' }), C)).toMatchObject({ ok: false, errors: { chequeNo: 'errors.required', dueOn: 'errors.required' } });
    expect(buildPayment(d({ amount: '100', method: 'CHEQUE', chequeNo: '123', dueOn: '31.12.2026' }), C)).toMatchObject({ ok: false, errors: { dueOn: 'errors.invalid' } });
    const ok = buildPayment(d({ amount: '100', method: 'CHEQUE', chequeNo: ' 123 ', dueOn: '2027-01-31', bank: 'X' }), C);
    expect(ok).toMatchObject({ ok: true, body: { cheque: { chequeNo: '123', dueOn: '2027-01-31', bank: 'X' } } });
  });
  it('bakiye yönü, gösterimi ve "Bakiyenin tamamı"', () => {
    expect(balanceSide('1250.50')).toBe('debit');
    expect(balanceSide('-10.00')).toBe('credit');
    expect(balanceSide('0.00')).toBe('zero');
    expect(balanceSide(null)).toBe('zero');
    expect(moneyText('-1250.5', 'tr')).toBe('1.250,50 ₺');
    expect(moneyText('1250.5', 'en')).toBe('1250.50 ₺');
    expect(fillBalanceText('12500.00', 'tr')).toBe('12.500,00');
    expect(fillBalanceText('-5.00', 'tr')).toBeNull();
    // Doldurulan metin yeniden okunduğunda aynı tutar çıkar.
    expect(buildPayment(d({ amount: fillBalanceText('12500.00', 'tr')! }), C)).toMatchObject({ ok: true, body: { amount: '12500.00' } });
  });
  it('çekimsiz cari arama tüm kelimeleri arar', () => {
    const list = [{ id: '1', name: 'Yeşilvadi Sitesi', balance: '1.00' }, { id: '2', name: 'Plaza İş Merkezi', balance: null }];
    expect(searchCustomers(list, 'yeşil site').map((c) => c.id)).toEqual(['1']);
    expect(searchCustomers(list, '').length).toBe(2);
  });
});
