/**
 * mobil-21 — "Kasam": ustanın üstündeki para ve aldığı tahsilatlar (`GET /payments/mine`; web saha ekranıyla aynı uç
 * ve yetki `payment.collect`). Hesap sunucudadır; burada yalnız gösterim kararları var (saf; testli).
 */
export type CashPayment = {
  id: string;
  number: string;
  customer: { id: string; name: string };
  paidOn: string;
  amount: string;
  method: string;
  status: 'ACTIVE' | 'REVERSED';
  handedOver: boolean;
};

export type MyCash = { account: { id: string; name: string; balance: string }; undelivered: { count: number; total: string }; payments: CashPayment[] };

export type CashState = 'REVERSED' | 'HANDED_OVER' | 'ON_ME';

/** İptal edilen tahsilat her şeyin önündedir; sonra ofise teslim durumu. */
export function cashState(p: Pick<CashPayment, 'status' | 'handedOver'>): CashState {
  if (p.status === 'REVERSED') return 'REVERSED';
  return p.handedOver ? 'HANDED_OVER' : 'ON_ME';
}

/** Üstümde duranlar önce (gün sonunda teslim edilecekler), sonra yeniden eskiye. */
export function sortCash(rows: CashPayment[]): CashPayment[] {
  const rank = (p: CashPayment) => (cashState(p) === 'ON_ME' ? 0 : 1);
  return [...rows].sort((a, b) => rank(a) - rank(b) || b.paidOn.localeCompare(a.paidOn) || b.number.localeCompare(a.number));
}

/** Telefonda bekleyen (henüz sunucuya ulaşmamış) tahsilatlar kasada görünmez; sayısı ayrıca yazılır. */
export function waitingPayments(outbox: { action: string; status?: string }[]): number {
  return outbox.filter((o) => o.action === 'PAYMENT_FIELD' && o.status !== 'SENT').length;
}
