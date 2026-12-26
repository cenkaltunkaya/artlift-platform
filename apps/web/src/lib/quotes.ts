'use client';
import type { RedLabel } from './inspections';
import type { ContractSource, ContractStatus, DecisionByRole, DecisionChannel, DiscountType, QuoteStatus, QuoteType, QuoteUnit } from '@artlift/shared';
import { parseDecimalInput, STOCK_UNITS } from '@artlift/shared';
import { useFormatter, useTranslations } from 'next-intl';
import type { QuoteCustomerTask, QuoteEn81Item } from '@/components/quotes/work-items';
import type { StaffRef } from './types';

/** Tutarlar API'den metin gelir ("1250.50"); hesap yapılmaz, yalnızca gösterilir. */
export type Money = string;

export type CustomerStatus = 'ACTIVE' | 'PROSPECT';

export type QuoteListItem = {
  id: string;
  number: string;
  revision: number;
  displayNumber: string;
  type: QuoteType;
  status: QuoteStatus;
  customer: { id: string; name: string; status: CustomerStatus };
  building: { id: string; name: string } | null;
  title: string;
  currency: string;
  netTotal: Money;
  vatTotal: Money;
  withholdingTotal: Money;
  grandTotal: Money;
  validUntil: string | null;
  sentAt: string | null;
  daysWaiting: number | null;
  daysLeft: number | null;
  decidedAt: string | null;
  decisionSource: 'PORTAL' | 'OFFICE' | null;
  convertedAt: string | null;
  /** Yedek parça: siparişi verildi */
  orderedAt: string | null;
  contract: { id: string; number: string } | null;
  createdBy: StaffRef | null;
  createdAt: string;
  validityDays: number;
  addVat: boolean;
  totals: { grandTotal: Money; totalWithVat: Money; withholdingTenths: number };
  rejectReason: string | null;
  cancelReason: string | null;
  /** Asansör adedi, farklı durak sayıları ve kapasiteler */
  elevators: { count: number; stops: number[]; capacities: number[] };
  /** Kırmızı etiketli asansörü olan revizyonda son tarih */
  redLabel: RedLabel | null;
  version: number;
  /** Yalnızca quote.view_cost */
  costTotal?: Money | null;
  profit?: Money | null;
};

export type QuoteStats = {
  byStatus: Partial<Record<QuoteStatus, number>>;
  byType: Partial<Record<QuoteType, number>>;
  approved: number;
  decided: number;
  /** Arşivdekiler: iptal, red, 30 günü geçmiş süresi dolmuş (listedeki `view=archive` ile aynı). */
  archived: number;
  acceptanceRate: number | null;
};

export type QuoteLine = {
  id: string;
  position: number;
  materialId?: string | null;
  elevator: { id: string; code: string; name: string } | null;
  name: string;
  description: string | null;
  quantity: number;
  unit: QuoteUnit;
  unitPrice: Money;
  discountType: DiscountType | null;
  discountValue: Money | null;
  vatRate: string;
  gross: Money;
  lineDiscount: Money;
  /** Kalem indirimi sonrası, genel indirim öncesi satır tutarı (gösterilen tutar) */
  amount: Money;
  generalDiscount: Money;
  net: Money;
  vat: Money;
  total: Money;
  unitCost?: Money | null;
  laborCost?: Money | null;
  cost?: Money | null;
  profit?: Money | null;
};

export type QuoteTotalsView = {
  gross: Money;
  lineDiscount: Money;
  subtotal: Money;
  generalDiscount: Money;
  net: Money;
  vatBreakdown: { rate: string; base: Money; vat: Money }[];
  vat: Money;
  totalWithVat: Money;
  withholdingTenths: number;
  withholding: Money;
  grandTotal: Money;
  cost?: Money | null;
  profit?: Money | null;
  profitRate?: string | null;
};

