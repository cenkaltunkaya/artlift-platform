import type { z } from 'zod';
import {
  advanceListSchema,
  assetListSchema,
  balanceListSchema,
  chequeListSchema,
  contractListSchema,
  expenseListSchema,
  faultDurationsSchema,
  faultListSchema,
  faultStatsSchema,
  inspectionListSchema,
  labelOverviewSchema,
  leaveListSchema,
  maintenanceListSchema,
  maintenanceRevenueSchema,
  materialListSchema,
  monthQuerySchema,
  movementListSchema,
  partsUsageSchema,
  paymentListSchema,
  profitQuerySchema,
  quoteConversionSchema,
  quoteListSchema,
  quoteTrackingSchema,
  repeatFaultsSchema,
  workOrderListSchema,
  auditListSchema,
  type AuditListQuery,
  type Permission,
  type ReportExportKey,
} from '@artlift/shared';
import type { AuthContext } from '../common/request.js';
import type { XlsxCell } from '../common/xlsx.js';
import type { FaultService } from '../faults/fault.service.js';
import type { FaultStatsService } from '../faults/fault-stats.service.js';
import type { MaintenanceService } from '../maintenance/maintenance.service.js';
import type { QuoteService } from '../quotes/quote.service.js';
import type { ContractService } from '../contracts/contract.service.js';
import type { WorkOrderService } from '../work-orders/work-order.service.js';
import type { InspectionService } from '../inspections/inspection.service.js';
import type { AccountService } from '../account/account.service.js';
import type { PaymentService } from '../account/payment.service.js';
import type { MaterialsService } from '../stock/materials.service.js';
import type { StockService } from '../stock/stock.service.js';
import type { AttendanceService } from '../staff/attendance.service.js';
import type { StaffAccountService } from '../staff/staff-account.service.js';
import type { ExpenseService } from '../staff/expense.service.js';
import type { AssetService } from '../staff/asset.service.js';
import type { LeaveService } from '../staff/leave.service.js';
import type { PrismaService } from '../db/prisma.service.js';
import type { AnalyticsService } from './analytics.service.js';
import type { ProfitService } from './profit.service.js';
import { PROFIT_PERMISSIONS } from './profit.service.js';
import { D, fullName, label, t } from './report-common.js';
import { tr } from '../messaging/texts.js';
import { auditPage, auditRecordNumber } from '../audit/audit-query.js';

/** Dışa aktarmada kullanılan servisler (ReportExportService enjekte eder). */
export interface ExportServices {
  prisma: PrismaService;
  faults: FaultService;
  faultStats: FaultStatsService;
  maintenance: MaintenanceService;
  quotes: QuoteService;
  contracts: ContractService;
  workOrders: WorkOrderService;
  inspections: InspectionService;
  account: AccountService;
  payments: PaymentService;
  materials: MaterialsService;
  stock: StockService;
  attendance: AttendanceService;
  advances: StaffAccountService;
  expenses: ExpenseService;
  assets: AssetService;
  leaves: LeaveService;
  analytics: AnalyticsService;
  profit: ProfitService;
}

export interface ExportContext {
  auth: AuthContext;
  locale: string;
  svc: ExportServices;
}

/**
 * Sütun. `cost`: bu izin yoksa sütun dosyada HİÇ yoktur (başlık dahil) — değer de zaten satır görünüm fonksiyonundan
 * gelir (maliyet yetkisi olmayan isteğe görünüm bu alanı koymaz); iki kat koruma. `contact`: müşteri/kişi telefonu
 * ve e-postası, yalnız `report.export_contact` ile.
 */
export interface Column<R> {
  key: string;
  value: (r: R, ctx: ExportContext) => XlsxCell;
  width?: number;
  cost?: Permission;
  contact?: true;
}

export interface ExportDef<R = unknown> {
  key: ReportExportKey;
  /** Liste/rapor uç noktasının modül izinleri (report.export ayrıca gerekir). */
  permissions: readonly Permission[];
  /** Liste uç noktasının süzgeç şeması (aynı parametreler; sayfalama alanları yok sayılır). */
  schema: z.ZodType;
  /** Satırlar (en fazla `max + 1`: fazlası "çok büyük" demektir). */
  rows: (ctx: ExportContext, q: never, max: number) => Promise<R[]>;
  columns: Column<R>[];
  /** Kişi adı vb. kişisel veri içerir mi (telefon/e-posta dışında). */
  personal: boolean;
  /** Süzgece göre farklı başlık/dosya adı (ör. kritik altı malzemeler → "Sipariş listesi"). */
  titleKey?: (shown: Record<string, unknown>) => string | undefined;
  /** Bilgi sayfasında süzgeç değerinin çeviri grubu (ör. tab: cancelled → "İptal edilenler"). */
  filterValues?: Record<string, string>;
}

const def = <R, Q>(
  d: Omit<ExportDef<R>, 'rows'> & { rows: (ctx: ExportContext, q: Q, max: number) => Promise<R[]> },
): ExportDef<R> => d as unknown as ExportDef<R>;

/** İmleçli liste uç noktasını sayfa sayfa tamamen okur (aynı fonksiyon → ekranla aynı satırlar). */
export async function allPages<T>(
  max: number,
  fetch: (cursor?: string) => Promise<{ items: T[]; nextCursor: string | null }>,
): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  do {
    const page = await fetch(cursor);
    out.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor && out.length <= max);
  return out;
}
const PAGE = 200;

// ---------- hücre yardımcıları
const s = (v: string | number | null | undefined): XlsxCell =>
  v === null || v === undefined ? null : String(v);
const n = (v: string | number | null | undefined): XlsxCell =>
  v === null || v === undefined || v === '' ? null : { n: String(v) };
const m = (v: string | null | undefined): XlsxCell => (v === null || v === undefined ? null : { m: v });
const d = (v: string | null | undefined): XlsxCell => (v ? { d: v } : null);
const dt = (v: Date | string | null | undefined): XlsxCell => (v ? { dt: new Date(v) } : null);
const yes = (ctx: ExportContext, v: boolean | null | undefined): XlsxCell =>
  v === null || v === undefined ? null : t(ctx.locale, v ? 'common.yes' : 'common.no');
