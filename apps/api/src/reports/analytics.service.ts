import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  durationStats,
  faultTimings,
  istanbulDate,
  monthsBetween,
  QUOTE_SOURCES,
  repeatedFaults,
  type faultDurationsSchema,
  type maintenanceRevenueSchema,
  type maintenanceTrendSchema,
  type partsUsageSchema,
  type quoteConversionSchema,
  type QuoteSource,
  type repeatFaultsSchema,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import type { AuthContext } from '../common/request.js';
import { SettingsService } from '../settings/settings.service.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { quoteSourceWhere } from '../quotes/quote.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { DashboardService } from './dashboard.service.js';
import {
  D,
  dayOrNull,
  has,
  requireAll,
  resolveRange,
  toDay,
  ZERO,
  type ResolvedRange,
} from './report-common.js';

type FaultDurationsQuery = z.output<typeof faultDurationsSchema>;
type PartsUsageQuery = z.output<typeof partsUsageSchema>;
type RepeatQuery = z.output<typeof repeatFaultsSchema>;
type RevenueListQuery = z.output<typeof maintenanceRevenueSchema>;
type ConversionQuery = z.output<typeof quoteConversionSchema>;
type TrendQuery = z.output<typeof maintenanceTrendSchema>;

/** Çevrimdışı kuyruktan geç ulaşan kapanış (telefon saati ile sunucu saati farkı) — dipnotta sayılır (mimari C.4). */
const LATE_SYNC_MS = 10 * 60_000;
const istanbulMonth = (d: Date) => istanbulDate(d).slice(0, 7);
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);

/**
 * Aşama 13 yeni raporlar (B.5): arıza süreleri, en çok kullanılan/bozulan parçalar, tekrar eden arızalar, asansör başı
 * bakım geliri, teklif dönüşümü, aylık bakım tamamlama, stok değeri. Maliyet/tutar alanları yalnızca ilgili maliyet
 * izniyle yanıta eklenir (ayrı alan, ayrı kontrol).
 */
