'use client';
import {
  REPORT_PERIODS,
  type ReportCatalogGroup,
  type ReportExportKey,
  type ReportPeriod,
  type RevenueKind,
} from '@artlift/shared';
import { useFormatter } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { ApiError } from './api';
import { fileNameFromDisposition } from './content-disposition';
import type { StaffRef } from './types';

/**
 * Aşama 13 — raporlar ve yönetim paneli: yanıt tipleri, dönem süzgeci (adreste tutulur), Excel indirme yardımcısı
 * ve sayı biçimleri. Sunucu kuralları `@artlift/shared/report` ile aynıdır.
 */

export type Money = string;
export type Range = { from: string; to: string };
export type Drill = { path: string; query: Record<string, string> } | null;

/** Karşılaştırma: geçen dönem ve geçen yılın aynı dönemi; veri yoksa null ("—"). */
export type Compared<T = number | string | null> = {
  value: T;
  previous: T | null;
  previousYear: T | null;
  changePrevious: number | null;
  changePreviousYear: number | null;
};
export type Duration = { avg: number | null; median: number | null; count: number };

export type Dashboard = {
  period: Range;
  comparison: { previous: Range; previousYear: Range };
  money: {
    revenue: Compared<Money> & {
      gross: Compared<Money>;
      count: number;
      byKind: Record<RevenueKind, { net: Money; gross: Money }>;
      drill: Drill;
    };
    payments: (Compared<Money> & { count: number; byMethod: Record<string, Money>; drill: Drill }) | null;
    openBalance: {
      total: Money;
      aging: { d0_30: Money; d31_60: Money; d61_90: Money; d90_plus: Money };
      topDebtors: { customer: { id: string; name: string }; amount: Money }[];
      drill: Drill;
    };
    staffCash: { total: Money; count: number; oldestDays: number | null; drill: Drill } | null;
    toInvoice: { net: Money; gross: Money; count: number; drill: Drill };
  } | null;
  maintenance: {
    completionRate: Compared<number | null>;
    total: number;
    completed: number;
    unsigned: number;
    qrSkipped: number;
    far: number;
    unsignedRate: number | null;
    qrSkippedRate: number | null;
    farRate: number | null;
    trend: { period: string; total: number; completed: number; rate: number | null }[];
    drill: Drill;
  } | null;
  faults: {
    opened: Compared<number>;
    trapped: Compared<number>;
    claim: Duration;
    arrival: Duration;
    arrivalTrapped: Duration;
    resolution: Duration;
    drill: Drill;
  } | null;
  quotes: {
    sent: Compared<number>;
    sentAmount: Compared<Money>;
    approved: number;
    rejected: number;
    conversion: Compared<number | null>;
    byType: Record<string, { sent: number; approved: number; rejected: number; conversion: number | null }>;
    pending: { count: number; amount: Money; drill: Drill };
  } | null;
  workOrders: {
    open: number;
    inProgress: number;
    onHold: number;
    overdue: number;
    delivered: Compared<number>;
    drill: Drill;
  } | null;
  stock: {
    critical: number;
    value?: {
      depots: { id: string; name: string; type: string; value: Money; missingPrice: number }[];
      total: Money;
      missingPrice: number;
      atPeriodStart: Money | null;
    };
  } | null;
  elevators: {
    active: number;
    installing: number;
    archived: number;
    uncovered: number;
    atPeriodStart: unknown;
    drill: Drill;
  } | null;
  staff: {
    items: {
      user: StaffRef;
      maintCompleted: number;
      faultResolved: number;
      avgArrivalMinutes: number | null;
      unsignedRate: number | null;
      leaveDays: number;
      assignedElevators: number;
      onCallWeeks: number;
    }[];
  } | null;
  sms: { messages: number; segments: number; drill: Drill } | null;
  inspections: { expired: number; dueSoon: number; red: number; yellow: number; drill: Drill } | null;
  generatedAt: string;
};

export type RevenueList = {
  period: Range;
  items: {
    id: string;
    number: string;
    entryDate: string;
    revenueKind: RevenueKind;
    reversal: boolean;
    description: string;
    customer: { id: string; name: string };
    elevatorId: string | null;
    workOrderId: string | null;
    net: Money;
    gross: Money;
  }[];
  count: number;
  totalNet: Money;
  totalGross: Money;
};