const lbl = (prefix: string) => (ctx: ExportContext, v: string | null | undefined) =>
  label(ctx.locale, prefix, v);
const hours = (minutes: number | null | undefined): XlsxCell =>
  minutes === null || minutes === undefined
    ? null
    : { n: D(minutes).dividedBy(60).toDecimalPlaces(2).toFixed(2) };
const rate = (v: number | null | undefined): XlsxCell =>
  v === null || v === undefined ? null : { n: String(v) };
const pctOf = (v: number | null | undefined): XlsxCell =>
  v === null || v === undefined ? null : { n: String(Math.round(v * 1000) / 10) };

type Item<F extends (...a: never[]) => Promise<unknown>> =
  Awaited<ReturnType<F>> extends { items: (infer I)[] }
    ? I
    : Awaited<ReturnType<F>> extends (infer I)[]
      ? I
      : never;

// ---------- tanımlar

const faults = def<Item<FaultService['list']>, z.output<typeof faultListSchema>>({
  key: 'faults',
  permissions: ['fault.read'],
  schema: faultListSchema,
  personal: true,
  rows: (c, q, max) => allPages(max, (cursor) => c.svc.faults.list(c.auth, { ...q, limit: PAGE, cursor })),
  columns: [
    { key: 'number', value: (r) => s(r.number) },
    { key: 'openedAt', value: (r) => dt(r.createdAt), width: 17 },
    { key: 'status', value: (r, c) => lbl('faults.status')(c, r.status) },
    { key: 'trapped', value: (r, c) => yes(c, r.trapped) },
    { key: 'elevatorCode', value: (r) => s(r.elevator.code) },
    { key: 'elevator', value: (r) => s(r.elevator.name) },
    { key: 'building', value: (r) => s(r.elevator.building.name), width: 24 },
    { key: 'region', value: (r) => s(r.elevator.building.region) },
    { key: 'customer', value: (r) => s(r.elevator.building.customer.name), width: 24 },
    { key: 'technician', value: (r) => s(fullName(r.assignee)) },
    { key: 'assignedAt', value: (r) => dt(r.assignedAt), width: 17 },
    { key: 'arrivedAt', value: (r) => dt(r.arrivedAt), width: 17 },
    { key: 'resolvedAt', value: (r) => dt(r.resolvedAt), width: 17 },
    { key: 'cause', value: (r, c) => lbl('faults.cause')(c, r.cause) },
    { key: 'runState', value: (r, c) => lbl('faults.runState')(c, r.runState) },
    { key: 'outOfHours', value: (r, c) => yes(c, r.outOfHours) },
    { key: 'awaitingParts', value: (r, c) => yes(c, r.awaitingParts) },
    { key: 'description', value: (r) => s(r.description), width: 40 },
    { key: 'reporterName', value: (r) => s(r.reporterName) },
    { key: 'reporterPhone', value: (r) => s(r.reporterPhone), contact: true },
  ],
});

type StatsRow = Item<FaultStatsService['list']> & { elevatorCount?: number };
const faultStats = def<StatsRow, z.output<typeof faultStatsSchema>>({
  key: 'fault-stats',
  permissions: ['fault.read'],
  schema: faultStatsSchema,
  personal: true,
  rows: async (c, q, max) => {
    const out: StatsRow[] = [];
    for (let offset = 0; ; offset += 500) {
      const page = await c.svc.faultStats.list(c.auth, { ...q, offset, limit: 500 });
      out.push(...(page.items as StatsRow[]));
      if (offset + 500 >= page.count || out.length > max) break;
    }
    return out;
  },
  columns: [
    { key: 'rank', value: (r) => n(r.rank) },
    { key: 'elevatorCode', value: (r) => s('elevator' in r ? r.elevator.code : null) },
    { key: 'elevator', value: (r) => s('elevator' in r ? r.elevator.name : null) },
    { key: 'building', value: (r) => s(r.building.name), width: 24 },
    { key: 'elevatorCount', value: (r) => n('elevatorCount' in r ? r.elevatorCount : null) },
    { key: 'customer', value: (r) => s(r.customer.name), width: 24 },
    { key: 'region', value: (r) => s(r.region) },
    { key: 'totalFaults', value: (r) => n(r.total) },
    { key: 'trapped', value: (r) => n(r.trapped) },
    { key: 'ordinary', value: (r) => n(r.ordinary) },
    { key: 'extraordinary', value: (r) => n(r.extraordinary) },
    { key: 'userError', value: (r) => n(r.userError) },
    { key: 'openFaults', value: (r) => n(r.open) },
    { key: 'lastFaultAt', value: (r) => dt(r.lastFaultAt), width: 17 },
    {
      key: 'technician',
      value: (r) => s('maintenanceTechnician' in r ? fullName(r.maintenanceTechnician) : null),
    },
    { key: 'runState', value: (r, c) => ('runState' in r ? lbl('faults.runState')(c, r.runState) : null) },
  ],
});

const maintenance = def<Item<MaintenanceService['list']>, z.output<typeof maintenanceListSchema>>({
  key: 'maintenance',
  permissions: ['maintenance.read'],
  schema: maintenanceListSchema,
  personal: true,
  rows: (c, q, max) =>
    allPages(max, async (cursor) => c.svc.maintenance.list(c.auth, { ...q, limit: PAGE, cursor })),
  columns: [
    { key: 'number', value: (r) => s(r.number) },
    { key: 'period', value: (r) => s(r.period) },
    { key: 'status', value: (r, c) => lbl('maintenance.status')(c, r.skippedAt ? 'SKIPPED' : r.status) },
    { key: 'elevatorCode', value: (r) => s(r.elevator.code) },
    { key: 'elevator', value: (r) => s(r.elevator.name) },
    { key: 'building', value: (r) => s(r.elevator.building.name), width: 24 },
    { key: 'region', value: (r) => s(r.elevator.building.region) },
    { key: 'customer', value: (r) => s(r.elevator.building.customer.name), width: 24 },
    { key: 'technician', value: (r) => s(fullName(r.performedBy ?? r.elevator.maintenanceTechnician)) },
    { key: 'startedAt', value: (r) => dt(r.startedAt), width: 17 },
    { key: 'completedAt', value: (r) => dt(r.completedAt), width: 17 },
    { key: 'signed', value: (r, c) => (r.status === 'COMPLETED' ? yes(c, r.signed) : null) },
    { key: 'qrSkipped', value: (r, c) => (r.startMethod ? yes(c, r.startMethod === 'MANUAL') : null) },
    {
      key: 'far',
      value: (r, c) =>
        r.locationStatus ? yes(c, r.locationStatus === 'FAR' || r.locationStatus === 'MISSING') : null,
    },
    { key: 'distanceM', value: (r) => n(r.distanceM) },
    { key: 'faultCount', value: (r) => n(r.faultCount) },
  ],
});

