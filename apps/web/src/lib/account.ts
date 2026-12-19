'use client';
import type { AccountEntryKind, ChequeStatus, InvoiceStatus, OpeningRowStatus, PaymentMethod } from '@artlift/shared';
import { useEffect, useState } from 'react';
import { api, ApiError } from './api';
import { fileNameFromDisposition } from './content-disposition';
import type { Page } from './types';

/**
 * Cari, tahsilat, kasa/banka, çek, Açılış Fişi, BAYT aktarımı ve portal ödeme ekranlarının ortak tipleri (Aşama 10).
 * Tutarlar sunucudan metin gelir ("1250.50"); hesap sunucuda yapılır, istemci yalnızca gösterir.
 */

export type Money = string;
export type StaffRef = { id: string; firstName: string; lastName: string };

export type BalanceRow = {
  customer: { id: string; name: string; code: string | null; deactivatedAt: string | null };
  balance: Money;
  aging: Record<'d0_30' | 'd31_60' | 'd61_90' | 'd90_plus', Money>;
  lastPaymentOn: string | null;
  lastReminderAt: string | null;
};

export type AccountSummary = {
  customer: { id: string; name: string; code: string | null; addVat: boolean; defaultWithholdingTenths: number; paymentTermDays: number; openingDate: string | null };
  balance: Money;
  openDebit: Money;
  unallocatedCredit: Money;
  opening: { id: string; number: string; date: string; direction: 'DEBIT' | 'CREDIT'; amount: Money } | null;
  lastPayment: { id: string; number: string; paidOn: string; amount: Money; method: PaymentMethod } | null;
  toInvoiceCount: number;
};

export type StatementRow = {
  id: string;
  number: string;
  date: string;
  dueDate: string;
  kind: AccountEntryKind;
  description: string;
  net: Money;
  vat: Money;
  withholding: Money;
  debit: Money | null;
  credit: Money | null;
  balance: Money;
  invoiceNo: string | null;
  reversed: boolean;
  isReversal: boolean;
};

export type Statement = {
  customer: { id: string; name: string; code?: string | null };
  from: string | null;
  to: string | null;
  openingBalance: Money;
  closingBalance: Money;
  totalDebit: Money;
  totalCredit: Money;
  rows: StatementRow[];
};

export type Entry = {
  id: string;
  number: string;
  customerId: string;
  entryDate: string;
  dueDate: string;
  kind: AccountEntryKind;
  direction: 'DEBIT' | 'CREDIT';
  netAmount: Money;
  vatAmount: Money;
  withholdingAmount: Money;
  totalAmount: Money;
  description: string;
  invoiceStatus: InvoiceStatus;
  invoiceNo: string | null;
  exportBatchId: string | null;
  reversedById: string | null;
  reversalOfId: string | null;
  reason: string | null;
  openAmount?: Money;
  customer?: { id: string; name: string; code: string | null };
};

export type Cheque = { id: string; bank: string; chequeNo: string; dueOn: string; drawer: string; status: ChequeStatus; version: number };

export type Payment = {
  id: string;
  number: string;
  customer: { id: string; name: string; code: string | null };
  paidOn: string;
  amount: Money;
  method: PaymentMethod;
  cashAccount: { id: string; name: string; type: CashAccountType };
  payerName: string;
  collectedBy: StaffRef | null;
  source: 'OFFICE' | 'FIELD' | 'PORTAL';
  note: string;
  fileIds: string[];
  cheque: Cheque | null;
  status: 'ACTIVE' | 'REVERSED';
  reversedAt: string | null;
  reverseReason: string | null;
  handedOverAt: string | null;
  undelivered: boolean;
  daysAtStaff: number | null;
  receiptSmsAt: string | null;
  createdAt: string;
  allocations?: { amount: Money; manual: boolean; entry: { id: string; number: string; description: string; date: string } | null }[];
  reversedBy?: StaffRef | null;
  handedOverBy?: StaffRef | null;
};

/** Teknisyen görünümü: borç satırı, hesap ve personel bilgisi yok. */
export type FieldPayment = {
  id: string;
  number: string;
  customer: { id: string; name: string };
  paidOn: string;
  amount: Money;
  method: PaymentMethod;
  payerName: string;
  cheque: { chequeNo: string; bank: string; dueOn: string } | null;
  status: 'ACTIVE' | 'REVERSED';
  handedOver: boolean;
  receiptSmsSent: boolean;
  createdAt: string;
};

