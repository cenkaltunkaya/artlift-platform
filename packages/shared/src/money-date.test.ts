import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calendarDateText, expenseCreateSchema, isCalendarDate, manualEntrySchema, moneyDateText, paymentCreateSchema } from './index.js';

/** Denetim 24.12.2026, backend-para-12: takvimde olmayan gün ve akıl dışı yıl para hareketine yazılmaz. */
describe('para hareketi tarihi', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T10:00:00+03:00') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('takvimde olmayan gün reddedilir (sessizce başka güne kaymaz)', () => {
    expect(isCalendarDate('2026-02-28')).toBe(true);
    expect(isCalendarDate('2028-02-29')).toBe(true);
    for (const bad of ['2026-02-30', '2026-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-1-1', 'bugün']) {
      expect(isCalendarDate(bad), bad).toBe(false);
      expect(calendarDateText.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('bugünden 31 günden ileri ve 5 yıldan eski tarih reddedilir; sınırlar dahil', () => {
    const ok = (v: string) => moneyDateText.safeParse(v).success;
    expect(ok('2026-12-24')).toBe(true);
    expect(ok('2027-01-24')).toBe(true);
    expect(ok('2027-01-25')).toBe(false);
    expect(ok('2062-12-24')).toBe(false);
    expect(ok('2206-12-24')).toBe(false);
    expect(ok('2021-12-24')).toBe(true);
    expect(ok('2021-12-23')).toBe(false);
    const r = moneyDateText.safeParse('2062-12-24');
    expect(r.success ? '' : r.error.issues[0]!.message).toBe('errors.date_too_future');
    const o = moneyDateText.safeParse('2001-01-01');
    expect(o.success ? '' : o.error.issues[0]!.message).toBe('errors.date_too_old');
  });

  it('borç, tahsilat ve harcama şemaları aynı kuralı uygular; çek vadesi ileri tarih olabilir', () => {
    const id = '01a24bec-774f-7419-837a-10b8daef5ef9';
    const entry = (entryDate: string) => manualEntrySchema.safeParse({ customerId: id, direction: 'DEBIT', amount: '100', description: 'Nakliye', reason: 'Nakliye bedeli', entryDate }).success;
    expect(entry('2026-12-01')).toBe(true);
    expect(entry('2026-02-30')).toBe(false);
    expect(entry('2206-12-24')).toBe(false);
    const pay = (paidOn: string, extra: object = {}) => paymentCreateSchema.safeParse({ customerId: id, amount: '100', method: 'CASH', payerName: 'Ali Veli', paidOn, ...extra }).success;
    expect(pay('2026-12-20')).toBe(true);
    expect(pay('2062-12-24')).toBe(false);
    expect(pay('2026-12-20', { method: 'CHEQUE', cheque: { chequeNo: '123', dueOn: '2027-06-30' } })).toBe(true);
    expect(pay('2026-12-20', { method: 'CHEQUE', cheque: { chequeNo: '123', dueOn: '2027-02-30' } })).toBe(false);
    const exp = (spentOn: string) => expenseCreateSchema.safeParse({ spentOn, category: 'FUEL', amount: '100', paymentSource: 'OWN', noReceiptReason: 'Fiş kayboldu', clientId: id }).success;
    expect(exp('2026-12-23')).toBe(true);
    expect(exp('2026-02-30')).toBe(false);
    expect(exp('2062-01-01')).toBe(false);
  });
});