const quotes = def<Item<QuoteService['list']>, z.output<typeof quoteListSchema>>({
  key: 'quotes',
  permissions: ['quote.read'],
  schema: quoteListSchema,
  personal: true,
  rows: (c, q, max) => allPages(max, (cursor) => c.svc.quotes.list(c.auth, { ...q, limit: PAGE, cursor })),
  columns: [
    { key: 'number', value: (r) => s(r.displayNumber) },
    { key: 'type', value: (r, c) => lbl('quotes.type')(c, r.type) },
    { key: 'status', value: (r, c) => lbl('quotes.status')(c, r.status) },
    { key: 'customer', value: (r) => s(r.customer.name), width: 24 },
    { key: 'building', value: (r) => s(r.building?.name), width: 24 },
    { key: 'title', value: (r) => s(r.title), width: 30 },
    { key: 'net', value: (r) => m(r.netTotal) },
    { key: 'vat', value: (r) => m(r.vatTotal) },
    { key: 'grandTotal', value: (r) => m(r.grandTotal) },
    { key: 'validUntil', value: (r) => d(r.validUntil) },
    { key: 'sentAt', value: (r) => dt(r.sentAt), width: 17 },
    { key: 'daysWaiting', value: (r) => n(r.daysWaiting) },
    { key: 'decidedAt', value: (r) => dt(r.decidedAt), width: 17 },
    { key: 'createdBy', value: (r) => s(fullName(r.createdBy)) },
    { key: 'costTotal', value: (r) => m('costTotal' in r ? r.costTotal : null), cost: 'quote.view_cost' },
    { key: 'profit', value: (r) => m('profit' in r ? r.profit : null), cost: 'quote.view_cost' },
  ],
});

/** Teklif takip (24.12.2026): ekrandaki satırlar ve sütunlar; maliyet/kâr sütunu tanımlı değil (ayrı DTO). */
const quoteTracking = def<Item<QuoteService['tracking']>, z.output<typeof quoteTrackingSchema>>({
  key: 'quote-tracking',
  permissions: ['quote.read'],
  schema: quoteTrackingSchema,
  personal: false,
  filterValues: { tab: 'quotes.tracking.tab', sort: 'quotes.tracking.sortBy', type: 'quotes.type' },
  rows: (c, q, max) => allPages(max, (cursor) => c.svc.quotes.tracking(c.auth, { ...q, limit: PAGE, cursor })),
  columns: [
    { key: 'customer', value: (r) => s(r.customer.name), width: 26 },
    { key: 'building', value: (r) => s(r.building?.name), width: 22 },
    { key: 'quoteDate', value: (r) => dt(r.createdAt), width: 17 },
    { key: 'type', value: (r, c) => lbl('quotes.type')(c, r.type) },
    { key: 'elevatorCount', value: (r) => n(r.elevators.count || null) },
    { key: 'stops', value: (r) => s(r.elevators.stops.join('/') || null) },
    { key: 'capacityKg', value: (r) => s(r.elevators.capacities.join('/') || null) },
    { key: 'number', value: (r) => s(r.displayNumber) },
    { key: 'grandTotal', value: (r) => m(r.totals.grandTotal) },
    { key: 'status', value: (r, c) => lbl('quotes.status')(c, r.status) },
    { key: 'sentAt', value: (r) => dt(r.sentAt), width: 17 },
    { key: 'redLabelDeadline', value: (r) => d(r.redLabel?.fixDeadline ?? null) },
    { key: 'reason', value: (r) => s(r.rejectReason || r.cancelReason || null), width: 30 },
  ],
});

const contracts = def<Item<ContractService['list']>, z.output<typeof contractListSchema>>({
  key: 'contracts',
  permissions: ['contract.read'],
  schema: contractListSchema,
  personal: false,
  rows: (c, q, max) => allPages(max, (cursor) => c.svc.contracts.list(c.auth, { ...q, limit: PAGE, cursor })),
  columns: [
    { key: 'number', value: (r) => s(r.number) },
    { key: 'status', value: (r, c) => lbl('contracts.status')(c, r.status) },
    { key: 'source', value: (r, c) => lbl('contracts.source')(c, r.source) },
    { key: 'customer', value: (r) => s(r.customer.name), width: 24 },
    { key: 'startDate', value: (r) => d(r.startDate) },
    { key: 'endDate', value: (r) => d(r.endDate) },
    { key: 'autoRenew', value: (r, c) => yes(c, r.autoRenew) },
    { key: 'daysToEnd', value: (r) => n(r.daysToEnd) },
    { key: 'elevatorCount', value: (r) => n(r.elevatorCount) },
    { key: 'monthlyTotal', value: (r) => m(r.monthlyTotal) },
  ],
});

const workOrders = def<Item<WorkOrderService['list']>, z.output<typeof workOrderListSchema>>({
  key: 'work-orders',
  permissions: ['workorder.read'],
  schema: workOrderListSchema,
  personal: true,
  rows: (c, q, max) =>
    allPages(max, (cursor) => c.svc.workOrders.list(c.auth, { ...q, limit: PAGE, cursor })),
  columns: [
    { key: 'number', value: (r) => s(r.number) },
    { key: 'type', value: (r, c) => lbl('workOrders.type')(c, r.type) },
    { key: 'status', value: (r, c) => lbl('workOrders.status')(c, r.status) },
    { key: 'holdReason', value: (r, c) => lbl('workOrders.hold')(c, r.holdReason) },
    { key: 'title', value: (r) => s(r.title), width: 30 },
    { key: 'customer', value: (r) => s(r.customer.name), width: 24 },
    { key: 'building', value: (r) => s(r.building.name), width: 24 },
    { key: 'responsible', value: (r) => s(fullName(r.responsible)) },
    { key: 'plannedStart', value: (r) => d(r.plannedStart) },
    { key: 'plannedEnd', value: (r) => d(r.plannedEnd) },
    { key: 'overdue', value: (r, c) => yes(c, r.overdue) },
    { key: 'daysOverdue', value: (r) => n(r.daysOverdue) },
    { key: 'startedAt', value: (r) => dt(r.startedAt), width: 17 },
    { key: 'completedAt', value: (r) => dt(r.completedAt), width: 17 },
    { key: 'deliveredAt', value: (r) => dt(r.deliveredAt), width: 17 },
    { key: 'quote', value: (r) => s(r.quote?.number) },
    {
      key: 'quoteNet',
      value: (r) => m('quoteNetTotal' in r ? r.quoteNetTotal : null),
      cost: 'workorder.view_cost',
    },
  ],
});

