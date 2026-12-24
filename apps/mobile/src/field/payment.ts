import { balanceSide as sharedBalanceSide, formatDecimalInput, moneyInputError, parseDecimalInput } from '@artlift/shared';

/**
 * Sahada tahsilat formu (web `field/payments/new` ile aynı kurallar). Tutar METİN olarak gider ("1250.50"); kayan noktalı
 * sayıya hiç çevrilmez. Asıl denetim sunucudadır (`paymentCreateSchema`); burada yalnız formu erken uyarmak için.
 */
export type PaymentMethod = 'CASH' | 'CHEQUE';
export type CollectDraft = { amount: string; method: PaymentMethod; payerName: string; chequeNo: string; dueOn: string; bank: string; clientId: string };
export type FieldCustomer = { id: string; name: string; balance: string | null };

export const emptyCollectDraft = (clientId: string): CollectDraft => ({ amount: '', method: 'CASH', payerName: '', chequeNo: '', dueOn: '', bank: '', clientId });

export type PaymentBody = {
  clientId: string;
  customerId: string;
  amount: string;
  method: PaymentMethod;
  payerName: string;
  cheque?: { chequeNo: string; dueOn: string; bank: string };
  maintenanceId?: string;
  faultId?: string;
};

/** Sıfırdan büyük mü (metin üzerinden: "0", "0.00", "-5" değil). */
const positive = (normalized: string) => !normalized.startsWith('-') && /[1-9]/.test(normalized);

/** Formu denetler; hata yoksa sunucuya gidecek gövdeyi döner. Hata değerleri `errors.*` çeviri anahtarıdır. */
export function buildPayment(
  d: CollectDraft,
  customerId: string,
  ctx: { maintenanceId?: string; faultId?: string } = {},
): { ok: true; body: PaymentBody } | { ok: false; errors: Record<string, string> } {
  const e: Record<string, string> = {};
  const amount = parseDecimalInput(d.amount);
  const amountError = moneyInputError(d.amount);
  if (amountError) e.amount = amountError;
  else if (!amount || !positive(amount)) e.amount = 'errors.amount_positive';
  if (d.payerName.trim().length < 2) e.payerName = 'errors.required';
  if (d.method === 'CHEQUE' && !d.chequeNo.trim()) e.chequeNo = 'errors.required';
  if (d.method === 'CHEQUE' && !/^\d{4}-\d{2}-\d{2}$/.test(d.dueOn.trim())) e.dueOn = d.dueOn.trim() ? 'errors.invalid' : 'errors.required';
  if (Object.keys(e).length) return { ok: false, errors: e };
  return {
    ok: true,
    body: {
      clientId: d.clientId,
      customerId,
      amount: amount!,
      method: d.method,
      payerName: d.payerName.trim(),
      ...(d.method === 'CHEQUE' ? { cheque: { chequeNo: d.chequeNo.trim(), dueOn: d.dueOn.trim(), bank: d.bank.trim() } } : {}),
      ...(ctx.maintenanceId ? { maintenanceId: ctx.maintenanceId } : {}),
      ...(ctx.faultId ? { faultId: ctx.faultId } : {}),
    },
  };
}

/** Bakiyenin yönü: + müşteri borçlu, − alacaklı (web `balanceSide`; metin üzerinden). */
export function balanceSide(v: string | null | undefined): 'debit' | 'credit' | 'zero' {
  return sharedBalanceSide(v); // kural ortak pakette (mimari-24)
}

/** "1250.5" → "1.250,50 ₺" (tr) / "1250.50 ₺" (en); işaret atılır (yönü ayrıca yazılır). */
export function moneyText(v: string | null | undefined, locale: string): string {
  if (!v) return '—';
  const abs = v.startsWith('-') ? v.slice(1) : v;
  return `${formatDecimalInput(abs, locale, 2)} ₺`;
}

/** "Bakiyenin tamamı": yalnız borç varsa; forma yazılacak metin ("1.250,50"). */
export function fillBalanceText(balance: string | null | undefined, locale: string): string | null {
  return balanceSide(balance) === 'debit' ? formatDecimalInput(balance!, locale, 2) : null;
}

/** Çekimsiz cari arama (paketteki cariler; web'deki önbellek araması ile aynı: tüm kelimeler geçmeli). */
export function searchCustomers(list: FieldCustomer[], q: string): FieldCustomer[] {
  const words = q.toLocaleLowerCase('tr').split(/\s+/).filter(Boolean);
  return list.filter((c) => words.every((w) => c.name.toLocaleLowerCase('tr').includes(w)));
}
