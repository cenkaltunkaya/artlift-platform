import { describe, expect, it } from 'vitest';
import { cashState, sortCash, waitingPayments, type CashPayment } from './cash';

const p = (over: Partial<CashPayment>): CashPayment => ({ id: 'x', number: 'TH-1', customer: { id: 'c', name: 'Cari' }, paidOn: '2026-12-20', amount: '100.00', method: 'CASH', status: 'ACTIVE', handedOver: false, ...over });

describe('mobil-21 — Kasam', () => {
  it('durum: iptal > ofise teslim > üzerimde', () => {
    expect(cashState(p({}))).toBe('ON_ME');
    expect(cashState(p({ handedOver: true }))).toBe('HANDED_OVER');
    expect(cashState(p({ status: 'REVERSED', handedOver: false }))).toBe('REVERSED');
  });
  it('üstümde duranlar üstte, sonra yeniden eskiye', () => {
    const rows = sortCash([
      p({ id: 'a', paidOn: '2026-12-24', handedOver: true }),
      p({ id: 'b', paidOn: '2026-12-20' }),
      p({ id: 'c', paidOn: '2026-12-23' }),
      p({ id: 'd', paidOn: '2026-12-25', status: 'REVERSED' }),
    ]);
    expect(rows.map((r) => r.id)).toEqual(['c', 'b', 'd', 'a']);
  });
  it('telefonda bekleyen tahsilatlar ayrıca sayılır', () => {
    expect(waitingPayments([{ action: 'PAYMENT_FIELD', status: 'PENDING' }, { action: 'PAYMENT_FIELD', status: 'SENT' }, { action: 'FAULT_CLOSE', status: 'PENDING' }])).toBe(1);
  });
});