const inspections = def<Item<InspectionService['list']>, z.output<typeof inspectionListSchema>>({
  key: 'inspections',
  permissions: ['inspection.read'],
  schema: inspectionListSchema,
  personal: false,
  rows: (c, q, max) =>
    allPages(max, (cursor) => c.svc.inspections.list(c.auth, { ...q, limit: PAGE, cursor })),
  columns: [
    { key: 'number', value: (r) => s(r.number) },
    { key: 'kind', value: (r, c) => lbl('inspections.kind')(c, r.kind) },
    { key: 'status', value: (r, c) => lbl('inspections.status')(c, r.status) },
    { key: 'inspectedOn', value: (r) => d(r.inspectedOn) },
    { key: 'body', value: (r) => s(r.bodyName) },
    { key: 'labelColor', value: (r, c) => lbl('inspections.labelColor')(c, r.labelColor) },
    { key: 'validUntil', value: (r) => d(r.validUntil) },
    { key: 'fixDeadline', value: (r) => d(r.fixDeadline) },
    { key: 'elevatorCode', value: (r) => s(r.elevator.code) },
    { key: 'elevator', value: (r) => s(r.elevator.name) },
    { key: 'building', value: (r) => s(r.building.name), width: 24 },
    { key: 'customer', value: (r) => s(r.customer.name), width: 24 },
    { key: 'defects', value: (r) => n(r.defectCount) },
    { key: 'openDefects', value: (r) => n(r.openDefects) },
  ],
});

const labels = def<Item<InspectionService['overview']>, z.output<typeof labelOverviewSchema>>({
  key: 'labels',
  permissions: ['inspection.read'],
  schema: labelOverviewSchema,
  personal: true,
  rows: (c, q, max) =>
    allPages(max, (cursor) => c.svc.inspections.overview(c.auth, { ...q, limit: 500, cursor })),
  columns: [
    { key: 'elevatorCode', value: (r) => s(r.elevator.code) },
    { key: 'elevator', value: (r) => s(r.elevator.name) },
    { key: 'building', value: (r) => s(r.building.name), width: 24 },
    { key: 'customer', value: (r) => s(r.customer.name), width: 24 },
    { key: 'labelColor', value: (r, c) => lbl('inspections.labelColor')(c, r.elevator.labelColor) },
    { key: 'labelValidUntil', value: (r) => d(r.elevator.labelValidUntil) },
    { key: 'labelStatus', value: (r, c) => lbl('inspections.labelStatus')(c, r.elevator.labelStatus) },
    { key: 'daysLeft', value: (r) => n(r.elevator.daysLeft) },
    { key: 'technician', value: (r) => s(fullName(r.maintenanceTechnician)) },
    { key: 'lastInspection', value: (r) => s(r.lastInspection?.number) },
    { key: 'awaitingFollowUp', value: (r, c) => yes(c, r.awaitingFollowUp) },
    { key: 'fixDeadline', value: (r) => d(r.fixDeadline) },
    { key: 'nextAppointment', value: (r) => d(r.nextAppointment?.plannedOn) },
  ],
});

type BalanceRow = Item<AccountService['balances']> & {
  contact?: { phone: string | null; email: string | null };
};
const accountBalances = def<BalanceRow, z.output<typeof balanceListSchema>>({
  key: 'account-balances',
  permissions: ['account.read'],
  schema: balanceListSchema,
  personal: true,
  rows: async (c, q, max) => {
    const rows: BalanceRow[] = await allPages(max, (cursor) =>
      c.svc.account.balances(c.auth, { ...q, limit: PAGE, cursor }),
    );
    // Telefon/e-posta yalnız yetkiliye: izin yoksa sorgu bile yapılmaz.
    if (c.auth.permissions.has('report.export_contact') && rows.length) {
      const ids = rows.map((r) => r.customer.id);
      const contacts = await c.svc.prisma.tx(c.auth.tenantId, (tx) =>
        tx.customer.findMany({ where: { id: { in: ids } }, select: { id: true, phone: true, email: true } }),
      );
      const map = new Map(contacts.map((x) => [x.id, x]));
      for (const r of rows)
        r.contact = {
          phone: map.get(r.customer.id)?.phone ?? null,
          email: map.get(r.customer.id)?.email ?? null,
        };
    }
    return rows;
  },
  columns: [
    { key: 'customerCode', value: (r) => s(r.customer.code) },
    { key: 'customer', value: (r) => s(r.customer.name), width: 30 },
    { key: 'balance', value: (r) => m(r.balance) },
    { key: 'aging0_30', value: (r) => m(r.aging.d0_30 ?? null) },
    { key: 'aging31_60', value: (r) => m(r.aging.d31_60 ?? null) },
    { key: 'aging61_90', value: (r) => m(r.aging.d61_90 ?? null) },
    { key: 'aging90', value: (r) => m(r.aging.d90_plus ?? null) },
    { key: 'lastPaymentOn', value: (r) => d(r.lastPaymentOn) },
    { key: 'phone', value: (r) => s(r.contact?.phone), contact: true },
    { key: 'email', value: (r) => s(r.contact?.email), contact: true, width: 26 },
  ],
});

