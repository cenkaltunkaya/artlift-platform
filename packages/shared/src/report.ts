import { z } from 'zod';
import { addMonths } from './fault-parts.js';
import { QUOTE_TYPES } from './quote.js';
import type { Permission } from './permissions.js';
import { addDays } from './workhours.js';

/**
 * Aşama 13 — raporlar ve yönetim paneli. Dönem hesabı, karşılaştırma, orta değer, arıza süreleri (personel performansı
 * ile aynı tanım), uç nokta şemaları, Excel dışa aktarma anahtarları ve rapor menüsü. Sunucu ve web aynı kodu kullanır.
 * Tarihler Türkiye günüdür ("YYYY-MM-DD"); dönemin iki ucu da dahildir.
 */

// ---------------------------------------------------------------- Dönem

/** Bu ay (varsayılan) / Geçen ay / Bu çeyrek / Bu yıl / Son 12 ay / Tarih aralığı. */
export const REPORT_PERIODS = [
  'this_month',
  'last_month',
  'this_quarter',
  'this_year',
  'last_12_months',
  'custom',
] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export interface DateRange {
  from: string;
  to: string;
}

const lastDayOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Dönemin ilk ve son günü. "Bu ay" ayın tamamıdır (1'i → son günü; gelecek günlerde kayıt olmadığı için sayı aynı),
 * böylece "geçen aya göre" karşılaştırma tam ayla yapılır. "Son 12 ay": bu ay dahil geriye 12 tam ay.
 */
export function reportRange(period: ReportPeriod, today: string, from?: string, to?: string): DateRange {
  const [y, m] = today.split('-').map(Number) as [number, number];
  switch (period) {
    case 'this_month':
      return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(lastDayOf(y, m))}` };
    case 'last_month': {
      const p = addMonths(`${y}-${pad(m)}-01`, -1);
      const [py, pm] = p.split('-').map(Number) as [number, number];
      return { from: p, to: `${py}-${pad(pm)}-${pad(lastDayOf(py, pm))}` };
    }
    case 'this_quarter': {
      const q = Math.floor((m - 1) / 3) * 3 + 1;
      return { from: `${y}-${pad(q)}-01`, to: `${y}-${pad(q + 2)}-${pad(lastDayOf(y, q + 2))}` };
    }
    case 'this_year':
      return { from: `${y}-01-01`, to: `${y}-12-31` };
    case 'last_12_months':
      return { from: addMonths(`${y}-${pad(m)}-01`, -11), to: `${y}-${pad(m)}-${pad(lastDayOf(y, m))}` };
    case 'custom':
      return { from: from ?? today, to: to ?? today };
  }
}

const isFirstOfMonth = (d: string) => d.endsWith('-01');
const isLastOfMonth = (d: string) => {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  return day === lastDayOf(y, m);
};
/** Tam aylardan oluşan aralıktaki ay sayısı (değilse 0). */
function wholeMonths(r: DateRange): number {
  if (!isFirstOfMonth(r.from) || !isLastOfMonth(r.to)) return 0;
  const [fy, fm] = r.from.split('-').map(Number) as [number, number];
  const [ty, tm] = r.to.split('-').map(Number) as [number, number];
  return (ty - fy) * 12 + (tm - fm) + 1;
}
const daysIn = (r: DateRange) =>
  Math.round((Date.parse(`${r.to}T00:00:00Z`) - Date.parse(`${r.from}T00:00:00Z`)) / 86_400_000) + 1;

/**
 * Karşılaştırma dönemleri: bir önceki eşit dönem (tam ay(lar)da önceki ay(lar), değilse aynı uzunlukta hemen önceki
 * günler) ve geçen yılın aynı dönemi.
 */
export function comparisonRanges(r: DateRange): { previous: DateRange; previousYear: DateRange } {
  const months = wholeMonths(r);
  let previous: DateRange;
  if (months) {
    const from = addMonths(r.from, -months);
    previous = { from, to: addDays(r.from, -1) };
  } else {
    const n = daysIn(r);
    previous = { from: addDays(r.from, -n), to: addDays(r.from, -1) };
  }
  const yearBack = (d: string, end: boolean) => {
    const back = addMonths(d, -12);
    if (!end) return back;
    // 29.02 → 28.02; ay sonu ay sonuna eşlenir
    if (isLastOfMonth(d)) {
      const [y, m] = back.split('-').map(Number) as [number, number];
      return `${y}-${pad(m)}-${pad(lastDayOf(y, m))}`;
    }
    return back;
  };
  return { previous, previousYear: { from: yearBack(r.from, false), to: yearBack(r.to, true) } };
}

/** Aralıktaki aylar ("2026-01" …). */
export function monthsBetween(r: DateRange): string[] {
  const out: string[] = [];
  let cur = `${r.from.slice(0, 7)}-01`;
  while (cur.slice(0, 7) <= r.to.slice(0, 7)) {
    out.push(cur.slice(0, 7));
    cur = addMonths(cur, 1);
  }
  return out;
}

/** Türkiye günü başı (2016'dan beri sabit UTC+3) ve dönemin bitişinden sonraki ilk an. */
export const istanbulDayStart = (d: string) => new Date(`${d}T00:00:00+03:00`);
export const istanbulRangeBounds = (r: DateRange) => ({
  start: istanbulDayStart(r.from),
  end: istanbulDayStart(addDays(r.to, 1)),
});

// ---------------------------------------------------------------- Sayı yardımcıları

/**
 * Değişim yüzdesi (bir ondalık). Önceki değer yoksa veya sıfırsa null ("—" gösterilir, hata değil).
 * Para metinleri de kabul edilir; oran gösterim içindir (para hesabı değil).
 */
export function percentChange(
  current: string | number | null,
  previous: string | number | null,
): number | null {
  if (current === null || previous === null) return null;
  const c = Number(current);
  const p = Number(previous);
  if (!Number.isFinite(c) || !Number.isFinite(p) || p === 0) return null;
  return Math.round(((c - p) / Math.abs(p)) * 1000) / 10;
}

/** Orta değer (medyan): çift sayıda değerde ortadaki ikisinin ortalaması (27,5 gibi). Liste boşsa null. */
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Ortalama (tam dakikaya yuvarlanır; 63,75 → 64). Liste boşsa null. */
export function mean(values: number[]): number | null {
  if (!values.length) return null;
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

// ---------------------------------------------------------------- Arıza süreleri

export interface FaultTimingInput {
  createdAt: Date;
  assignedAt: Date | null;
  arrivedAt: Date | null;
  resolvedAt: Date | null;
  assignMethod: string | null;
  outOfHours: boolean;
}
export interface FaultTimings {
  /** Bildirim → üstlenme (yalnızca havuzdan üstlenilen, mesai içi arızalarda) */
  claim: number | null;
  /** Üstlenme/atama → varış */
  arrival: number | null;
  /** Varış → çözüm (sahada geçen süre) */
  onSite: number | null;
  /** Bildirim → çözüm */
  resolution: number | null;
}
const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60_000));

/**
 * Arıza süreleri (dakika). Personel performansı (Aşama 12) ve firma geneli rapor aynı tanımı kullanır — iki yerde
 * farklı formül olmasın diye tek fonksiyon.
 */
export function faultTimings(f: FaultTimingInput): FaultTimings {
  return {
    claim:
      f.assignMethod === 'CLAIM' && !f.outOfHours && f.assignedAt
        ? minutesBetween(f.createdAt, f.assignedAt)
        : null,
    arrival: f.assignedAt && f.arrivedAt ? minutesBetween(f.assignedAt, f.arrivedAt) : null,
    onSite: f.arrivedAt && f.resolvedAt ? minutesBetween(f.arrivedAt, f.resolvedAt) : null,
    resolution: f.resolvedAt ? minutesBetween(f.createdAt, f.resolvedAt) : null,
  };
}

/** Ortalama + orta değer + kayıt sayısı. */
export function durationStats(values: (number | null)[]): {
  avg: number | null;
  median: number | null;
  count: number;
} {
  const v = values.filter((x): x is number => typeof x === 'number');
  return { avg: mean(v), median: median(v), count: v.length };
}

// ---------------------------------------------------------------- Ayarlar

const minutesOrNull = z.coerce
  .number()
  .int()
  .min(1, 'errors.invalid_number')
  .max(10_000, 'errors.invalid_number')
  .nullable()
  .default(null);

/** Rapor ayarları: isteğe bağlı arıza hedef süreleri (boşsa renk yok) ve haftalık özet e-postası. */
export const reportSettingsSchema = z.object({
  faultTargets: z
    .object({
      claimMinutes: minutesOrNull,
      arrivalMinutes: minutesOrNull,
      arrivalTrappedMinutes: minutesOrNull,
      resolutionMinutes: minutesOrNull,
    })
    .default({
      claimMinutes: null,
      arrivalMinutes: null,
      arrivalTrappedMinutes: null,
      resolutionMinutes: null,
    }),
  /** Pazartesi 08:30 haftalık özet e-postası (kişi ayrıca Profilim > Bildirimler'den kapatabilir). */
  weeklyDigest: z.boolean().default(true),
});
export type ReportSettings = z.output<typeof reportSettingsSchema>;
export const DEFAULT_REPORT_SETTINGS: ReportSettings = reportSettingsSchema.parse({});

/** Haftalık özet: pazartesi bu saatten (Türkiye) sonra ilk taramada. */
export const REPORT_DIGEST_TIME = '08:30';

// ---------------------------------------------------------------- Uç nokta şemaları

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.invalid_date')
  .refine((v) => !Number.isNaN(Date.parse(v)), 'errors.invalid_date');
const monthText = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'errors.invalid_period');

const periodFields = {
  period: z.enum(REPORT_PERIODS).default('this_month'),
  from: isoDate.optional(),
  to: isoDate.optional(),
};
const periodRefine = (v: { period: ReportPeriod; from?: string; to?: string }, ctx: z.RefinementCtx) => {
  if (v.period !== 'custom') return;
  if (!v.from) ctx.addIssue({ code: 'custom', path: ['from'], message: 'errors.required' });
  if (!v.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'errors.required' });
  if (v.from && v.to && v.from > v.to)
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'errors.date_range' });
  if (v.from && v.to && Date.parse(v.to) - Date.parse(v.from) > 3 * 366 * 86_400_000)
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'errors.date_range' });
};

export const reportPeriodSchema = z.object(periodFields).superRefine(periodRefine);

/** Yönetim paneli. */
export const dashboardQuerySchema = z.object(periodFields).superRefine(periodRefine);

/** Ciroya dokununca açılan liste (toplamı paneldekiyle aynı). */
export const REVENUE_KINDS = ['MAINTENANCE', 'REPAIR', 'REVISION', 'INSTALLATION', 'MANUAL'] as const;
export type RevenueKind = (typeof REVENUE_KINDS)[number];
export const revenueEntriesSchema = z
  .object({ ...periodFields, kind: z.enum(REVENUE_KINDS).optional() })
  .superRefine(periodRefine);

/** Kârlılık: asansör / cari / iş emri başına; varsayılan son 12 ay. */
export const PROFIT_VIEWS = ['elevator', 'customer', 'work_order'] as const;
export type ProfitView = (typeof PROFIT_VIEWS)[number];
export const profitQuerySchema = z
  .object({
    ...periodFields,
    period: z.enum(REPORT_PERIODS).default('last_12_months'),
    view: z.enum(PROFIT_VIEWS).default('elevator'),
  })
  .superRefine(periodRefine);
export const profitDetailSchema = z
  .object({
    ...periodFields,
    period: z.enum(REPORT_PERIODS).default('last_12_months'),
    view: z.enum(PROFIT_VIEWS).default('elevator'),
    /** Asansör/cari/iş emri kimliği; "cari geneli" satırı için customerId + view=elevator + id=customerId ve general=true */
    id: z.uuid(),
    general: z.enum(['true']).optional(),
  })
  .superRefine(periodRefine);

/** Arıza süreleri: ay ay, mesai içi/dışı, mahsur ayrı; bölge ve teknisyen süzgeci. */
export const faultDurationsSchema = z
  .object({
    ...periodFields,
    period: z.enum(REPORT_PERIODS).default('last_12_months'),
    region: z.string().trim().max(80).optional(),
    technicianId: z.uuid().optional(),
  })
  .superRefine(periodRefine);

/** En çok kullanılan / bozulan parçalar. */
export const PARTS_USAGE_SOURCES = ['all', 'faults', 'maintenance', 'work_orders'] as const;
export const partsUsageSchema = z
  .object({
    ...periodFields,
    period: z.enum(REPORT_PERIODS).default('last_12_months'),
    source: z.enum(PARTS_USAGE_SOURCES).default('all'),
    driveType: z.enum(['HYDRAULIC', 'TRACTION_MR', 'TRACTION_MRL']).optional(),
  })
  .superRefine(periodRefine);

/** Tekrar eden arızalar (kapanıştan sonra 7/30 gün). */
export const repeatFaultsSchema = z
  .object({
    ...periodFields,
    period: z.enum(REPORT_PERIODS).default('last_12_months'),
    days: z.coerce
      .number()
      .pipe(z.union([z.literal(7), z.literal(30)]))
      .default(30),
  })
  .superRefine(periodRefine);

/** Asansör başı bakım geliri (bugünkü durum). */
export const maintenanceRevenueSchema = z.object({
  region: z.string().trim().max(80).optional(),
  customerId: z.uuid().optional(),
  missingOnly: z.enum(['true']).optional(),
});

/** Teklif dönüşümü: döneme, tipe, hazırlayana ve kaynağa göre. */
export const QUOTE_SOURCES = ['fault', 'defect', 'renewal', 'manual'] as const;
export type QuoteSource = (typeof QUOTE_SOURCES)[number];
export const quoteConversionSchema = z
  .object({
    ...periodFields,
    type: z.enum(QUOTE_TYPES).optional(),
    createdById: z.uuid().optional(),
    source: z.enum(QUOTE_SOURCES).optional(),
  })
  .superRefine(periodRefine);

/** Teklif istatistiği (Aşama 7 `/quotes/stats`): isteğe bağlı dönem (gönderim günü), tip, hazırlayan ve kaynak. */
export const quoteStatsSchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  type: z.enum(QUOTE_TYPES).optional(),
  createdById: z.uuid().optional(),
  source: z.enum(QUOTE_SOURCES).optional(),
});

/** Aylık bakım tamamlama (son 12 ay). */
export const maintenanceTrendSchema = z.object({
  months: z.coerce.number().int().min(1).max(24).default(12),
});

/** İndirme geçmişi (yalnız yetkili). */
export const exportHistorySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  userId: z.uuid().optional(),
  report: z.string().trim().max(60).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ExportHistoryQuery = z.output<typeof exportHistorySchema>;

/** Müşteri aylık bakım özeti (portal) ve ofisin "Bu ayın özetini e-postala". */
/** Ofis gün sonu özeti (20.12.2026): tek gün (Türkiye günü); boşsa bugün. */
export const daySummarySchema = z.object({ date: isoDate.optional() });
/** Ar-Ge tur 9: patronun ay özeti; ay boşsa içinde bulunulan ay (Türkiye saati). */
export const monthOverviewSchema = z.object({ month: monthText.optional() });
export const monthlySummarySchema = z.object({ buildingId: z.uuid(), month: monthText });

// ---------------------------------------------------------------- Excel dışa aktarma

/** Excel'e aktarılabilen listeler ve raporlar (B.1 tablosu + B.5 raporları). Dosya adı: `<anahtar>_<gün>.xlsx`. */
export const REPORT_EXPORT_KEYS = [
  'faults',
  'fault-stats',
  'maintenance',
  'quotes',
  'contracts',
  'work-orders',
  'inspections',
  'labels',
  'account-balances',
  'payments',
  'cheques',
  'materials',
  'stock-movements',
  'attendance-summary',
  'advances',
  'expenses',
  'assets',
  'leaves',
  'fault-durations',
  'parts-usage',
  'repeat-faults',
  'maintenance-revenue',
  'quote-conversion',
  'profit',
  // 24.12.2026: Teklif takip ekranı (maliyetsiz)
  'quote-tracking',
  // Ar-Ge tur 7: işlem geçmişi (audit.read + report.export)
  'audit',
] as const;
export type ReportExportKey = (typeof REPORT_EXPORT_KEYS)[number];

/** İstekte bu kadar satıra kadar dosya hemen hazırlanır; fazlası arka planda (hazır olunca zil bildirimi). */
export const REPORT_EXPORT_SYNC_LIMIT = 5000;
/** Arka planda hazırlanan dosya bu kadar gün indirilebilir, sonra silinir. */
export const REPORT_EXPORT_KEEP_DAYS = 7;
/** Bir kişi 1 saatte bundan fazla dışa aktarma yaparsa yetkiliye bir kez uyarı (engellenmez). */
export const REPORT_EXPORT_BURST = 20;
/** Tek dosyada en fazla satır (arka planda da). */
export const REPORT_EXPORT_MAX_ROWS = 100_000;

export const REPORT_EXPORT_STATUSES = ['QUEUED', 'RUNNING', 'READY', 'FAILED', 'EXPIRED'] as const;

// ---------------------------------------------------------------- Rapor menüsü

export interface ReportCatalogItem {
  key: string;
  /** Hepsi gerekir */
  permissions: Permission[];
  /** Bugünkü liste ekranı süzgeçleri dolu açılır (yeni ekran yazılmaz) veya yeni rapor sayfası. */
  path: string;
  /** Excel anahtarı (varsa) */
  exportKey?: ReportExportKey;
}
export interface ReportCatalogGroup {
  key: string;
  items: ReportCatalogItem[];
}

/**
 * Raporlar menüsü (B.2). Kişi yalnız görme yetkisi olduğu raporları görür; boş kalan başlık hiç çıkmaz.
 * Adlar ve tek satırlık açıklamalar `reports.catalog.<grup>.<anahtar>` çevirisinden.
 */
export const REPORT_CATALOG: ReportCatalogGroup[] = [
  {
    key: 'dashboard',
    items: [
      { key: 'dashboard', permissions: ['report.dashboard'], path: '/reports/dashboard' },
      { key: 'daySummary', permissions: ['report.read'], path: '/reports/day-summary' },
      // Ar-Ge tur 9: patronun ay özeti (yönetim paneli izniyle; kâr satırı ayrıca kârlılık izinleriyle).
      { key: 'monthOverview', permissions: ['report.dashboard'], path: '/reports/month-overview' },
    ],
  },
  {
    key: 'maintenance',
    items: [
      {
        key: 'monthly',
        permissions: ['report.read', 'maintenance.read'],
        path: '/maintenance',
        exportKey: 'maintenance',
      },
      { key: 'trend', permissions: ['report.read', 'maintenance.read'], path: '/reports/maintenance-trend' },
      {
        key: 'unsigned',
        permissions: ['report.read', 'maintenance.read'],
        path: '/maintenance?flag=UNSIGNED',
        exportKey: 'maintenance',
      },
      {
        key: 'revenue',
        permissions: ['report.read', 'contract.read'],
        path: '/reports/maintenance-revenue',
        exportKey: 'maintenance-revenue',
      },
    ],
  },
  {
    key: 'fault',
    items: [
      {
        key: 'open',
        permissions: ['report.read', 'fault.read'],
        path: '/faults?tab=open',
        exportKey: 'faults',
      },
      {
        key: 'top',
        permissions: ['report.read', 'fault.read'],
        path: '/faults/stats',
        exportKey: 'fault-stats',
      },
      {
        key: 'durations',
        permissions: ['report.read', 'fault.read'],
        path: '/reports/fault-durations',
        exportKey: 'fault-durations',
      },
      {
        key: 'repeat',
        permissions: ['report.read', 'fault.read'],
        path: '/reports/repeat-faults',
        exportKey: 'repeat-faults',
      },
      {
        key: 'parts',
        permissions: ['report.read', 'fault.read', 'stock.read'],
        path: '/reports/parts-usage?source=faults',
        exportKey: 'parts-usage',
      },
    ],
  },
  {
    key: 'quote',
    items: [
      {
        key: 'awaiting',
        permissions: ['report.read', 'quote.read'],
        path: '/quotes?view=awaiting',
        exportKey: 'quotes',
      },
      {
        key: 'conversion',
        permissions: ['report.read', 'quote.read'],
        path: '/reports/quote-conversion',
        exportKey: 'quote-conversion',
      },
      {
        key: 'contracts',
        permissions: ['report.read', 'contract.read'],
        path: '/contracts',
        exportKey: 'contracts',
      },
    ],
  },
  {
    key: 'workOrder',
    items: [
      {
        key: 'open',
        permissions: ['report.read', 'workorder.read'],
        path: '/work-orders',
        exportKey: 'work-orders',
      },
    ],
  },
  {
    key: 'inspection',
    items: [
      {
        key: 'expired',
        permissions: ['report.read', 'inspection.read'],
        path: '/inspections?tab=labels&status=EXPIRED',
        exportKey: 'labels',
      },
      {
        key: 'records',
        permissions: ['report.read', 'inspection.read'],
        path: '/inspections',
        exportKey: 'inspections',
      },
    ],
  },
  {
    key: 'account',
    items: [
      {
        key: 'balances',
        permissions: ['report.read', 'account.read'],
        path: '/account',
        exportKey: 'account-balances',
      },
      {
        key: 'payments',
        permissions: ['report.read', 'payment.read'],
        path: '/account/payments',
        exportKey: 'payments',
      },
      {
        key: 'cheques',
        permissions: ['report.read', 'payment.read'],
        path: '/account/cheques',
        exportKey: 'cheques',
      },
    ],
  },
  {
    key: 'stock',
    items: [
      {
        key: 'materials',
        permissions: ['report.read', 'stock.read'],
        path: '/stock/materials',
        exportKey: 'materials',
      },
      {
        key: 'movements',
        permissions: ['report.read', 'stock.read'],
        path: '/stock/movements',
        exportKey: 'stock-movements',
      },
      {
        key: 'parts',
        permissions: ['report.read', 'stock.read'],
        path: '/reports/parts-usage',
        exportKey: 'parts-usage',
      },
      { key: 'value', permissions: ['report.read', 'stock.view_cost'], path: '/reports/stock-value' },
    ],
  },
  {
    key: 'staff',
    items: [
      {
        key: 'timesheet',
        permissions: ['report.read', 'attendance.read'],
        path: '/staff/timesheets',
        exportKey: 'attendance-summary',
      },
      {
        key: 'advances',
        permissions: ['report.read', 'advance.manage'],
        path: '/staff/advances',
        exportKey: 'advances',
      },
      {
        key: 'expenses',
        permissions: ['report.read', 'expense.approve'],
        path: '/staff/expenses',
        exportKey: 'expenses',
      },
      {
        key: 'assets',
        permissions: ['report.read', 'asset.read'],
        path: '/staff/assets',
        exportKey: 'assets',
      },
      {
        key: 'leaves',
        permissions: ['report.read', 'leave.read'],
        path: '/staff/leave',
        exportKey: 'leaves',
      },
      { key: 'performance', permissions: ['report.read', 'performance.read'], path: '/staff/performance' },
    ],
  },
  {
    key: 'profit',
    items: [{ key: 'profit', permissions: ['report.profit'], path: '/reports/profit', exportKey: 'profit' }],
  },
  {
    key: 'downloads',
    items: [{ key: 'history', permissions: ['report.audit_exports'], path: '/reports/downloads' }],
  },
];

/** Kişinin görebildiği rapor menüsü (yetkisi olmayan başlık hiç çıkmaz). */
export function visibleReportCatalog(has: (p: Permission) => boolean): ReportCatalogGroup[] {
  return REPORT_CATALOG.map((g) => ({ ...g, items: g.items.filter((i) => i.permissions.every(has)) })).filter(
    (g) => g.items.length,
  );
}