@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly maintenance: MaintenanceService,
    private readonly dashboard: DashboardService,
  ) {}

  // ---------------------------------------------------------------- Arıza süreleri

  async faultDurations(auth: AuthContext, q: FaultDurationsQuery) {
    requireAll(auth, ['report.read', 'fault.read']);
    const r = resolveRange(q);
    const targets = (await this.settings.reportSettings(auth.tenantId)).faultTargets;
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.fault.findMany({
        where: {
          createdAt: { gte: r.start, lt: r.end },
          status: { not: 'CANCELLED' },
          ...(q.technicianId ? { assigneeId: q.technicianId } : {}),
          ...(q.region ? { elevator: { building: { region: q.region } } } : {}),
        },
        select: {
          createdAt: true,
          assignedAt: true,
          arrivedAt: true,
          resolvedAt: true,
          receivedAt: true,
          assignMethod: true,
          outOfHours: true,
          trapped: true,
        },
      });
      const over = (v: number | null, target: number | null) => target !== null && v !== null && v > target;
      const summarize = (list: typeof rows) => {
        const tm = list.map((f) => ({ f, t: faultTimings(f) }));
        const inHours = tm.filter((x) => !x.f.outOfHours);
        const outHours = tm.filter((x) => x.f.outOfHours);
        return {
          count: list.length,
          trapped: list.filter((f) => f.trapped).length,
          outOfHours: outHours.length,
          claim: durationStats(tm.map((x) => x.t.claim)),
          arrival: durationStats(tm.filter((x) => !x.f.trapped).map((x) => x.t.arrival)),
          arrivalInHours: durationStats(inHours.filter((x) => !x.f.trapped).map((x) => x.t.arrival)),
          arrivalOutOfHours: durationStats(outHours.filter((x) => !x.f.trapped).map((x) => x.t.arrival)),
          arrivalTrapped: durationStats(tm.filter((x) => x.f.trapped).map((x) => x.t.arrival)),
          onSite: durationStats(tm.map((x) => x.t.onSite)),
          resolution: durationStats(tm.map((x) => x.t.resolution)),
          overTarget: {
            claim: tm.filter((x) => over(x.t.claim, targets.claimMinutes)).length,
            arrival: tm.filter((x) => !x.f.trapped && over(x.t.arrival, targets.arrivalMinutes)).length,
            arrivalTrapped: tm.filter((x) => x.f.trapped && over(x.t.arrival, targets.arrivalTrappedMinutes))
              .length,
            resolution: tm.filter((x) => over(x.t.resolution, targets.resolutionMinutes)).length,
          },
          lateSync: list.filter(
            (f) =>
              f.resolvedAt && f.receivedAt && f.receivedAt.getTime() - f.resolvedAt.getTime() > LATE_SYNC_MS,
          ).length,
        };
      };
      const byMonth = new Map<string, typeof rows>();
      for (const f of rows) {
        const m = istanbulMonth(f.createdAt);
        const list = byMonth.get(m);
        if (list) list.push(f);
        else byMonth.set(m, [f]);
      }
      const months = monthsBetween(r).map((m) => ({ month: m, ...summarize(byMonth.get(m) ?? []) }));
      return { period: { from: r.from, to: r.to }, targets, total: summarize(rows), months };
    });
  }

  // ---------------------------------------------------------------- Parça kullanımı

  /**
   * Dönemde bakım/arıza/iş emrinde kullanılan malzemeler: saha kullanımı (USAGE), iş emrine sevk − iade. Ters kaydı
   * yapılan hareketler girmez. Tutar yalnızca stock.view_cost ile: satırdaki o günkü alış fiyatı, yoksa bugünkü
   * alış fiyatı ("tahmini"), o da yoksa "maliyet eksik".
   */
  async partsUsage(auth: AuthContext, q: PartsUsageQuery) {
    requireAll(auth, ['report.read', 'stock.read']);
    if (q.source === 'faults') requireAll(auth, ['fault.read']);
    const withCost = has(auth, 'stock.view_cost');
    const r = resolveRange(q);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const refs =
        q.source === 'faults'
          ? ['FAULT']
          : q.source === 'maintenance'
            ? ['MAINTENANCE']
            : q.source === 'work_orders'
              ? ['WORK_ORDER_USAGE', 'WORK_ORDER_DISPATCH', 'WORK_ORDER_RETURN']
              : ['FAULT', 'MAINTENANCE', 'WORK_ORDER_USAGE', 'WORK_ORDER_DISPATCH', 'WORK_ORDER_RETURN'];
      const drive = q.driveType
        ? Prisma.sql`AND (
            (sm.ref_type = 'MAINTENANCE' AND EXISTS (SELECT 1 FROM maintenance x JOIN elevator ev ON ev.id = x.elevator_id WHERE x.id = sm.ref_id AND ev.drive_type = ${q.driveType}::"DriveType"))
            OR (sm.ref_type = 'FAULT' AND EXISTS (SELECT 1 FROM fault x JOIN elevator ev ON ev.id = x.elevator_id WHERE x.id = sm.ref_id AND ev.drive_type = ${q.driveType}::"DriveType"))
            OR (sm.ref_type LIKE 'WORK_ORDER_%' AND EXISTS (SELECT 1 FROM work_order_entry we JOIN work_order w ON w.id = we.work_order_id JOIN elevator ev ON ev.id = ANY(w.elevator_ids)
                 WHERE we.id = sm.ref_id AND ev.drive_type = ${q.driveType}::"DriveType")))`
        : Prisma.empty;
      const rows = await tx.$queryRaw<
        {
          material_id: string;
          code: string;
          name: string;
          unit: string;
          ref_type: string;
          ref_id: string;
          quantity: string;
          unit_cost: string | null;
          purchase_price: string | null;
        }[]
      >`
        SELECT l.material_id, m.code, m.name, m.unit, sm.ref_type, sm.ref_id, l.quantity::text AS quantity, l.unit_cost::text AS unit_cost, m.purchase_price::text AS purchase_price
          FROM stock_movement_line l
          JOIN stock_movement sm ON sm.id = l.movement_id
          JOIN material m ON m.id = l.material_id
         WHERE sm.tenant_id = ${auth.tenantId}::uuid AND sm.created_at >= ${r.start} AND sm.created_at < ${r.end}
           AND sm.reversed_by_id IS NULL AND sm.reversal_of_id IS NULL
           AND sm.ref_type = ANY(${refs}::text[]) ${drive}`;
      const map = new Map<
        string,
        {
          material: { id: string; code: string; name: string; unit: string };
          quantity: Prisma.Decimal;
          uses: Set<string>;
          faults: Set<string>;
          cost: Prisma.Decimal;
          estimated: boolean;
          costMissing: boolean;
        }
      >();
      for (const x of rows) {
        // Kullanım/sevk satırı eksi, iade artı: kullanılan miktar = −toplam.
        const used = D(x.quantity).negated();
        const m = map.get(x.material_id) ?? {
          material: { id: x.material_id, code: x.code, name: x.name, unit: x.unit },
          quantity: ZERO,
          uses: new Set<string>(),
          faults: new Set<string>(),
          cost: ZERO,
          estimated: false,
          costMissing: false,
        };
        m.quantity = m.quantity.plus(used);
        if (x.ref_type !== 'WORK_ORDER_RETURN') m.uses.add(`${x.ref_type}:${x.ref_id}`);
        if (x.ref_type === 'FAULT') m.faults.add(x.ref_id);
        const unit = x.unit_cost ?? x.purchase_price;
        if (unit === null) m.costMissing = true;
        else m.cost = m.cost.plus(used.times(D(unit)));
        if (x.unit_cost === null && x.purchase_price !== null) m.estimated = true;
        map.set(x.material_id, m);
      }
      const items = [...map.values()]
        .filter((m) => !m.quantity.isZero())
        .sort(
          (a, b) => b.quantity.comparedTo(a.quantity) || a.material.name.localeCompare(b.material.name, 'tr'),
        )
        .map((m, i) => ({
          rank: i + 1,
          material: m.material,
          quantity: m.quantity.toFixed(3).replace(/\.?0+$/, ''),
          uses: m.uses.size,
          faults: m.faults.size,
          ...(withCost
            ? {
                amount: m.cost.toDecimalPlaces(2).toFixed(2),
                estimated: m.estimated,
                costMissing: m.costMissing,
              }
            : {}),
        }));
      return { period: { from: r.from, to: r.to }, source: q.source, driveType: q.driveType ?? null, items };
    });
  }

  // ---------------------------------------------------------------- Tekrar eden arızalar

  /** Dönemde kapanan arızadan sonraki 7/30 gün içinde aynı asansörde yeni arıza (kullanıcı hatası ve iptal hariç). */
  async repeatFaults(auth: AuthContext, q: RepeatQuery) {
    requireAll(auth, ['report.read', 'fault.read']);
    const r = resolveRange(q);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const closed = await tx.fault.findMany({
        where: { status: 'RESOLVED', resolvedAt: { gte: r.start, lt: r.end } },
        select: { id: true, number: true, elevatorId: true, resolvedAt: true },
      });
      const elevatorIds = [...new Set(closed.map((f) => f.elevatorId))];
      const later = elevatorIds.length
        ? await tx.fault.findMany({
            where: {
              elevatorId: { in: elevatorIds },
              deletedAt: null,
              createdAt: { gt: r.start, lte: new Date(r.end.getTime() + q.days * 86_400_000) },
            },
            select: { id: true, number: true, elevatorId: true, createdAt: true, cause: true, status: true },
          })
        : [];
      const repeated = new Set(
        repeatedFaults(
          closed.map((f) => ({ id: f.id, elevatorId: f.elevatorId, resolvedAt: f.resolvedAt! })),
          later,
          q.days,
        ),
      );
      const elevators = elevatorIds.length
        ? await tx.elevator.findMany({
            where: { id: { in: elevatorIds } },
            select: {
              id: true,
              code: true,
              name: true,
              building: {
                select: {
                  id: true,
                  name: true,
                  region: true,
                  customer: { select: { id: true, name: true } },
                },
              },
              maintenanceTechnician: { select: { id: true, firstName: true, lastName: true } },
            },
          })
        : [];
      const byId = new Map(elevators.map((e) => [e.id, e]));
      const closedOf = new Map<string, typeof closed>(elevatorIds.map((id) => [id, []]));
      for (const f of closed) closedOf.get(f.elevatorId)!.push(f);
      const items = elevatorIds
        .map((id) => {
          const mine = closedOf.get(id)!;
          const rep = mine.filter((f) => repeated.has(f.id));
          const e = byId.get(id)!;
          return {
            elevator: { id: e.id, code: e.code, name: e.name },
            building: { id: e.building.id, name: e.building.name },
            customer: e.building.customer,
            region: e.building.region,
            maintenanceTechnician: e.maintenanceTechnician,
            closed: mine.length,
            repeated: rep.length,
            rate: pct(rep.length, mine.length),
            faults: rep.map((f) => ({ id: f.id, number: f.number, resolvedAt: f.resolvedAt })),
          };
        })
        .filter((x) => x.repeated > 0)
        .sort((a, b) => b.repeated - a.repeated || a.elevator.code.localeCompare(b.elevator.code, 'tr'));
      return {
        period: { from: r.from, to: r.to },
        days: q.days,
        closed: closed.length,
        repeated: repeated.size,
        items,
      };
    });
  }

  // ---------------------------------------------------------------- Asansör başı bakım geliri

  /** Tüm aktif asansörler: bugün geçerli aylık ücret (sözleşmeden; yoksa geçiş dönemi Liftdesk ücreti), sözleşme bitişi. */
  async maintenanceRevenue(auth: AuthContext, q: RevenueListQuery) {
    requireAll(auth, ['report.read', 'contract.read']);
    const today = istanbulDate();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const elevators = await tx.elevator.findMany({
        where: {
          archivedAt: null,
          lifecycle: 'ACTIVE',
          building: {
            archivedAt: null,
            customer: { status: 'ACTIVE', archivedAt: null, ...(q.customerId ? { id: q.customerId } : {}) },
            ...(q.region ? { region: q.region } : {}),
          },
        },
        select: {
          id: true,
          code: true,
          name: true,
          importData: true,
          building: {
            select: { id: true, name: true, region: true, customer: { select: { id: true, name: true } } },
          },
          contractElevators: {
            where: { active: true },
            take: 1,
            select: {
              contract: { select: { id: true, number: true, endDate: true, autoRenew: true } },
              prices: {
                where: { validFrom: { lte: toDay(today) } },
                orderBy: { validFrom: 'desc' },
                take: 1,
                select: { monthlyPrice: true, currency: true },
              },
            },
          },
        },
      });
      let items = elevators.map((e) => {
        const ce = e.contractElevators[0];
        const contractPrice = ce?.prices[0]?.monthlyPrice ?? null;
        const imported = (e.importData as { maintenancePrice?: unknown } | null)?.maintenancePrice;
        const importPrice =
          !ce && imported !== undefined && imported !== null && /^\d+(\.\d+)?$/.test(String(imported))
            ? D(String(imported))
            : null;
        const price = contractPrice ?? importPrice;
        return {
          elevator: { id: e.id, code: e.code, name: e.name },
          building: { id: e.building.id, name: e.building.name },
          customer: e.building.customer,
          region: e.building.region,
          monthlyPrice: price ? price.toFixed(2) : null,
          priceSource: contractPrice ? ('CONTRACT' as const) : importPrice ? ('IMPORT' as const) : null,
          contract: ce
            ? {
                id: ce.contract.id,
                number: ce.contract.number,
                endDate: dayOrNull(ce.contract.endDate),
                autoRenew: ce.contract.autoRenew,
              }
            : null,
        };
      });
      if (q.missingOnly) items = items.filter((x) => !x.monthlyPrice);
      items.sort(
        (a, b) =>
          Number(Boolean(a.monthlyPrice)) - Number(Boolean(b.monthlyPrice)) ||
          a.customer.name.localeCompare(b.customer.name, 'tr') ||
          a.building.name.localeCompare(b.building.name, 'tr') ||
          a.elevator.code.localeCompare(b.elevator.code, 'tr'),
      );
      return {
        date: today,
        count: items.length,
        missing: items.filter((x) => !x.monthlyPrice).length,
        monthlyTotal: items
          .reduce((s, x) => (x.monthlyPrice ? s.plus(D(x.monthlyPrice)) : s), ZERO)
          .toFixed(2),
        items,
      };
    });
  }

  // ---------------------------------------------------------------- Teklif dönüşümü

  /**
   * Dönemde gönderilen teklifler (son revizyon), bugünkü sonuçlarıyla: onaylanan, reddedilen, süresi dolan, cevap
   * bekleyen. Dönüşüm = onaylanan ÷ (onaylanan + reddedilen). Tipe, hazırlayana ve kaynağa göre kırılım.
   * Gönderildikten sonra iptal edilen teklif (mükerrer/yanlış kayıt) "gönderilen"e ve tutara girmez, ayrıca sayılır
   * (yönetim paneliyle aynı kural, QUOTE_NOT_COUNTED).
   */
  async quoteConversion(auth: AuthContext, q: ConversionQuery) {
    requireAll(auth, ['report.read', 'quote.read']);
    const r = resolveRange(q);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.QuoteWhereInput = {
        status: { not: 'SUPERSEDED' },
        sentAt: { gte: r.start, lt: r.end },
        ...(q.type ? { type: q.type } : {}),
        ...(q.createdById ? { createdById: q.createdById } : {}),
        ...(q.source ? quoteSourceWhere(q.source) : {}),
      };
      const rows = await tx.quote.findMany({
        where,
        select: {
          id: true,
          type: true,
          status: true,
          netTotal: true,
          faultId: true,
          renewalPeriodStart: true,
          createdBy: { select: { id: true, firstName: true, lastName: true } },
          _count: { select: { inspectionDefects: true } },
        },
      });
      const sourceOf = (x: (typeof rows)[number]): QuoteSource =>
        x.faultId
          ? 'fault'
          : x._count.inspectionDefects
            ? 'defect'
            : x.renewalPeriodStart
              ? 'renewal'
              : 'manual';
      type Bucket = {
        sent: number;
        sentAmount: Prisma.Decimal;
        approved: number;
        approvedAmount: Prisma.Decimal;
        rejected: number;
        rejectedAmount: Prisma.Decimal;
        expired: number;
        expiredAmount: Prisma.Decimal;
        pending: number;
        pendingAmount: Prisma.Decimal;
        cancelled: number;
        cancelledAmount: Prisma.Decimal;
      };
      const empty = (): Bucket => ({
        sent: 0,
        sentAmount: ZERO,
        approved: 0,
        approvedAmount: ZERO,
        rejected: 0,
        rejectedAmount: ZERO,
        expired: 0,
        expiredAmount: ZERO,
        pending: 0,
        pendingAmount: ZERO,
        cancelled: 0,
        cancelledAmount: ZERO,
      });
      const add = (b: Bucket, x: (typeof rows)[number]) => {
        if (x.status === 'CANCELLED') {
          b.cancelled++;
          b.cancelledAmount = b.cancelledAmount.plus(x.netTotal);
          return;
        }
        b.sent++;
        b.sentAmount = b.sentAmount.plus(x.netTotal);
        if (x.status === 'APPROVED' || x.status === 'CONVERTED') {
          b.approved++;
          b.approvedAmount = b.approvedAmount.plus(x.netTotal);
        } else if (x.status === 'REJECTED') {
          b.rejected++;
          b.rejectedAmount = b.rejectedAmount.plus(x.netTotal);
        } else if (x.status === 'EXPIRED') {
          b.expired++;
          b.expiredAmount = b.expiredAmount.plus(x.netTotal);
        } else if (x.status === 'SENT') {
          b.pending++;
          b.pendingAmount = b.pendingAmount.plus(x.netTotal);
        }
      };
      const view = (b: Bucket) => ({
        sent: b.sent,
        sentAmount: b.sentAmount.toFixed(2),
        approved: b.approved,
        approvedAmount: b.approvedAmount.toFixed(2),
        rejected: b.rejected,
        rejectedAmount: b.rejectedAmount.toFixed(2),
        expired: b.expired,
        expiredAmount: b.expiredAmount.toFixed(2),
        pending: b.pending,
        pendingAmount: b.pendingAmount.toFixed(2),
        cancelled: b.cancelled,
        cancelledAmount: b.cancelledAmount.toFixed(2),
        conversion: pct(b.approved, b.approved + b.rejected),
      });
      const total = empty();
      const byType = new Map<string, Bucket>();
      const bySource = new Map<string, Bucket>(QUOTE_SOURCES.map((s) => [s, empty()]));
      const byCreator = new Map<
        string,
        { user: { id: string; firstName: string; lastName: string }; b: Bucket }
      >();
      for (const x of rows) {
        add(total, x);
        add(byType.get(x.type) ?? byType.set(x.type, empty()).get(x.type)!, x);
        add(bySource.get(sourceOf(x))!, x);
        const c = byCreator.get(x.createdBy.id) ?? { user: x.createdBy, b: empty() };
        add(c.b, x);
        byCreator.set(x.createdBy.id, c);
      }
      return {
        period: { from: r.from, to: r.to },
        total: view(total),
        byType: [...byType.entries()].map(([type, b]) => ({ type, ...view(b) })),
        bySource: [...bySource.entries()].map(([source, b]) => ({ source, ...view(b) })),
        byCreator: [...byCreator.values()]
          .sort((a, b) => a.user.firstName.localeCompare(b.user.firstName, 'tr'))
          .map((c) => ({ user: c.user, ...view(c.b) })),
      };
    });
  }

  // ---------------------------------------------------------------- Bakım tamamlama (ay ay)

  async maintenanceTrend(auth: AuthContext, q: TrendQuery) {
    requireAll(auth, ['report.read', 'maintenance.read']);
    const month = istanbulDate().slice(0, 7);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const items = [];
      for (let i = q.months - 1; i >= 0; i--) {
        const [y, m] = month.split('-').map(Number) as [number, number];
        const total = y * 12 + (m - 1) - i;
        const period = `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
        const c = await this.maintenance.monthCounts(tx, period);
        items.push({
          ...c,
          rate: pct(c.completed, c.total),
          unsignedRate: pct(c.unsigned, c.completed),
          qrSkippedRate: pct(c.qrSkipped, c.completed),
          farRate: pct(c.far, c.completed),
        });
      }
      return { items };
    });
  }

  // ---------------------------------------------------------------- Stok değeri

  /** Depo ve firma toplamı (alış fiyatıyla) + ay başı anlık görüntüleri (son 12 ay). Yalnız stock.view_cost. */
  async stockValue(auth: AuthContext) {
    requireAll(auth, ['report.read', 'stock.view_cost']);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const now = await this.dashboard.stockValue(tx);
      const snaps = await tx.stockValueSnapshot.groupBy({
        by: ['month'],
        _sum: { value: true },
        orderBy: { month: 'desc' },
        take: 12,
      });
      return {
        ...now,
        critical: await this.dashboard.criticalCount(tx),
        history: snaps
          .map((s) => ({
            month: s.month.toISOString().slice(0, 7),
            value: (s._sum.value ?? ZERO).toFixed(2),
          }))
          .reverse(),
      };
    });
  }

  /** Dönem aralığı (kârlılık vb. için dışarıdan). */
  range(q: {
    period: Parameters<typeof resolveRange>[0]['period'];
    from?: string;
    to?: string;
  }): ResolvedRange {
    return resolveRange(q);
  }

  /** Haftalık özet / panel için tx içi. */
  faultStatsTx(tx: Tx, r: ResolvedRange) {
    return this.dashboard.faultStats(tx, r);
  }
}