const payments = def<Item<PaymentService['list']>, z.output<typeof paymentListSchema>>({
  key: 'payments',
  permissions: ['payment.read'],
  schema: paymentListSchema,
  personal: true,
  rows: (c, q, max) => allPages(max, (cursor) => c.svc.payments.list(c.auth, { ...q, limit: PAGE, cursor })),
  columns: [
    { key: 'number', value: (r) => s(r.number) },
    { key: 'paidOn', value: (r) => d(r.paidOn) },
    { key: 'customer', value: (r) => s(r.customer.name), width: 26 },
    { key: 'amount', value: (r) => m(r.amount) },
    { key: 'method', value: (r, c) => lbl('account.method')(c, r.method) },
    { key: 'cashAccount', value: (r) => s('cashAccount' in r ? r.cashAccount.name : null) },
    { key: 'payerName', value: (r) => s('payerName' in r ? r.payerName : null) },
    { key: 'collectedBy', value: (r) => s('collectedBy' in r ? fullName(r.collectedBy) : null) },
    { key: 'source', value: (r, c) => lbl('account.source')(c, 'source' in r ? r.source : null) },
    {
      key: 'status',
      value: (r, c) => t(c.locale, `reports.paymentStatus.${'status' in r ? r.status : 'ACTIVE'}`),
    },
    { key: 'undelivered', value: (r, c) => yes(c, 'undelivered' in r ? r.undelivered : null) },
    { key: 'daysAtStaff', value: (r) => n('daysAtStaff' in r ? r.daysAtStaff : null) },
    { key: 'chequeNo', value: (r) => s(r.cheque?.chequeNo) },
    { key: 'chequeDue', value: (r) => d(r.cheque?.dueOn) },
  ],
});

const cheques = def<Item<PaymentService['cheques']>, z.output<typeof chequeListSchema>>({
  key: 'cheques',
  permissions: ['payment.read'],
  schema: chequeListSchema,
  personal: true,
  rows: (c, q, max) =>
    allPages(max, (cursor) => c.svc.payments.cheques(c.auth, { ...q, limit: PAGE, cursor })),
  columns: [
    { key: 'chequeNo', value: (r) => s(r.chequeNo) },
    { key: 'bank', value: (r) => s(r.bank) },
    { key: 'drawer', value: (r) => s(r.drawer) },
    { key: 'chequeDue', value: (r) => d(r.dueOn) },
    { key: 'daysToDue', value: (r) => n(r.daysToDue) },
    { key: 'status', value: (r, c) => lbl('account.chequeStatus')(c, r.status) },
    { key: 'number', value: (r) => s(r.payment.number) },
    { key: 'customer', value: (r) => s(r.payment.customer.name), width: 26 },
    { key: 'amount', value: (r) => m(r.payment.amount) },
  ],
});

const materials = def<Item<MaterialsService['list']>, z.output<typeof materialListSchema>>({
  key: 'materials',
  permissions: ['stock.read'],
  schema: materialListSchema,
  personal: false,
  titleKey: (f) => (f.belowCritical === true || f.belowCritical === 'true' ? 'reports.exports.materialsOrder' : undefined),
  rows: (c, q, max) => allPages(max, (cursor) => c.svc.materials.list(c.auth, { ...q, limit: PAGE, cursor })),
  columns: [
    { key: 'materialCode', value: (r) => s(r.code) },
    { key: 'material', value: (r) => s(r.name), width: 30 },
    { key: 'category', value: (r) => s(r.category) },
    { key: 'unit', value: (r, c) => lbl('stock.unit')(c, r.unit) },
    { key: 'brand', value: (r) => s(r.brand) },
    { key: 'quantity', value: (r) => n(r.totalQuantity) },
    { key: 'criticalLevel', value: (r) => n(r.criticalLevel) },
    { key: 'belowCritical', value: (r, c) => yes(c, r.belowCritical) },
    // Sipariş listesi (kritik altı süzgeciyle): depolardaki miktar, eksik, sipariş önerisi, tedarikçi ve raf yeri.
    { key: 'inDepots', value: (r) => n(r.centralQuantity) },
    { key: 'shortage', value: (r) => n(r.shortage) },
    { key: 'onOrder', value: (r) => n(r.onOrderQuantity) },
    { key: 'orderQuantity', value: (r) => n(r.orderQuantity) },
    { key: 'defaultSupplier', value: (r) => s(r.defaultSupplier), width: 24 },
    { key: 'shelfLocation', value: (r) => s(r.shelfLocation) },
    { key: 'lastSupplier', value: (r) => s(r.lastPurchase?.supplier ?? null), width: 24 },
    { key: 'lastPurchaseAt', value: (r) => dt(r.lastPurchase?.at ?? null), width: 17 },
    {
      key: 'lastPurchaseCost',
      value: (r) => m(r.lastPurchase && 'unitCost' in r.lastPurchase ? r.lastPurchase.unitCost : null),
      cost: 'stock.view_cost',
    },
    { key: 'salePrice', value: (r) => m(r.salePrice) },
    {
      key: 'purchasePrice',
      value: (r) => m('purchasePrice' in r ? r.purchasePrice : null),
      cost: 'stock.view_cost',
    },
    { key: 'stockValue', value: (r) => m('stockValue' in r ? r.stockValue : null), cost: 'stock.view_cost' },
  ],
});

type MovementLine = {
  movement: Item<StockService['list']>;
  line: Item<StockService['list']>['lines'][number];
};
const stockMovements = def<MovementLine, z.output<typeof movementListSchema>>({
  key: 'stock-movements',
  permissions: ['stock.read'],
  schema: movementListSchema,
  personal: true,
  rows: async (c, q, max) =>
    (await allPages(max, (cursor) => c.svc.stock.list(c.auth, { ...q, limit: PAGE, cursor }))).flatMap((mv) =>
      mv.lines.map((line) => ({ movement: mv, line })),
    ),
  columns: [
    { key: 'number', value: (r) => s(r.movement.number) },
    { key: 'date', value: (r) => dt(r.movement.createdAt), width: 17 },
    { key: 'movementType', value: (r, c) => lbl('stock.movementType')(c, r.movement.type) },
    {
      key: 'depot',
      value: (r) =>
        s(
          [r.movement.sourceDepot, r.movement.targetDepot].find((x) => x?.id === r.line.depotId)?.name ??
            null,
        ),
    },
    { key: 'materialCode', value: (r) => s(r.line.material.code) },
    { key: 'material', value: (r) => s(r.line.material.name), width: 30 },
    { key: 'quantity', value: (r) => n(r.line.quantity) },
    { key: 'reference', value: (r) => s(r.movement.ref?.number ?? null) },
    { key: 'reason', value: (r) => s(r.movement.reason), width: 30 },
    { key: 'createdBy', value: (r) => s(fullName(r.movement.createdBy)) },
    {
      key: 'unitCost',
      value: (r) => m('unitCost' in r.line ? (r.line as { unitCost: string | null }).unitCost : null),
      cost: 'stock.view_cost',
    },
  ],
});