export type MyCash = { account: { id: string; name: string; balance: Money }; undelivered: { count: number; total: Money }; payments: FieldPayment[] };

export type CashAccountType = 'CASH' | 'BANK' | 'STAFF' | 'ONLINE';
export type CashAccount = {
  id: string;
  type: CashAccountType;
  name: string;
  iban: string | null;
  accountingCode: string | null;
  isDefault: boolean;
  user: StaffRef | null;
  balance: Money;
  undeliveredCount: number;
  archivedAt: string | null;
  version: number;
};

export type CashMovement = {
  id: string;
  kind: 'PAYMENT' | 'TRANSFER_OUT' | 'TRANSFER_IN' | 'HANDOVER_OUT' | 'HANDOVER_IN' | 'REVERSAL';
  amount: Money;
  movedOn: string;
  description: string;
  payment: { id: string; number: string; customer: { id: string; name: string } } | null;
  createdAt: string;
};

export type ChequeRow = Cheque & {
  daysToDue: number;
  payment: { id: string; number: string; amount: Money; paidOn: string; reversed: boolean; customer: { id: string; name: string } };
};

export type FieldCustomer = { id: string; name: string; balance: Money };

export type ToInvoice = {
  from: string | null;
  to: string | null;
  customers: { customer: { id: string; name: string; code: string | null }; missingCode: boolean; net: Money; total: Money; entries: Entry[] }[];
  warnings: { code: 'CUSTOMER_CODE_MISSING'; customer: { id: string; name: string } }[];
  count: number;
};

export type ExportBatch = {
  id: string;
  number: string;
  from: string;
  to: string;
  formatVersion: string;
  entryCount: number;
  paymentCount: number;
  customerCount: number;
  total: Money;
  warnings: { code: string; customer?: { id: string; name: string } }[] | null;
  createdAt: string;
  revertedAt: string | null;
  revertReason: string | null;
  hasFile: boolean;
};

export type MissingPrice = {
  id: string;
  number: string | null;
  period: string;
  completedAt: string;
  elevator: { id: string; code: string; name: string };
  building: { name: string };
  customer: { id: string; name: string };
};

export type RepairQuote = {
  id: string;
  number: string;
  revision: number;
  type: 'REPAIR' | 'PARTS';
  title: string;
  decidedAt: string | null;
  faultId: string | null;
  netTotal: Money;
  grandTotal: Money;
  customer: { id: string; name: string };
  building: { id: string; name: string } | null;
};

export type WorkOrderBilling = {
  id: string;
  number: string;
  title: string;
  status: string;
  billingStatus: 'NONE' | 'PARTIAL' | 'PENDING' | 'DONE';
  customer: { id: string; name: string } | null;
  hasQuote: boolean;
  /** Tek iş emri ucunda (GET /account/work-orders/:id) gelir. */
  quote?: { id: string; number: string; revision: number } | null;
  total: { net: Money; total: Money };
  charged: { net: Money; total: Money };
  remaining: { net: Money; total: Money };
};

export type OpeningMappingValue = { code?: string | null; name?: string | null; taxNumber?: string | null; balance?: string | null; debit?: string | null; credit?: string | null };

export type OpeningRow = {
  row: number;
  code: string | null;
  name: string | null;
  taxNumber: string | null;
  amount: Money | null;
  status: OpeningRowStatus;
  customerId: string | null;
  customerName: string | null;
  note: string | null;
  entryId: string | null;
  entryNumber: string | null;
};

export type OpeningImport = {
  id: string;
  number: string;
  fileName: string;
  status: 'DRAFT' | 'PREVIEWED' | 'COMMITTED';
  headers: string[];
  sample: Record<string, string | number | null>[];
  rowCount: number;
  mapping: OpeningMappingValue | null;
  openingDate: string | null;
  rows: OpeningRow[];
  counts: Partial<Record<OpeningRowStatus, number>>;
  matchedTotal: Money;
  committedAt: string | null;
  createdAt: string;
  suggestedMapping?: OpeningMappingValue | null;
  written?: number;
  already?: number;
};

export type OpeningImportListItem = Pick<OpeningImport, 'id' | 'number' | 'fileName' | 'status' | 'openingDate' | 'rowCount' | 'counts' | 'matchedTotal' | 'committedAt' | 'createdAt'>;