export type ProfitView = 'elevator' | 'customer' | 'work_order';
export type ProfitRow = {
  customer: { id: string; name: string };
  elevator: { id: string; code: string; name: string } | null;
  building: { id: string; name: string } | null;
  workOrder: { id: string; number: string; type: string; status: string; title: string } | null;
  customerGeneral: boolean;
  revenue: Money;
  cost: Money;
  profit: Money;
  margin: number | null;
  costMissing: boolean;
  estimated: boolean;
};
export type ProfitReport = {
  view: ProfitView;
  period: Range;
  laborIncluded: boolean;
  totals: { revenue: Money; cost: Money; profit: Money };
  items: ProfitRow[];
};
export type ProfitDetail = {
  view: ProfitView;
  id: string;
  period: Range;
  revenue: { id: string; number: string; entryDate: string; kind: RevenueKind; description: string; net: Money }[];
  costs: {
    date: string;
    source: 'MAINTENANCE' | 'FAULT' | 'WORK_ORDER_MATERIAL' | 'WORK_ORDER_EXPENSE' | 'UNREGISTERED_PART' | 'PARTS_SALE';
    refId: string | null;
    refNumber: string | null;
    material: { id: string; code: string; name: string } | null;
    name: string;
    quantity: string | null;
    unitCost: Money | null;
    cost: Money;
    estimated: boolean;
    missing: boolean;
  }[];
  totals: { revenue: Money; cost: Money; profit: Money };
  costMissing: boolean;
  estimated: boolean;
};

type OverTarget = { claim: number; arrival: number; arrivalTrapped: number; resolution: number };
export type DurationBlock = {
  count: number;
  trapped: number;
  outOfHours: number;
  claim: Duration;
  arrival: Duration;
  arrivalInHours: Duration;
  arrivalOutOfHours: Duration;
  arrivalTrapped: Duration;
  onSite: Duration;
  resolution: Duration;
  overTarget: OverTarget;
  lateSync: number;
};
export type FaultDurations = {
  period: Range;
  targets: {
    claimMinutes: number | null;
    arrivalMinutes: number | null;
    arrivalTrappedMinutes: number | null;
    resolutionMinutes: number | null;
  };
  total: DurationBlock;
  months: (DurationBlock & { month: string })[];
};

export type RepeatFaults = {
  period: Range;
  days: 7 | 30;
  closed: number;
  repeated: number;
  items: {
    elevator: { id: string; code: string; name: string };
    building: { id: string; name: string };
    customer: { id: string; name: string };
    region: string | null;
    maintenanceTechnician: StaffRef | null;
    closed: number;
    repeated: number;
    rate: number | null;
    faults: { id: string; number: string; resolvedAt: string }[];
  }[];
};

export type PartsUsage = {
  period: Range;
  source: string;
  driveType: string | null;
  items: {
    rank: number;
    material: { id: string; code: string; name: string; unit: string };
    quantity: string;
    uses: number;
    faults: number;
    /** Yalnız maliyet yetkisiyle gelir */
    amount?: Money;
    estimated?: boolean;
    costMissing?: boolean;
  }[];
};

export type MaintenanceRevenue = {
  date: string;
  count: number;
  missing: number;
  monthlyTotal: Money;
  items: {
    elevator: { id: string; code: string; name: string };
    building: { id: string; name: string };
    customer: { id: string; name: string };
    region: string | null;
    monthlyPrice: Money | null;
    priceSource: 'CONTRACT' | 'IMPORT' | null;
    contract: { id: string; number: string; endDate: string | null; autoRenew: boolean } | null;
  }[];
};

export type ConversionCounts = {
  sent: number;
  sentAmount: Money;
  approved: number;
  approvedAmount: Money;
  rejected: number;
  rejectedAmount: Money;
  expired: number;
  expiredAmount: Money;
  pending: number;
  pendingAmount: Money;
  /** Gönderildikten sonra iptal edilen; gönderilene ve orana girmez. */
  cancelled: number;
  cancelledAmount: Money;
  conversion: number | null;
};
export type QuoteConversion = {
  period: Range;
  total: ConversionCounts;
  byType: (ConversionCounts & { type: string })[];
  bySource: (ConversionCounts & { source: string })[];
  byCreator: (ConversionCounts & { user: StaffRef })[];
};