type SummaryRow = Awaited<ReturnType<AttendanceService['summary']>>['items'][number];
const attendanceSummary = def<SummaryRow, z.output<typeof monthQuerySchema>>({
  key: 'attendance-summary',
  permissions: ['attendance.read'],
  schema: monthQuerySchema,
  personal: true,
  rows: async (c, q) => (await c.svc.attendance.summary(c.auth, q.month)).items,
  columns: [
    { key: 'person', value: (r) => s(fullName(r.user)), width: 24 },
    { key: 'locked', value: (r, c) => yes(c, r.locked) },
    { key: 'workedHours', value: (r) => hours(r.summary.workedMinutes) },
    { key: 'normalHours', value: (r) => hours(r.summary.normalMinutes) },
    { key: 'overtimeHours', value: (r) => hours(r.summary.overtimeMinutes) },
    { key: 'closedDayHours', value: (r) => hours(r.summary.closedDayMinutes) },
    { key: 'holidayHours', value: (r) => hours(r.summary.holidayMinutes) },
    { key: 'calloutHours', value: (r) => hours(r.summary.calloutMinutes) },
    { key: 'leaveDays', value: (r) => n(r.summary.leaveDays) },
    { key: 'daysOver', value: (r) => n(r.summary.daysOver) },
    { key: 'warnings', value: (r) => n(r.warnings.length) },
  ],
});

const advances = def<Item<StaffAccountService['list']>, z.output<typeof advanceListSchema>>({
  key: 'advances',
  permissions: ['advance.manage'],
  schema: advanceListSchema,
  personal: true,
  rows: (c, q) => c.svc.advances.list(c.auth, { ...q, limit: 500 }),
  columns: [
    { key: 'number', value: (r) => s(r.number) },
    { key: 'person', value: (r) => s(fullName(r.user)), width: 24 },
    { key: 'amount', value: (r) => m(r.amount) },
    { key: 'status', value: (r, c) => lbl('hr.advanceStatus')(c, r.status) },
    { key: 'installments', value: (r) => n(r.installments) },
    { key: 'paidOn', value: (r) => d(r.paidOn) },
    { key: 'firstDeductionMonth', value: (r) => s(r.firstDeductionMonth) },
    { key: 'outstanding', value: (r) => m(r.outstanding) },
    { key: 'reason', value: (r) => s(r.reason), width: 30 },
    { key: 'createdAt', value: (r) => dt(r.createdAt), width: 17 },
  ],
});

const expenses = def<Item<ExpenseService['list']>, z.output<typeof expenseListSchema>>({
  key: 'expenses',
  permissions: ['expense.approve'],
  schema: expenseListSchema,
  personal: true,
  rows: async (c, q) => (await c.svc.expenses.list(c.auth, { ...q, limit: 500 })).items,
  columns: [
    { key: 'number', value: (r) => s(r.number) },
    { key: 'person', value: (r) => s(fullName(r.user)), width: 24 },
    { key: 'spentOn', value: (r) => d(r.spentOn) },
    { key: 'category', value: (r, c) => lbl('hr.expenseCategory')(c, r.category) },
    { key: 'amount', value: (r) => m(r.amount) },
    { key: 'vat', value: (r) => m(r.vatAmount) },
    { key: 'paymentSource', value: (r, c) => lbl('staff.paymentSource')(c, r.paymentSource) },
    { key: 'status', value: (r, c) => lbl('hr.expenseStatus')(c, r.status) },
    { key: 'noReceipt', value: (r, c) => yes(c, r.noReceipt) },
    { key: 'note', value: (r) => s(r.note), width: 30 },
  ],
});

const assets = def<Item<AssetService['list']>, z.output<typeof assetListSchema>>({
  key: 'assets',
  permissions: ['asset.read'],
  schema: assetListSchema,
  personal: true,
  rows: (c, q) => c.svc.assets.list(c.auth, q),
  columns: [
    { key: 'code', value: (r) => s(r.code) },
    { key: 'name', value: (r) => s(r.name), width: 26 },
    { key: 'assetType', value: (r, c) => lbl('staff.assetType')(c, r.type) },
    { key: 'serial', value: (r) => s(r.serial) },
    { key: 'plate', value: (r) => s(r.plate) },
    { key: 'status', value: (r, c) => lbl('hr.assetStatus')(c, r.status) },
    {
      key: 'holder',
      value: (r) =>
        s(
          r.current
            ? fullName((r.current as { user?: { firstName: string; lastName: string } | null }).user)
            : null,
        ),
    },
    { key: 'purchasedOn', value: (r) => d(r.purchasedOn) },
    { key: 'calibrationUntil', value: (r) => d(r.calibrationUntil) },
    { key: 'vehicleInspectionUntil', value: (r) => d(r.vehicleInspectionUntil) },
    { key: 'insuranceUntil', value: (r) => d(r.insuranceUntil) },
    { key: 'value', value: (r) => m('value' in r ? (r.value as string | null) : null), cost: 'asset.manage' },
  ],
});

const leaves = def<Item<LeaveService['list']>, z.output<typeof leaveListSchema>>({
  key: 'leaves',
  permissions: ['leave.read'],
  schema: leaveListSchema,
  personal: true,
  rows: (c, q) => c.svc.leaves.list(c.auth, { ...q, limit: 500 }),
  columns: [
    { key: 'number', value: (r) => s(r.number) },
    { key: 'person', value: (r) => s(fullName(r.user)), width: 24 },
    { key: 'leaveType', value: (r, c) => lbl('staff.leaveType')(c, r.type) },
    { key: 'startDate', value: (r) => d(r.startDate) },
    { key: 'endDate', value: (r) => d(r.endDate) },
    { key: 'days', value: (r) => n(r.days) },
    { key: 'status', value: (r, c) => lbl('hr.leaveStatus')(c, r.status) },
  ],
});