export type PortalAccountHome = {
  /** payer: ödeme bu kişinin işi (yönetici); sakin/görevli ekstreyi görür ama ödeme yapmaz. */
  customers: { id: string; name: string; balance: Money; level: 'FULL'; payer: boolean; canPay: boolean }[];
  onlinePayment: boolean;
  bank: { bankName: string; accountHolder: string; iban: string } | null;
};

export type PortalPayment = { id: string; number: string; paidOn: string; amount: Money; currency: string; method: PaymentMethod; status: 'ACTIVE' | 'REVERSED' };

export type OnlineStatus = { id: string; status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED'; amount: Money; customerId: string; payment: { id: string; number: string } | null };

export type OnlineSettingsView = {
  enabled: boolean;
  mode: 'SANDBOX' | 'LIVE';
  provider: 'fake' | 'iyzico';
  sandbox: { configured: boolean; apiKeyLast4: string | null };
  live: { configured: boolean; apiKeyLast4: string | null };
};

/** Eşleşmiş sayılan Açılış Fişi satır durumları (onayda fiş yazılır). */
export const OPENING_MATCHED: OpeningRowStatus[] = ['MATCHED_CODE', 'MATCHED_TAX', 'MATCHED_NAME', 'MANUAL'];

/** Bakiye işareti: + borçlu (müşteri bize borçlu), − alacaklı. */
export const balanceSide = (v: Money | null | undefined): 'debit' | 'credit' | 'zero' => {
  const n = Number(v ?? 0);
  return n > 0 ? 'debit' : n < 0 ? 'credit' : 'zero';
};
export const abs = (v: Money) => (v.startsWith('-') ? v.slice(1) : v);

/** Geçen ayın ilk ve son günü (BAYT aktarımında varsayılan dönem). */
export function lastMonthRange(today: string): { from: string; to: string } {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  const mm = String(pm).padStart(2, '0');
  return { from: `${py}-${mm}-01`, to: `${py}-${mm}-${String(last).padStart(2, '0')}` };
}

/** PDF'i indirir veya (telefonda destekleniyorsa) paylaş menüsüyle gönderir. */
export async function sharePdf(url: string, fallbackName: string): Promise<'shared' | 'downloaded'> {
  const res = await fetch(url, { credentials: 'include', headers: { 'x-requested-with': 'artlift' } });
  if (!res.ok) {
    const body = res.headers.get('content-type')?.includes('json') ? await res.json().catch(() => null) : null;
    throw new ApiError(res.status, body?.code ? body : { code: 'INTERNAL', messageKey: 'errors.internal' });
  }
  // Dosya adı sunucudan (Content-Disposition; Türkçe karakterli ad `filename*` ile gelir), yoksa verilen ad.
  const fileName = fileNameFromDisposition(res.headers.get('content-disposition'), fallbackName);
  const blob = await res.blob();
  const file = new File([blob], fileName, { type: 'application/pdf' });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (nav.canShare?.({ files: [file] }) && navigator.share) {
    try {
      await navigator.share({ files: [file], title: fileName });
      return 'shared';
    } catch {
      // Kullanıcı paylaşımı kapattı: indirmeye düş.
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  // Belgeye eklenmeyen bağlantıda tarayıcı dosya adını yok sayabiliyor ("download" iniyordu).
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return 'downloaded';
}

export const fetchPage = <T,>(path: string) => api<Page<T>>(path);

// ---------------------------------------------------------------- Saha tahsilatı: çevrimdışı kuyruk

/**
 * Sahada alınan tahsilat telefonda sıraya yazılır ve gönderilir. Çekim yoksa bekler; çekim gelince bir kez gönderilir
 * (aynı `clientId` sunucuda ikinci kayıt yazmaz). Makbuz numarasını sunucu verir.
 */
export type FieldPaymentBody = {
  customerId: string;
  amount: string;
  method: 'CASH' | 'CHEQUE';
  payerName: string;
  cheque?: { chequeNo: string; dueOn: string; bank: string };
  maintenanceId?: string;
  faultId?: string;
};
export type PaymentOp = { clientId: string; customerName: string; body: FieldPaymentBody; createdAt: string };
export type CreatedPayment = (Payment | FieldPayment) & { receiptSmsSent?: boolean; duplicate?: boolean };

const QUEUE_KEY = 'artlift.payment-queue';
const QUEUE_EVENT = 'artlift-payment-queue';

export function paymentQueue(): PaymentOp[] {
  try {
    const v = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]');
    return Array.isArray(v) ? (v as PaymentOp[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(list: PaymentOp[]) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(list));
  window.dispatchEvent(new Event(QUEUE_EVENT));
}

const removeOp = (clientId: string) => writeQueue(paymentQueue().filter((o) => o.clientId !== clientId));
const sendOp = (op: PaymentOp) => api<CreatedPayment>('/payments', { method: 'POST', body: { ...op.body, clientId: op.clientId } });

/** Tahsilatı kuyruğa yazar ve göndermeyi dener. Çekim yoksa `queued: true`; sunucu reddederse kuyruktan çıkar ve hata fırlatır. */
export async function submitPayment(op: Omit<PaymentOp, 'createdAt'>): Promise<{ queued: true } | { queued: false; payment: CreatedPayment }> {
  const full: PaymentOp = { ...op, createdAt: new Date().toISOString() };
  writeQueue([...paymentQueue().filter((o) => o.clientId !== full.clientId), full]);
  try {
    const payment = await sendOp(full);
    removeOp(full.clientId);
    return { queued: false, payment };
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) return { queued: true };
    removeOp(full.clientId);
    throw e;
  }
}

let flushing = false;
/** Bekleyen tahsilatları sırayla gönderir; çekim yoksa durur. Reddedilen kayıt kuyruktan çıkar (hata listesine). */
export async function flushPaymentQueue(): Promise<{ sent: CreatedPayment[]; failed: { op: PaymentOp; error: unknown }[] }> {
  const sent: CreatedPayment[] = [];
  const failed: { op: PaymentOp; error: unknown }[] = [];
  if (flushing) return { sent, failed };
  flushing = true;
  try {
    for (const op of paymentQueue()) {
      try {
        sent.push(await sendOp(op));
        removeOp(op.clientId);
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) break;
        failed.push({ op, error: e });
        removeOp(op.clientId);
      }
    }
  } finally {
    flushing = false;
  }
  return { sent, failed };
}

export function usePaymentQueue(): PaymentOp[] {
  const [list, setList] = useState<PaymentOp[]>([]);
  useEffect(() => {
    const update = () => setList(paymentQueue());
    update();
    window.addEventListener(QUEUE_EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(QUEUE_EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return list;
}

/** Tahsilat formu taslağı (ekran kapanırsa yazılanlar kaybolmasın). */
export type CollectDraft = { amount: string; method: 'CASH' | 'CHEQUE'; payerName: string; chequeNo: string; dueOn: string; bank: string; clientId: string };
const draftKey = (ctx: string) => `artlift.collect-draft.${ctx}`;
export function loadCollectDraft(ctx: string): Partial<CollectDraft> | null {
  try {
    const raw = localStorage.getItem(draftKey(ctx));
    return raw ? (JSON.parse(raw) as Partial<CollectDraft>) : null;
  } catch {
    return null;
  }
}
export function saveCollectDraft(ctx: string, d: CollectDraft) {
  try {
    localStorage.setItem(draftKey(ctx), JSON.stringify(d));
  } catch {
    // depolama dolu: taslak tutulamaz, form yine çalışır
  }
}
export const clearCollectDraft = (ctx: string) => localStorage.removeItem(draftKey(ctx));

/** Son cari listesi telefonda tutulur: çekim yokken de cari seçilebilsin. */
const CUSTOMERS_KEY = 'artlift.field-customers';
export async function fieldCustomers(q: string): Promise<FieldCustomer[]> {
  try {
    const list = await api<FieldCustomer[]>(`/payments/field-customers${q ? `?q=${encodeURIComponent(q)}` : ''}`);
    if (!q) localStorage.setItem(CUSTOMERS_KEY, JSON.stringify(list));
    return list;
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 0)) throw e;
    const cached = JSON.parse(localStorage.getItem(CUSTOMERS_KEY) ?? '[]') as FieldCustomer[];
    const words = q.toLocaleLowerCase('tr').split(/\s+/).filter(Boolean);
    return cached.filter((c) => words.every((w) => c.name.toLocaleLowerCase('tr').includes(w)));
  }
}