export type MaintenanceTrend = {
  items: {
    period: string;
    total: number;
    planned: number;
    inProgress: number;
    completed: number;
    unsigned: number;
    qrSkipped: number;
    far: number;
    rate: number | null;
    unsignedRate: number | null;
    qrSkippedRate: number | null;
    farRate: number | null;
  }[];
};

export type StockValue = {
  depots: { id: string; name: string; type: string; value: Money; missingPrice: number }[];
  total: Money;
  missingPrice: number;
  critical: number;
  history: { month: string; value: Money }[];
};

export type ExportJob = {
  id: string;
  reportKey: ReportExportKey;
  status: 'QUEUED' | 'RUNNING' | 'READY' | 'FAILED' | 'EXPIRED';
  rowCount: number | null;
  fileName: string | null;
  error: string | null;
  expiresAt: string | null;
  createdAt: string;
  finishedAt: string | null;
  downloadedAt: string | null;
};

export type DownloadRow = {
  id: string;
  at: string;
  action: 'report.export' | 'report.pdf' | 'report.download';
  user: StaffRef | null;
  report: string;
  format: 'pdf' | 'xlsx';
  filters: Record<string, unknown>;
  rows: number | null;
  personal: boolean;
  hasContact: boolean;
  hasCost: boolean;
  async: boolean;
  ip: string | null;
};

export type MonthlySummary = {
  month: string;
  building: {
    id: string;
    name: string;
    address: string | null;
    district: string | null;
    city: string | null;
    customer: { name: string };
  };
  elevators: {
    id: string;
    code: string;
    name: string;
    label: { color: 'GREEN' | 'BLUE' | 'YELLOW' | 'RED' | 'NONE'; validUntil: string | null; status: 'VALID' | 'DUE_SOON' | 'EXPIRED' | 'NONE' };
    openDefects: number;
    maintenance: {
      id: string;
      number: string | null;
      completedAt: string;
      technician: string;
      notOkCount: number;
      signed: boolean;
    } | null;
    maintenanceStatus: 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | null;
    faults: {
      id: string;
      number: string;
      createdAt: string;
      reason: string;
      cause: string | null;
      status: string;
      trapped: boolean;
      resolvedAt: string | null;
    }[];
    trappedCount: number;
  }[];
  pendingQuotes: { id: string; displayNumber: string; title: string; sentAt: string | null; validUntil: string | null }[];
};

export type Catalog = { groups: ReportCatalogGroup[] };

// ---------------------------------------------------------------- Yardımcılar

/** Kişinin raporlar menüsünü açabilmesi için gereken izinlerden biri (sunucu da aynı kuralı uygular). */
export const REPORT_MENU_PERMS = [
  'report.read',
  'report.dashboard',
  'report.export',
  'report.profit',
  'report.audit_exports',
] as const;

/** Kârlılık raporu: report.profit + stok, iş emri ve teklif maliyet izinleri birlikte (biri eksikse sunucu 403 döner). */
export const PROFIT_PERMS = ['report.profit', 'stock.view_cost', 'workorder.view_cost', 'quote.view_cost'] as const;

/** Kutucuğun ayrıntı bağlantısı; ayrıntısı olmayan dönemde (ör. birden çok ay için bakım listesi) yok. */
export const drillHref = (d: Drill | null | undefined): string | undefined => {
  if (!d) return undefined;
  const q = new URLSearchParams(d.query).toString();
  return q ? `${d.path}?${q}` : d.path;
};