// ---------- Aşama 13 raporları

type DurationMonth = Awaited<ReturnType<AnalyticsService['faultDurations']>>['months'][number];
const faultDurations = def<DurationMonth, z.output<typeof faultDurationsSchema>>({
  key: 'fault-durations',
  permissions: ['fault.read'],
  schema: faultDurationsSchema,
  personal: false,
  rows: async (c, q) => (await c.svc.analytics.faultDurations(c.auth, q)).months,
  columns: [
    { key: 'month', value: (r) => s(r.month) },
    { key: 'faultCount', value: (r) => n(r.count) },
    { key: 'trapped', value: (r) => n(r.trapped) },
    { key: 'outOfHours', value: (r) => n(r.outOfHours) },
    { key: 'claimAvg', value: (r) => n(r.claim.avg) },
    { key: 'claimMedian', value: (r) => n(r.claim.median) },
    { key: 'arrivalAvg', value: (r) => n(r.arrival.avg) },
    { key: 'arrivalMedian', value: (r) => n(r.arrival.median) },
    { key: 'arrivalInHoursAvg', value: (r) => n(r.arrivalInHours.avg) },
    { key: 'arrivalOutOfHoursAvg', value: (r) => n(r.arrivalOutOfHours.avg) },
    { key: 'arrivalTrappedAvg', value: (r) => n(r.arrivalTrapped.avg) },
    { key: 'arrivalTrappedMedian', value: (r) => n(r.arrivalTrapped.median) },
    { key: 'resolutionAvg', value: (r) => n(r.resolution.avg) },
    { key: 'resolutionMedian', value: (r) => n(r.resolution.median) },
    { key: 'lateSync', value: (r) => n(r.lateSync) },
  ],
});

type PartsRow = Awaited<ReturnType<AnalyticsService['partsUsage']>>['items'][number];
const partsUsage = def<PartsRow, z.output<typeof partsUsageSchema>>({
  key: 'parts-usage',
  permissions: ['stock.read'],
  schema: partsUsageSchema,
  personal: false,
  rows: async (c, q) => (await c.svc.analytics.partsUsage(c.auth, q)).items,
  columns: [
    { key: 'rank', value: (r) => n(r.rank) },
    { key: 'materialCode', value: (r) => s(r.material.code) },
    { key: 'material', value: (r) => s(r.material.name), width: 30 },
    { key: 'unit', value: (r, c) => lbl('stock.unit')(c, r.material.unit) },
    { key: 'quantity', value: (r) => n(r.quantity) },
    { key: 'uses', value: (r) => n(r.uses) },
    { key: 'faultCount', value: (r) => n(r.faults) },
    { key: 'amount', value: (r) => m('amount' in r ? (r.amount as string) : null), cost: 'stock.view_cost' },
    {
      key: 'estimated',
      value: (r, c) => yes(c, 'estimated' in r ? (r.estimated as boolean) : null),
      cost: 'stock.view_cost',
    },
    {
      key: 'costMissing',
      value: (r, c) => yes(c, 'costMissing' in r ? (r.costMissing as boolean) : null),
      cost: 'stock.view_cost',
    },
  ],
});

type RepeatRow = Awaited<ReturnType<AnalyticsService['repeatFaults']>>['items'][number];
const repeatFaultsDef = def<RepeatRow, z.output<typeof repeatFaultsSchema>>({
  key: 'repeat-faults',
  permissions: ['fault.read'],
  schema: repeatFaultsSchema,
  personal: true,
  rows: async (c, q) => (await c.svc.analytics.repeatFaults(c.auth, q)).items,
  columns: [
    { key: 'elevatorCode', value: (r) => s(r.elevator.code) },
    { key: 'elevator', value: (r) => s(r.elevator.name) },
    { key: 'building', value: (r) => s(r.building.name), width: 24 },
    { key: 'customer', value: (r) => s(r.customer.name), width: 24 },
    { key: 'region', value: (r) => s(r.region) },
    { key: 'technician', value: (r) => s(fullName(r.maintenanceTechnician)) },
    { key: 'closed', value: (r) => n(r.closed) },
    { key: 'repeated', value: (r) => n(r.repeated) },
    { key: 'ratePercent', value: (r) => rate(r.rate) },
    { key: 'faultNumbers', value: (r) => s(r.faults.map((f) => f.number).join(', ')), width: 30 },
  ],
});

type RevenueRow = Awaited<ReturnType<AnalyticsService['maintenanceRevenue']>>['items'][number];
const maintenanceRevenue = def<RevenueRow, z.output<typeof maintenanceRevenueSchema>>({
  key: 'maintenance-revenue',
  permissions: ['contract.read'],
  schema: maintenanceRevenueSchema,
  personal: false,
  rows: async (c, q) => (await c.svc.analytics.maintenanceRevenue(c.auth, q)).items,
  columns: [
    { key: 'customer', value: (r) => s(r.customer.name), width: 26 },
    { key: 'building', value: (r) => s(r.building.name), width: 24 },
    { key: 'elevatorCode', value: (r) => s(r.elevator.code) },
    { key: 'elevator', value: (r) => s(r.elevator.name) },
    { key: 'region', value: (r) => s(r.region) },
    { key: 'monthlyPrice', value: (r) => m(r.monthlyPrice) },
    {
      key: 'priceSource',
      value: (r, c) => (r.priceSource ? t(c.locale, `reports.priceSource.${r.priceSource}`) : null),
    },
    { key: 'contract', value: (r) => s(r.contract?.number) },
    { key: 'endDate', value: (r) => d(r.contract?.endDate) },
  ],
});