export type QuoteDetail = Omit<QuoteListItem, 'customer' | 'daysWaiting' | 'costTotal' | 'profit'> & {
  customer: { id: string; name: string; status: CustomerStatus; addVat: boolean };
  elevatorIds: string[];
  elevators: { id: string; code: string; name: string; building: { id: string; name: string }; warranty?: { active: boolean; until: string | null; daysLeft: number | null } }[];
  /** Ar-Ge tur 11: tamir/parça/revizyon teklifinde garantideki asansör var ("Garanti kapsamında — ücret yazma"; engellemez). */
  warrantyWarning?: boolean;
  /** Revizyonda kırmızı etiketli asansör varsa en yakın son tarih. */
  redLabel?: RedLabel | null;
  fault: { id: string; number: string; status: 'OPEN' | 'ASSIGNED' | 'IN_PROGRESS' | 'RESOLVED' | 'CANCELLED'; assignee: { id: string; firstName: string; lastName: string } | null } | null;
  note: string;
  terms: string;
  addVat: boolean;
  withholdingTenths: number;
  discountType: DiscountType | null;
  discountValue: Money | null;
  validityDays: number;
  revisions: { id: string; revision: number; status: QuoteStatus }[];
  decision: {
    source: 'PORTAL' | 'OFFICE';
    channel: DecisionChannel | null;
    decidedAt: string;
    decidedBy: StaffRef | null;
    note: string;
    userAgent: string | null;
    hasFile: boolean;
    /** Ek istekler 1: müşteri adına kararda onay veren kişi, sıfatı ve aranan numara */
    byName?: string;
    byRole?: DecisionByRole | null;
    phone?: string | null;
  } | null;
  /** Ek istekler 1: sahadan acil parça talebinden açıldı */
  urgent?: boolean;
  partRequest?: { id: string; status: string } | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  renewalPeriodStart: string | null;
  updatedAt: string;
  lines: QuoteLine[];
  totals: QuoteTotalsView;
  en81Items?: QuoteEn81Item[];
  customerTasks?: QuoteCustomerTask[];
  /** Ek teklifin bağlı olduğu iş emri / tekliften açılan iş emri (Aşama 8) */
  workOrder?: { id: string; number: string; status: string } | null;
  sourceOfWorkOrder?: { id: string; number: string; status: string } | null;
};

export type PortalQuote = {
  id: string;
  number: string;
  revision: number;
  displayNumber: string;
  type: QuoteType;
  status: QuoteStatus;
  customer: { id: string; name: string };
  building: { id: string; name: string } | null;
  title: string;
  note: string;
  terms: string;
  currency: string;
  validUntil: string | null;
  sentAt: string | null;
  canDecide: boolean;
  decision: { source: 'PORTAL' | 'OFFICE'; decidedAt: string; decidedBy: StaffRef | null; note: string; channel?: DecisionChannel | null; byName?: string; byRole?: DecisionByRole | null } | null;
  lines: QuoteLine[];
  totals: QuoteTotalsView;
  en81Items?: QuoteEn81Item[];
  customerTasks?: QuoteCustomerTask[];
};

export type QuoteSettingsView = { validityDays: number; reminderDays: number; defaultVatRate: number; terms: Record<QuoteType, string> };
export type ContractSettingsView = { renewalWarningDays: number; defaultTerms: string; autoRenewalPercent: string | null };

// ---------------------------------------------------------------- Sözleşmeler

export type ContractListItem = {
  id: string;
  number: string;
  status: ContractStatus;
  source: ContractSource;
  customer: { id: string; name: string; code: string | null; status: CustomerStatus };
  startDate: string;
  endDate: string;
  autoRenew: boolean;
  quoteId: string | null;
  activatedAt: string | null;
  terminatedOn: string | null;
  terminationReason: string | null;
  daysToEnd: number | null;
  elevatorCount: number;
  monthlyTotal: Money;
  /** Denetim 24.12.2026 (urun-02): kendiliğinden eski fiyatla uzadı, bu dönem için fiyat belirlenmedi. */
  priceReviewPending?: boolean;
  version: number;
  createdAt: string;
};

export type ContractPriceReview = { count: number; items: (ContractListItem & { renewedFrom: string | null })[] };

export type ContractPrice = { id: string; validFrom: string; monthlyPrice: Money; currency: string; reason: string; quoteId: string | null; createdAt: string };

export type ContractElevatorRow = {
  id: string;
  elevator: { id: string; code: string; name: string; identityNo: string | null; archivedAt: string | null; building: { id: string; name: string } };
  active: boolean;
  removedOn: string | null;
  currentPrice: Money | null;
  currency: string;
  prices: ContractPrice[];
};

