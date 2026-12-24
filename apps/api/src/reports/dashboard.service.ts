import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  AGING_BUCKETS,
  agingBucket,
  comparisonRanges,
  durationStats,
  faultTimings,
  istanbulDate,
  labelOverviewSchema,
  monthsBetween,
  percentChange,
  REVENUE_KINDS,
  type dashboardQuerySchema,
  type DateRange,
  type revenueEntriesSchema,
  type RevenueKind,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import type { AuthContext } from '../common/request.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { InspectionService } from '../inspections/inspection.service.js';
import { PerformanceService } from '../staff/performance.service.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  boundsOf,
  D,
  has,
  QUOTE_NOT_COUNTED,
  requireAll,
  resolveRange,
  revenueKindOf,
  revenuePredicate,
  signedGross,
  signedNet,
  toDay,
  ZERO,
  type ResolvedRange,
} from './report-common.js';

type DashboardQuery = z.output<typeof dashboardQuerySchema>;
type RevenueQuery = z.output<typeof revenueEntriesSchema>;

/** Karşılaştırma: geçen dönem ve geçen yılın aynı dönemi; veri yoksa null ("—"). */
export interface Compared<T = string | number | null> {
  value: T;
  previous: T | null;
  previousYear: T | null;
  changePrevious: number | null;
  changePreviousYear: number | null;
}
function compared<T extends string | number | null>(
  value: T,
  previous: T | null,
  previousYear: T | null,
): Compared<T> {
  return {
    value,
    previous,
    previousYear,
    changePrevious: percentChange(value, previous),
    changePreviousYear: percentChange(value, previousYear),
  };
}

// mimari-06 (24.12.2026 denetimi): panel 25+ sorgu çalıştırır; sonuç 60 sn hatırlanır (önce 10 sn idi). Kutucuk ile
// ayrıntı listesi en çok bir dakika farklı görünebilir (kabul 2 ve 17 "kısa önbellek"); birkaç dakikaya çıkarmak
// "tahsilatı yazdım, panelde yok" şaşkınlığı yaratacağı için bilerek yapılmadı.
const CACHE_MS = 60_000;
const OPEN_WO = ['TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD'] as const;
const SENT_SMS = ['SENT', 'DELIVERED', 'UNDELIVERED'] as const;

/**
 * Yönetim paneli (B.3). Tek istekte tüm kutucuklar; sayılar canlı sorguyla, firma + dönem + izin kümesi anahtarıyla
 * birkaç dakika bellekte (Redis yok; testte kapalı). Kutucuklar kişinin modül izinlerine göre eklenir (account.read
 * olmayana para kutucukları hiç dönmez; stok değeri yalnız stock.view_cost; personel özeti yalnız performance.read).
 * Her sayı, dokununca açılan listenin süzgeciyle aynı tanımdan gelir (ciro → /reports/revenue, bakım → bakım listesi).
 */