type ConversionRow = {
  dimension: string;
  name: string;
  sent: number;
  sentAmount: string;
  approved: number;
  approvedAmount: string;
  rejected: number;
  expired: number;
  pending: number;
  pendingAmount: string;
  conversion: number | null;
};
const quoteConversion = def<ConversionRow, z.output<typeof quoteConversionSchema>>({
  key: 'quote-conversion',
  permissions: ['quote.read'],
  schema: quoteConversionSchema,
  personal: true,
  rows: async (c, q) => {
    const r = await c.svc.analytics.quoteConversion(c.auth, q);
    return [
      { dimension: t(c.locale, 'reports.conversion.total'), name: '', ...r.total },
      ...r.byType.map((x) => ({
        dimension: t(c.locale, 'reports.conversion.byType'),
        name: label(c.locale, 'quotes.type', x.type),
        ...x,
      })),
      ...r.bySource.map((x) => ({
        dimension: t(c.locale, 'reports.conversion.bySource'),
        name: t(c.locale, `reports.quoteSource.${x.source}`),
        ...x,
      })),
      ...r.byCreator.map((x) => ({
        dimension: t(c.locale, 'reports.conversion.byCreator'),
        name: fullName(x.user),
        ...x,
      })),
    ];
  },
  columns: [
    { key: 'dimension', value: (r) => s(r.dimension) },
    { key: 'name', value: (r) => s(r.name), width: 24 },
    { key: 'sent', value: (r) => n(r.sent) },
    { key: 'sentAmount', value: (r) => m(r.sentAmount) },
    { key: 'approved', value: (r) => n(r.approved) },
    { key: 'approvedAmount', value: (r) => m(r.approvedAmount) },
    { key: 'rejected', value: (r) => n(r.rejected) },
    { key: 'expired', value: (r) => n(r.expired) },
    { key: 'pending', value: (r) => n(r.pending) },
    { key: 'pendingAmount', value: (r) => m(r.pendingAmount) },
    { key: 'conversionPercent', value: (r) => rate(r.conversion) },
  ],
});

type ProfitRow = Awaited<ReturnType<ProfitService['report']>>['items'][number];
const profit = def<ProfitRow, z.output<typeof profitQuerySchema>>({
  key: 'profit',
  permissions: [...PROFIT_PERMISSIONS],
  schema: profitQuerySchema,
  personal: false,
  rows: async (c, q) => (await c.svc.profit.report(c.auth, q)).items,
  columns: [
    { key: 'customer', value: (r) => s(r.customer.name), width: 26 },
    { key: 'building', value: (r) => s(r.building?.name), width: 24 },
    {
      key: 'elevatorCode',
      value: (r, c) => s(r.customerGeneral ? t(c.locale, 'reports.profitGeneral') : r.elevator?.code),
    },
    { key: 'elevator', value: (r) => s(r.elevator?.name) },
    { key: 'workOrder', value: (r) => s(r.workOrder?.number) },
    { key: 'revenue', value: (r) => m(r.revenue), cost: 'report.profit' },
    { key: 'cost', value: (r) => m(r.cost), cost: 'report.profit' },
    { key: 'profit', value: (r) => m(r.profit), cost: 'report.profit' },
    { key: 'marginPercent', value: (r) => rate(r.margin), cost: 'report.profit' },
    { key: 'costMissing', value: (r, c) => yes(c, r.costMissing), cost: 'report.profit' },
    { key: 'estimated', value: (r, c) => yes(c, r.estimated), cost: 'report.profit' },
  ],
});

type AuditRow = Awaited<ReturnType<typeof auditPage>>['items'][number];
/** Eylemin okunur adı (web'deki işlem geçmişiyle aynı kural: çevirisi yoksa "<Bölüm>: diğer işlem"). */
const auditActionText = (locale: string, action: string) => {
  const mod = action.split('.')[0] ?? '';
  return (
    tr(locale, `audit.actions.${action}`) ??
    t(locale, 'audit.generic', { module: tr(locale, `audit.modules.${mod}`) ?? t(locale, 'audit.modules.other') })
  );
};
/** Ar-Ge tur 7: işlem geçmişi Excel'i (ekrandaki süzgeçlerle aynı satırlar). Önce/sonra içeriği dosyaya girmez. */
const audit = def<AuditRow, AuditListQuery>({
  key: 'audit',
  permissions: ['audit.read'],
  schema: auditListSchema,
  personal: true,
  rows: (c, q, max) =>
    allPages(max, (cursor) => c.svc.prisma.tx(c.auth.tenantId, (tx) => auditPage(tx, { ...q, cursor, limit: PAGE }))),
  columns: [
    { key: 'actionAt', value: (r) => dt(r.createdAt), width: 17 },
    { key: 'person', value: (r, c) => s(r.userName ?? t(c.locale, 'audit.system')), width: 22 },
    { key: 'auditAction', value: (r, c) => s(auditActionText(c.locale, r.action)), width: 36 },
    {
      key: 'auditModule',
      value: (r, c) => {
        const mod = r.action.split('.')[0] ?? '';
        return s(tr(c.locale, `audit.modules.${mod}`) ?? t(c.locale, 'audit.modules.other'));
      },
      width: 18,
    },
    { key: 'recordNumber', value: (r) => s(auditRecordNumber(r)), width: 18 },
    { key: 'ipAddress', value: (r) => s(r.ip || null), width: 16 },
  ],
});

export const EXPORT_DEFS: Record<ReportExportKey, ExportDef> = {
  faults,
  'fault-stats': faultStats,
  maintenance,
  quotes,
  contracts,
  'work-orders': workOrders,
  inspections,
  labels,
  'account-balances': accountBalances,
  payments,
  cheques,
  materials,
  'stock-movements': stockMovements,
  'attendance-summary': attendanceSummary,
  advances,
  expenses,
  assets,
  leaves,
  'fault-durations': faultDurations,
  'parts-usage': partsUsage,
  'repeat-faults': repeatFaultsDef,
  'maintenance-revenue': maintenanceRevenue,
  'quote-conversion': quoteConversion,
  'quote-tracking': quoteTracking,
  profit,
  audit,
} as unknown as Record<ReportExportKey, ExportDef>;

/** Kişinin dosyasına girecek sütunlar (maliyet ve iletişim sütunları izne göre; ekranla aynı kural). */
export function visibleColumns<R>(d: ExportDef<R>, auth: AuthContext): Column<R>[] {
  return d.columns.filter(
    (c) =>
      (!c.cost || auth.permissions.has(c.cost)) &&
      (!c.contact || auth.permissions.has('report.export_contact')),
  );
}

export { pctOf };