export type ContractDetail = ContractListItem & {
  paymentNote: string;
  terms: string;
  elevators: ContractElevatorRow[];
  quotes: { id: string; number: string; revision: number; status: QuoteStatus; type: QuoteType; renewalPeriodStart: string | null; createdAt: string }[];
};

export type ContractPage = { items: ContractListItem[]; nextCursor: string | null; counts: Record<ContractStatus, number> };

export type LiftdeskRow = { elevatorId: string; code: string; name: string; building: string; customer: string; contractNumber?: string; reason?: string };
export type LiftdeskReport = {
  created: number;
  elevatorCount: number;
  contracts: { id: string; number: string; customer: string; startDate: string; endDate: string; elevatorCount: number }[];
  alreadyGenerated: number;
  hasActiveContract: LiftdeskRow[];
  missingData: LiftdeskRow[];
  missingPrice: LiftdeskRow[];
};

/** Liftdesk sözleşme üretimi ön izlemesi (Hata avı H3): kayıt açmaz; onay plan imzasıyla (token) yapılır. */
export type LiftdeskPreview = {
  token: string;
  contractCount: number;
  elevatorCount: number;
  customerCount: number;
  monthlyTotal: string;
  missingPriceCount: number;
  contracts: { customerId: string; customer: string; startDate: string; endDate: string; elevatorCount: number; monthlyTotal: string; missingPriceCount: number; elevators: (LiftdeskRow & { monthlyPrice: string | null })[] }[];
  alreadyGenerated: number;
  hasActiveContract: LiftdeskRow[];
  missingData: LiftdeskRow[];
};

/** İşe dönüşmemiş onaylı teklifler: sayı + en eski birkaçı. */
export type NotStartedQuotes = { count: number; items: QuoteListItem[] };

export type UncoveredElevator = {
  id: string;
  code: string;
  name: string;
  building: { id: string; name: string; customer: { id: string; name: string } };
  lastContract: { id: string; number: string; status: ContractStatus; endDate: string } | null;
};

export type RenewalResult = {
  created: { contractId: string; contractNumber: string; quoteId: string; number: string; periodStart: string }[];
  skipped: { contractId: string; reason: string; quoteId?: string }[];
};

// ---------------------------------------------------------------- Biçim

const STOCK = new Set<string>(STOCK_UNITS);

/** Para ve birim gösterimi; rakamlar her dilde Latin. Para birimi her dilde simgeyle yazılır (İngilizcede "TRY 900.00" değil "₺900.00"; ekran-portal-21). */
export function useQuoteFormat() {
  const f = useFormatter();
  const ts = useTranslations('stock.unit');
  const tq = useTranslations('quotes.unit');
  return {
    money: (v: Money | number | null | undefined, currency = 'TRY') =>
      v === null || v === undefined || v === '' ? '—' : f.number(Number(v), { style: 'currency', currency, currencyDisplay: 'narrowSymbol', numberingSystem: 'latn', minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    qty: (n: number | string) => f.number(Number(n), { maximumFractionDigits: 3, numberingSystem: 'latn' }),
    unit: (u: QuoteUnit) => (STOCK.has(u) ? ts(u as 'PIECE') : tq(u as 'MONTH')),
    percent: (v: string | number) => `%${f.number(Number(v), { maximumFractionDigits: 2, numberingSystem: 'latn' })}`,
  };
}

/**
 * Formdaki tutar/miktar metnini ("1.500", "1.250,50", "1250.5", "12") hesaba uygun "1250.50" biçimine çevirir.
 * Boş veya geçersizse null. Kural için bkz. parseDecimalInput (@artlift/shared).
 */
export const normDecimal = (s: string | null | undefined): string | null => parseDecimalInput(s);

/** Bugün (Türkiye saatine göre) "2026-12-30". */
export const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** "2026-12-30" gibi takvim günlerini saat dilimi kaymadan gösterir. */
export function useDay() {
  const f = useFormatter();
  return (iso: string | null | undefined) => (iso ? f.dateTime(new Date(`${iso}T12:00:00Z`), { dateStyle: 'medium', timeZone: 'Europe/Istanbul' }) : '—');
}