@Injectable()
export class DashboardService {
  private readonly cache = new Map<string, { at: number; data: unknown }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly maintenance: MaintenanceService,
    private readonly inspections: InspectionService,
    private readonly performance: PerformanceService,
  ) {}

  private cacheKey(auth: AuthContext, r: DateRange) {
    const perms = [
      'account.read',
      'payment.read',
      'maintenance.read',
      'fault.read',
      'quote.read',
      'workorder.read',
      'inspection.read',
      'stock.read',
      'stock.view_cost',
      'elevator.read',
      'performance.read',
      'message.read',
    ]
      .filter((p) => auth.permissions.has(p))
      .join(',');
    return `${auth.tenantId}|${r.from}|${r.to}|${perms}`;
  }

  async dashboard(auth: AuthContext, q: DashboardQuery) {
    requireAll(auth, ['report.dashboard']);
    const range = resolveRange(q);
    const useCache = process.env.NODE_ENV !== 'test' && !process.env.VITEST;
    const key = this.cacheKey(auth, range);
    const hit = useCache ? this.cache.get(key) : undefined;
    if (hit && Date.now() - hit.at < CACHE_MS)
      return hit.data as Awaited<ReturnType<DashboardService['compute']>>;
    const data = await this.compute(auth, range);
    if (useCache) {
      if (this.cache.size > 200) this.cache.clear();
      this.cache.set(key, { at: Date.now(), data });
    }
    return data;
  }

  /** Önbelleği atlayarak hesaplar (haftalık özet e-postası, PDF). */
  async compute(auth: AuthContext, range: ResolvedRange) {
    const today = istanbulDate();
    const cmp = comparisonRanges(range);
    const prev = boundsOf(cmp.previous);
    const prevYear = boundsOf(cmp.previousYear);
    const tenantId = auth.tenantId;
    const months = monthsBetween(range);
    const thisMonth = today.slice(0, 7);
    // Bakım listesi gibi: içinde bulunulan ayın kayıtları açılır (liste ekranı da açar; sayı aynı kalsın).
    if (has(auth, 'maintenance.read') && months.includes(thisMonth))
      await this.maintenance.ensurePeriod(tenantId, thisMonth);

    const out = await this.prisma.tx(
      tenantId,
      async (tx) => {
        const money_ = has(auth, 'account.read')
          ? await this.moneySection(tx, tenantId, range, prev, prevYear, today, has(auth, 'payment.read'))
          : null;
        const maintenance = has(auth, 'maintenance.read')
          ? await this.maintenanceSection(tx, range, prev, prevYear, today)
          : null;
        const faults = has(auth, 'fault.read') ? await this.faultSection(tx, range, prev, prevYear) : null;
        const quotes = has(auth, 'quote.read') ? await this.quoteSection(tx, range, prev, prevYear) : null;
        const workOrders = has(auth, 'workorder.read')
          ? await this.workOrderSection(tx, range, prev, prevYear, today)
          : null;
        const stock =
          has(auth, 'stock.read') || has(auth, 'stock.view_cost')
            ? await this.stockSection(tx, range, has(auth, 'stock.view_cost'))
            : null;
        const elevators = has(auth, 'elevator.read') ? await this.elevatorSection(tx, range) : null;
        const staff = has(auth, 'performance.read') ? await this.staffSection(tx, tenantId, range) : null;
        const sms = has(auth, 'message.read') ? await this.smsSection(tx, range) : null;
        return { money: money_, maintenance, faults, quotes, workOrders, stock, elevators, staff, sms };
      },
      { timeoutMs: 60_000 },
    );
    const inspections = has(auth, 'inspection.read') ? await this.inspectionSection(auth) : null;
    return {
      period: { from: range.from, to: range.to },
      comparison: { previous: cmp.previous, previousYear: cmp.previousYear },
      vatIncluded: false,
      ...out,
      inspections,
      generatedAt: new Date(),
    };
  }

  // ---------------------------------------------------------------- Para

  /** Ciro: dönemde yazılan borç (KDV hariç), ters kayıtlar düşülmüş; Açılış Fişi ve tahsilat girmez. */
  async revenue(tx: Tx, tenantId: string, r: DateRange) {
    const rows = await tx.$queryRaw<
      { kind: string; wo_type: string | null; net: string; gross: string; n: number }[]
    >`
      SELECT COALESCE(o.kind, e.kind)::text AS kind, wo.type::text AS wo_type,
             SUM(${signedNet})::text AS net, SUM(${signedGross})::text AS gross, count(*)::int AS n
        FROM account_entry e
        LEFT JOIN account_entry o ON e.kind = 'REVERSAL' AND o.id = e.reversal_of_id
        LEFT JOIN work_order wo ON wo.id = COALESCE(o.work_order_id, e.work_order_id)
       WHERE e.tenant_id = ${tenantId}::uuid AND e.entry_date >= ${toDay(r.from)} AND e.entry_date <= ${toDay(r.to)} AND ${revenuePredicate}
       GROUP BY 1, 2`;
    const byKind = Object.fromEntries(REVENUE_KINDS.map((k) => [k, { net: ZERO, gross: ZERO }])) as Record<
      RevenueKind,
      { net: Prisma.Decimal; gross: Prisma.Decimal }
    >;
    let net = ZERO;
    let gross = ZERO;
    let count = 0;
    for (const row of rows) {
      const k = revenueKindOf(row.kind, row.wo_type);
      byKind[k] = { net: byKind[k].net.plus(D(row.net)), gross: byKind[k].gross.plus(D(row.gross)) };
      net = net.plus(D(row.net));
      gross = gross.plus(D(row.gross));
      count += row.n;
    }
    return { net, gross, count, byKind };
  }

  /** Ciroya dokununca açılan liste: aynı süzgeç, toplamı panelle aynı (kabul 2). */
  async revenueEntries(auth: AuthContext, q: RevenueQuery) {
    requireAll(auth, ['report.dashboard', 'account.read']);
    const r = resolveRange(q);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          number: string;
          entry_date: Date;
          kind: string;
          orig_kind: string | null;
          wo_type: string | null;
          description: string;
          net: string;
          gross: string;
          customer_id: string;
          customer_name: string;
          elevator_id: string | null;
          work_order_id: string | null;
        }[]
      >`
        SELECT e.id, e.number, e.entry_date, e.kind::text AS kind, o.kind::text AS orig_kind, wo.type::text AS wo_type, e.description,
               (${signedNet})::text AS net, (${signedGross})::text AS gross, e.customer_id, c.name AS customer_name, e.elevator_id,
               COALESCE(o.work_order_id, e.work_order_id) AS work_order_id
          FROM account_entry e
          LEFT JOIN account_entry o ON e.kind = 'REVERSAL' AND o.id = e.reversal_of_id
          LEFT JOIN work_order wo ON wo.id = COALESCE(o.work_order_id, e.work_order_id)
          JOIN customer c ON c.id = e.customer_id
         WHERE e.tenant_id = ${auth.tenantId}::uuid AND e.entry_date >= ${toDay(r.from)} AND e.entry_date <= ${toDay(r.to)} AND ${revenuePredicate}
         ORDER BY e.entry_date, e.number
         LIMIT 20000`;
      const items = rows
        .map((x) => ({
          id: x.id,
          number: x.number,
          entryDate: x.entry_date.toISOString().slice(0, 10),
          revenueKind: revenueKindOf(x.orig_kind ?? x.kind, x.wo_type),
          reversal: x.kind === 'REVERSAL',
          description: x.description,
          customer: { id: x.customer_id, name: x.customer_name },
          elevatorId: x.elevator_id,
          workOrderId: x.work_order_id,
          net: D(x.net).toFixed(2),
          gross: D(x.gross).toFixed(2),
        }))
        .filter((x) => !q.kind || x.revenueKind === q.kind);
      return {
        period: { from: r.from, to: r.to },
        items,
        count: items.length,
        totalNet: items.reduce((s, x) => s.plus(D(x.net)), ZERO).toFixed(2),
        totalGross: items.reduce((s, x) => s.plus(D(x.gross)), ZERO).toFixed(2),
      };
    });
  }

  /** Tahsilat: dönemde giren para (makbuz günü), ters kaydedilenler hariç; türe göre. */
  async payments(tx: Tx, tenantId: string, r: DateRange) {
    const rows = await tx.payment.groupBy({
      by: ['method'],
      // Yalnız TL (ay özeti raporuyla aynı süzgeç; backend-para-22).
      where: { tenantId, reversedAt: null, currency: 'TRY', paidOn: { gte: toDay(r.from), lte: toDay(r.to) } },
      _sum: { amount: true },
      _count: { _all: true },
    });
    const byMethod: Record<string, string> = {};
    let total = ZERO;
    let count = 0;
    for (const row of rows) {
      byMethod[row.method] = (row._sum.amount ?? ZERO).toFixed(2);
      total = total.plus(row._sum.amount ?? ZERO);
      count += row._count._all;
    }
    return { total, count, byMethod };
  }

  /** Açık bakiye: bugünkü açık (eşleşmemiş) borçlar, vadesine göre yaşlandırma; en çok borçlu 5 cari. */
  async openBalance(tx: Tx, tenantId: string, today: string) {
    // mimari-06: borç satırları tek tek çekilmez; yaşlandırma veritabanında, cari başına tek satır olarak toplanır.
    // Yaş = bugün − vade (gün; vadesi gelmemiş 0), dilimler packages/shared agingBucket ile aynı (≤30, ≤60, ≤90, üstü).
    const rows = await tx.$queryRaw<{ customer_id: string; d0_30: string; d31_60: string; d61_90: string; d90_plus: string }[]>`
      WITH o AS (
        SELECT e.customer_id, GREATEST(0, ${today}::date - e.due_date) AS age,
               e.total_amount - COALESCE(SUM(a.amount), 0) AS open
          FROM account_entry e
          LEFT JOIN account_allocation a ON a.released_at IS NULL AND a.debit_entry_id = e.id
         WHERE e.tenant_id = ${tenantId}::uuid AND e.direction = 'DEBIT'
         GROUP BY e.id
        HAVING e.total_amount - COALESCE(SUM(a.amount), 0) > 0
      )
      SELECT customer_id::text AS customer_id,
             COALESCE(SUM(open) FILTER (WHERE age <= 30), 0)::text AS d0_30,
             COALESCE(SUM(open) FILTER (WHERE age > 30 AND age <= 60), 0)::text AS d31_60,
             COALESCE(SUM(open) FILTER (WHERE age > 60 AND age <= 90), 0)::text AS d61_90,
             COALESCE(SUM(open) FILTER (WHERE age > 90), 0)::text AS d90_plus
        FROM o
       GROUP BY customer_id`;
    const aging = Object.fromEntries(AGING_BUCKETS.map((b) => [b, ZERO])) as Record<
      (typeof AGING_BUCKETS)[number],
      Prisma.Decimal
    >;
    const perCustomer = new Map<string, Prisma.Decimal>();
    let total = ZERO;
    for (const row of rows) {
      let sum = ZERO;
      for (const b of AGING_BUCKETS) {
        aging[b] = aging[b].plus(D(row[b]));
        sum = sum.plus(D(row[b]));
      }
      total = total.plus(sum);
      perCustomer.set(row.customer_id, sum);
    }
    const top = [...perCustomer.entries()].sort((a, b) => b[1].comparedTo(a[1])).slice(0, 5);
    const names = new Map(
      (
        await tx.customer.findMany({
          where: { id: { in: top.map(([id]) => id) } },
          select: { id: true, name: true },
        })
      ).map((c) => [c.id, c.name]),
    );
    return {
      total: total.toFixed(2),
      aging: Object.fromEntries(AGING_BUCKETS.map((b) => [b, aging[b].toFixed(2)])),
      topDebtors: top.map(([id, amount]) => ({
        customer: { id, name: names.get(id) ?? '' },
        amount: amount.toFixed(2),
      })),
    };
  }

  private async moneySection(
    tx: Tx,
    tenantId: string,
    r: ResolvedRange,
    p: ResolvedRange,
    py: ResolvedRange,
    today: string,
    withPayments: boolean,
  ) {
    const [cur, prev, prevYear] = [
      await this.revenue(tx, tenantId, r),
      await this.revenue(tx, tenantId, p),
      await this.revenue(tx, tenantId, py),
    ];
    const val = (x: { count: number; net: Prisma.Decimal }) => (x.count ? x.net.toFixed(2) : null);
    const gval = (x: { count: number; gross: Prisma.Decimal }) => (x.count ? x.gross.toFixed(2) : null);
    const pay = withPayments
      ? [
          await this.payments(tx, tenantId, r),
          await this.payments(tx, tenantId, p),
          await this.payments(tx, tenantId, py),
        ]
      : null;
    // mimari-06: toplamlar veritabanında alınır (satırlar belleğe çekilmez).
    const staffWhere = { reversedAt: null, handedOverAt: null, cashAccount: { type: 'STAFF' } } as const;
    const staffCash = await tx.payment.aggregate({ where: staffWhere, _sum: { amount: true, spentAmount: true }, _min: { createdAt: true }, _count: { _all: true } });
    const oldest = staffCash._min.createdAt;
    const toInvoiceRows = await tx.accountEntry.groupBy({
      by: ['direction'],
      where: { invoiceStatus: 'TO_INVOICE', reversedById: null },
      _sum: { netAmount: true, vatAmount: true },
      _count: { _all: true },
    });
    const sign = (d: string) => (d === 'DEBIT' ? 1 : -1);
    const toInvoice = toInvoiceRows.reduce(
      (acc, g) => {
        const net = (g._sum.netAmount ?? ZERO).times(sign(g.direction));
        const vat = (g._sum.vatAmount ?? ZERO).times(sign(g.direction));
        return { net: acc.net.plus(net), gross: acc.gross.plus(net).plus(vat), count: acc.count + g._count._all };
      },
      { net: ZERO, gross: ZERO, count: 0 },
    );
    return {
      revenue: {
        ...compared(cur.net.toFixed(2), val(prev), val(prevYear)),
        gross: compared(cur.gross.toFixed(2), gval(prev), gval(prevYear)),
        count: cur.count,
        byKind: Object.fromEntries(
          REVENUE_KINDS.map((k) => [
            k,
            { net: cur.byKind[k].net.toFixed(2), gross: cur.byKind[k].gross.toFixed(2) },
          ]),
        ),
        drill: { path: '/reports/revenue', query: { period: 'custom', from: r.from, to: r.to } },
      },
      payments: pay
        ? {
            ...compared(
              pay[0]!.total.toFixed(2),
              pay[1]!.count ? pay[1]!.total.toFixed(2) : null,
              pay[2]!.count ? pay[2]!.total.toFixed(2) : null,
            ),
            count: pay[0]!.count,
            byMethod: pay[0]!.byMethod,
            drill: { path: '/account/payments', query: { from: r.from, to: r.to } },
          }
        : null,
      openBalance: {
        ...(await this.openBalance(tx, tenantId, today)),
        vatIncluded: true,
        drill: { path: '/account', query: { filter: 'debt' } },
      },
      staffCash: {
        total: (staffCash._sum.amount ?? ZERO).minus(staffCash._sum.spentAmount ?? ZERO).toFixed(2),
        count: staffCash._count._all,
        oldestDays: oldest
          ? Math.max(
              0,
              Math.floor(
                (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${istanbulDate(oldest)}T00:00:00Z`)) /
                  86_400_000,
              ),
            )
          : null,
        drill: { path: '/account/payments', query: { undelivered: 'true' } },
      },
      toInvoice: {
        net: toInvoice.net.toFixed(2),
        gross: toInvoice.gross.toFixed(2),
        count: toInvoice.count,
        drill: { path: '/account/invoicing', query: {} },
      },
    };
  }

  // ---------------------------------------------------------------- İş

  private async maintenanceCounts(tx: Tx, r: DateRange) {
    const sum = { total: 0, completed: 0, unsigned: 0, qrSkipped: 0, far: 0 };
    for (const m of monthsBetween(r)) {
      const c = await this.maintenance.monthCounts(tx, m);
      sum.total += c.total;
      sum.completed += c.completed;
      sum.unsigned += c.unsigned;
      sum.qrSkipped += c.qrSkipped;
      sum.far += c.far;
    }
    return sum;
  }

  private async maintenanceSection(
    tx: Tx,
    r: ResolvedRange,
    p: ResolvedRange,
    py: ResolvedRange,
    today: string,
  ) {
    const rate = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);
    const [cur, prev, prevYear] = [
      await this.maintenanceCounts(tx, r),
      await this.maintenanceCounts(tx, p),
      await this.maintenanceCounts(tx, py),
    ];
    const lastMonth = r.to.slice(0, 7) > today.slice(0, 7) ? today.slice(0, 7) : r.to.slice(0, 7);
    const trend = [];
    for (let i = 11; i >= 0; i--) {
      const m = addMonthsText(lastMonth, -i);
      const c = await this.maintenance.monthCounts(tx, m);
      trend.push({ period: m, total: c.total, completed: c.completed, rate: rate(c.completed, c.total) });
    }
    const single = r.from.slice(0, 7) === r.to.slice(0, 7) ? r.from.slice(0, 7) : null;
    return {
      completionRate: compared(
        rate(cur.completed, cur.total),
        rate(prev.completed, prev.total),
        rate(prevYear.completed, prevYear.total),
      ),
      total: cur.total,
      completed: cur.completed,
      unsigned: cur.unsigned,
      qrSkipped: cur.qrSkipped,
      far: cur.far,
      unsignedRate: rate(cur.unsigned, cur.completed),
      qrSkippedRate: rate(cur.qrSkipped, cur.completed),
      farRate: rate(cur.far, cur.completed),
      trend,
      drill: single ? { path: '/maintenance', query: { period: single } } : null,
    };
  }

  /** Arıza süreleri (dönemde açılan, iptal olmayan). Tanım personel performansıyla ortak (faultTimings). */
  async faultStats(tx: Tx, r: ResolvedRange) {
    const rows = await tx.fault.findMany({
      where: { createdAt: { gte: r.start, lt: r.end }, status: { not: 'CANCELLED' } },
      select: {
        createdAt: true,
        assignedAt: true,
        arrivedAt: true,
        resolvedAt: true,
        assignMethod: true,
        outOfHours: true,
        trapped: true,
      },
    });
    const tm = rows.map((f) => ({ f, t: faultTimings(f) }));
    return {
      opened: rows.length,
      trapped: rows.filter((f) => f.trapped).length,
      claim: durationStats(tm.map((x) => x.t.claim)),
      arrival: durationStats(tm.filter((x) => !x.f.trapped).map((x) => x.t.arrival)),
      arrivalTrapped: durationStats(tm.filter((x) => x.f.trapped).map((x) => x.t.arrival)),
      resolution: durationStats(tm.map((x) => x.t.resolution)),
    };
  }

  private async faultSection(tx: Tx, r: ResolvedRange, p: ResolvedRange, py: ResolvedRange) {
    const [cur, prev, prevYear] = [
      await this.faultStats(tx, r),
      await this.faultStats(tx, p),
      await this.faultStats(tx, py),
    ];
    return {
      opened: compared(cur.opened, prev.opened || null, prevYear.opened || null),
      trapped: compared(
        cur.trapped,
        prev.opened ? prev.trapped : null,
        prevYear.opened ? prevYear.trapped : null,
      ),
      claim: cur.claim,
      arrival: cur.arrival,
      arrivalTrapped: cur.arrivalTrapped,
      resolution: cur.resolution,
      drill: { path: '/faults', query: { tab: 'all', from: r.from, to: r.to } },
    };
  }

  /**
   * Gönderilen = dönemde müşteriye gönderilmiş, bugün geçerli teklifler. Yerine yenisi gelen (SUPERSEDED; yeni revizyon
   * sayılır) ve iptal edilen (CANCELLED: mükerrer/yanlış kayıt, müşterinin kararı değil) girmez. Dönüşüm = onaylanan ÷
   * karara bağlanan (onaylanan + reddedilen; gereksinim B.3). Onaydan sonra iptal edilen teklif onaylanan sayılmaz.
   */
  async quoteStats(tx: Tx, r: ResolvedRange) {
    const sent = await tx.quote.findMany({
      where: { status: { notIn: [...QUOTE_NOT_COUNTED] }, sentAt: { gte: r.start, lt: r.end } },
      select: { type: true, netTotal: true },
    });
    const decided = await tx.quote.groupBy({
      by: ['status', 'type'],
      where: {
        status: { in: ['APPROVED', 'CONVERTED', 'REJECTED'] },
        decidedAt: { gte: r.start, lt: r.end },
      },
      _count: { _all: true },
    });
    const approved = decided.filter((g) => g.status !== 'REJECTED').reduce((a, g) => a + g._count._all, 0);
    const rejected = decided.filter((g) => g.status === 'REJECTED').reduce((a, g) => a + g._count._all, 0);
    const byType: Record<
      string,
      { sent: number; approved: number; rejected: number; conversion: number | null }
    > = {};
    for (const q of sent)
      byType[q.type] = {
        ...(byType[q.type] ?? { sent: 0, approved: 0, rejected: 0, conversion: null }),
        sent: (byType[q.type]?.sent ?? 0) + 1,
      };
    for (const g of decided) {
      const row = byType[g.type] ?? { sent: 0, approved: 0, rejected: 0, conversion: null };
      if (g.status === 'REJECTED') row.rejected += g._count._all;
      else row.approved += g._count._all;
      byType[g.type] = row;
    }
    for (const row of Object.values(byType))
      row.conversion =
        row.approved + row.rejected
          ? Math.round((row.approved / (row.approved + row.rejected)) * 1000) / 10
          : null;
    return {
      sent: sent.length,
      sentAmount: sent.reduce((s, q) => s.plus(q.netTotal), ZERO),
      approved,
      rejected,
      conversion: approved + rejected ? Math.round((approved / (approved + rejected)) * 1000) / 10 : null,
      byType,
    };
  }

  private async quoteSection(tx: Tx, r: ResolvedRange, p: ResolvedRange, py: ResolvedRange) {
    const [cur, prev, prevYear] = [
      await this.quoteStats(tx, r),
      await this.quoteStats(tx, p),
      await this.quoteStats(tx, py),
    ];
    const pending = await tx.quote.aggregate({
      where: { status: 'SENT' },
      _sum: { netTotal: true },
      _count: { _all: true },
    });
    return {
      sent: compared(cur.sent, prev.sent || null, prevYear.sent || null),
      sentAmount: compared(
        cur.sentAmount.toFixed(2),
        prev.sent ? prev.sentAmount.toFixed(2) : null,
        prevYear.sent ? prevYear.sentAmount.toFixed(2) : null,
      ),
      approved: cur.approved,
      rejected: cur.rejected,
      conversion: compared(cur.conversion, prev.conversion, prevYear.conversion),
      byType: cur.byType,
      pending: {
        count: pending._count._all,
        amount: (pending._sum.netTotal ?? ZERO).toFixed(2),
        drill: { path: '/quotes', query: { view: 'awaiting' } },
      },
    };
  }

  private async workOrderSection(
    tx: Tx,
    r: ResolvedRange,
    p: ResolvedRange,
    py: ResolvedRange,
    today: string,
  ) {
    const delivered = async (x: ResolvedRange) =>
      tx.workOrder.count({ where: { status: 'DELIVERED', deliveredAt: { gte: x.start, lt: x.end } } });
    const [cur, prev, prevYear] = [await delivered(r), await delivered(p), await delivered(py)];
    return {
      open: await tx.workOrder.count({ where: { status: { in: [...OPEN_WO] } } }),
      inProgress: await tx.workOrder.count({ where: { status: 'IN_PROGRESS' } }),
      onHold: await tx.workOrder.count({ where: { status: 'ON_HOLD' } }),
      overdue: await tx.workOrder.count({
        where: { status: { in: [...OPEN_WO] }, plannedEnd: { lt: toDay(today) } },
      }),
      delivered: compared(cur, prev || null, prevYear || null),
      drill: { path: '/work-orders', query: {} },
    };
  }

  /** Denetim: etiket genel görünümüyle aynı sayım (süresi geçen; kırmızı/sarı etiketli asansör). */
  private async inspectionSection(auth: AuthContext) {
    const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);
    const all = await this.inspections.overview(auth, labelOverviewSchema.parse({ limit: 1 }));
    const red = await this.inspections.overview(auth, labelOverviewSchema.parse({ limit: 1, color: 'RED' }));
    const yellow = await this.inspections.overview(
      auth,
      labelOverviewSchema.parse({ limit: 1, color: 'YELLOW' }),
    );
    return {
      expired: all.counts.EXPIRED ?? 0,
      dueSoon: all.counts.DUE_SOON ?? 0,
      red: total(red.counts),
      yellow: total(yellow.counts),
      drill: { path: '/inspections', query: { tab: 'labels', status: 'EXPIRED' } },
    };
  }

  // ---------------------------------------------------------------- Varlık

  /** Stok değeri (alış fiyatıyla, eksi bakiye 0 sayılır) depo depo; alış fiyatı boş malzeme sayısı ayrıca. */
  async stockValue(tx: Tx) {
    const rows = await tx.$queryRaw<
      { id: string; name: string; type: string; value: string; missing: number }[]
    >`
      SELECT d.id, d.name, d.type::text AS type,
             COALESCE(SUM(GREATEST(b.quantity, 0) * m.purchase_price), 0)::text AS value,
             count(*) FILTER (WHERE b.quantity > 0 AND m.purchase_price IS NULL)::int AS missing
        FROM depot d
        LEFT JOIN stock_balance b ON b.depot_id = d.id
        LEFT JOIN material m ON m.id = b.material_id
       WHERE d.archived_at IS NULL
       GROUP BY d.id
       ORDER BY d.type, d.name`;
    const depots = rows.map((x) => ({
      id: x.id,
      name: x.name,
      type: x.type,
      value: D(x.value).toDecimalPlaces(2).toFixed(2),
      missingPrice: x.missing,
    }));
    return {
      depots,
      total: depots.reduce((s, x) => s.plus(D(x.value)), ZERO).toFixed(2),
      missingPrice: depots.reduce((a, x) => a + x.missingPrice, 0),
    };
  }

  async criticalCount(tx: Tx) {
    const r = await tx.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM material m
       WHERE m.archived_at IS NULL AND m.critical_level IS NOT NULL
         AND COALESCE((SELECT SUM(b.quantity) FROM stock_balance b JOIN depot d ON d.id = b.depot_id AND d.archived_at IS NULL AND d.type = 'CENTRAL' WHERE b.material_id = m.id), 0) < m.critical_level`;
    return r[0]?.n ?? 0;
  }

  private async stockSection(tx: Tx, r: ResolvedRange, withCost: boolean) {
    const critical = await this.criticalCount(tx);
    if (!withCost) return { critical };
    const value = await this.stockValue(tx);
    const snap = await tx.stockValueSnapshot.findMany({
      where: { month: toDay(`${r.from.slice(0, 7)}-01`) },
      select: { value: true },
    });
    return {
      critical,
      value: {
        ...value,
        atPeriodStart: snap.length ? snap.reduce((s, x) => s.plus(x.value), ZERO).toFixed(2) : null,
      },
    };
  }

  async fleetCounts(tx: Tx) {
    return {
      active: await tx.elevator.count({ where: { archivedAt: null, lifecycle: 'ACTIVE' } }),
      installing: await tx.elevator.count({ where: { archivedAt: null, lifecycle: 'INSTALLING' } }),
      archived: await tx.elevator.count({ where: { archivedAt: { not: null } } }),
      // Sözleşmesiz: sözleşme listesindeki "sözleşmesiz asansörler" tanımı (aktif cari, arşivde olmayan bina)
      uncovered: await tx.elevator.count({
        where: {
          archivedAt: null,
          lifecycle: 'ACTIVE',
          building: { archivedAt: null, customer: { status: 'ACTIVE', archivedAt: null } },
          contractElevators: { none: { active: true } },
        },
      }),
    };
  }

  private async elevatorSection(tx: Tx, r: ResolvedRange) {
    const now = await this.fleetCounts(tx);
    const snap = await tx.monthlyFleetSnapshot.findFirst({
      where: { month: toDay(`${r.from.slice(0, 7)}-01`) },
    });
    return {
      ...now,
      atPeriodStart: snap
        ? {
            active: snap.active,
            installing: snap.installing,
            archived: snap.archived,
            uncovered: snap.uncovered,
          }
        : null,
      drill: { path: '/contracts/uncovered', query: {} },
    };
  }

  // ---------------------------------------------------------------- Personel ve SMS

  /** Teknisyen başına tek satır; sıralama ve puan yok (ada göre), bağlam yanında (Aşama 12 kuralı). */
  private async staffSection(tx: Tx, tenantId: string, r: ResolvedRange) {
    const users = await tx.user.findMany({
      where: staffWhere,
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
    if (!users.length) return { items: [] };
    const res = await this.performance.compute(
      tx,
      tenantId,
      users.map((u) => u.id),
      'MONTH',
      r.from.slice(0, 7),
      { from: r.from, to: r.to },
    );
    return {
      items: users
        .map((u) => ({ u, m: res.get(u.id)! }))
        .filter(
          ({ m }) =>
            (m.metrics.maintCompleted ?? 0) +
              (m.metrics.faultResolved ?? 0) +
              (m.context.assignedElevators ?? 0) >
            0,
        )
        .map(({ u, m }) => ({
          user: u,
          maintCompleted: m.metrics.maintCompleted,
          faultResolved: m.metrics.faultResolved,
          avgArrivalMinutes: m.metrics.faultAvgArrivalMinutes,
          unsignedRate: m.metrics.maintUnsignedRate,
          leaveDays: m.context.leaveDays,
          assignedElevators: m.context.assignedElevators,
          onCallWeeks: m.context.onCallWeeks,
        })),
    };
  }

  private async smsSection(tx: Tx, r: ResolvedRange) {
    const a = await tx.message.aggregate({
      where: { channel: 'SMS', status: { in: [...SENT_SMS] }, sentAt: { gte: r.start, lt: r.end } },
      _sum: { segments: true },
      _count: { _all: true },
    });
    return {
      messages: a._count._all,
      segments: a._sum.segments ?? 0,
      drill: { path: '/messages', query: { channel: 'SMS', from: r.from, to: r.to } },
    };
  }
}

/** "2026-12" − n ay. */
function addMonthsText(month: string, n: number) {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}