/** Sayı biçimleri: para (TL, iki ondalık), yüzde, dakika. Rakamlar her dilde Latin. */
export function useReportFormat() {
  const f = useFormatter();
  const num = (v: number, max = 1) => f.number(v, { maximumFractionDigits: max, numberingSystem: 'latn' });
  return {
    money: (v: Money | number | null | undefined) =>
      v === null || v === undefined || v === ''
        ? '—'
        : f.number(Number(v), {
            style: 'currency',
            currency: 'TRY',
            currencyDisplay: 'narrowSymbol',
            numberingSystem: 'latn',
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          }),
    /** Kısa para (kutucuklar için): küsuratsız */
    moneyShort: (v: Money | number | null | undefined) =>
      v === null || v === undefined || v === ''
        ? '—'
        : f.number(Number(v), {
            style: 'currency',
            currency: 'TRY',
            currencyDisplay: 'narrowSymbol',
            numberingSystem: 'latn',
            maximumFractionDigits: 0,
          }),
    num: (v: number | string | null | undefined, max = 1) =>
      v === null || v === undefined || v === '' ? '—' : num(Number(v), max),
    pct: (v: number | null | undefined) => (v === null || v === undefined ? '—' : `%${num(v)}`),
  };
}

/** Dönem süzgeci adreste tutulur (geri gelince kaybolmaz, bağlantı paylaşılabilir). */
export function useReportParams(basePath: string, defaultPeriod: ReportPeriod = 'this_month') {
  const params = useSearchParams();
  const router = useRouter();
  const get = (k: string) => params.get(k) ?? '';
  const raw = get('period');
  const period = (REPORT_PERIODS as readonly string[]).includes(raw) ? (raw as ReportPeriod) : defaultPeriod;
  const from = get('from');
  const to = get('to');
  const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
  const customReady = period !== 'custom' || (isDay(from) && isDay(to) && from <= to);
  const set = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '' || v === 'false') p.delete(k);
      else p.set(k, v);
    }
    if (p.get('period') === defaultPeriod) p.delete('period');
    const s = p.toString();
    router.replace(s ? `${basePath}?${s}` : basePath, { scroll: false });
  };
  /** Sunucuya giden dönem parametreleri (aynı süzgeç Excel'e de gider). */
  const periodQuery = () => {
    const q = new URLSearchParams({ period });
    if (period === 'custom') {
      q.set('from', from);
      q.set('to', to);
    }
    return q;
  };
  return { get, set, period, from, to, customReady, periodQuery };
}

const fileNameOf = (res: Response, fallback: string) => fileNameFromDisposition(res.headers.get('content-disposition'), fallback);

function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

async function errorOf(res: Response) {
  const body = res.headers.get('content-type')?.includes('json') ? await res.json().catch(() => null) : null;
  return new ApiError(res.status, body?.code ? body : { code: 'INTERNAL', messageKey: 'errors.internal' });
}

/**
 * Excel'e aktarır: ekrandaki süzgeçler aynen gider (sayfalama alanlarını sunucu yok sayar). Küçük listede dosya
 * hemen iner; büyük listede sunucu 202 döner, dosya arka planda hazırlanır (hazır olunca zil bildirimi).
 */
export async function exportXlsx(
  key: ReportExportKey,
  query: URLSearchParams | string,
): Promise<{ queued: true; id: string } | { queued: false; rows: number; fileName: string }> {
  const q = typeof query === 'string' ? query : query.toString();
  const res = await fetch(`/api/v1/reports/exports/${key}${q ? `?${q}` : ''}`, {
    credentials: 'include',
    headers: { 'x-requested-with': 'artlift' },
  });
  if (res.status === 202) {
    const body = (await res.json()) as { id: string };
    return { queued: true, id: body.id };
  }
  if (!res.ok) throw await errorOf(res);
  const name = fileNameOf(res, `${key}.xlsx`);
  saveBlob(await res.blob(), name);
  return { queued: false, rows: Number(res.headers.get('x-row-count') ?? 0), fileName: name };
}

/** Sunucuda üretilen dosyayı (PDF, hazırlanmış Excel) indirir. */
export async function downloadFile(url: string, fallback: string) {
  const res = await fetch(url, { credentials: 'include', headers: { 'x-requested-with': 'artlift' } });
  if (!res.ok) throw await errorOf(res);
  const name = fileNameOf(res, fallback);
  saveBlob(await res.blob(), name);
  return name;
}

/** Ayın Türkçe/İngilizce adı ("Aralık 2026"). */
export function useMonthName() {
  const f = useFormatter();
  return (month: string) =>
    f.dateTime(new Date(`${month}-15T12:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'Europe/Istanbul' });
}
