import { Injectable } from '@nestjs/common';
import {
  addMonths,
  durationStats,
  faultTargetMinutes,
  faultTargetStatus,
  faultTimings,
  istanbulDate,
  OPEN_FAULT_STATUSES,
  percentChange,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { isAssignedScope } from '../field/assigned-scope.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { StaffService } from '../staff/staff.service.js';
import { NOT_STARTED_WHERE } from '../quotes/quote.service.js';
import { formatMoney } from '../quotes/quote.pdf.js';
import { DashboardService } from './dashboard.service.js';
import { PROFIT_PERMISSIONS, ProfitService } from './profit.service.js';
import { ReportExportService } from './report-export.service.js';
import { boundsOf, D, has, requireAll, t, toDay, ZERO, type ResolvedRange } from './report-common.js';
import { renderReportPdf, type PdfBlock } from './report.pdf.js';
import type { Prisma } from '../generated/prisma/client.js';

/** Geçen ayla kıyas: değer, geçen ayın değeri ve yüzde değişim (önceki yoksa/sıfırsa null). */
export interface Vs<T extends string | number | null = string | number | null> {
  value: T;
  previous: T;
  change: number | null;
}
const vs = <T extends string | number | null>(value: T, previous: T): Vs<T> => ({
  value,
  previous,
  change: percentChange(value, previous),
});

/** Onaylar kutusundaki kaynaklar (web `lib/approval-inbox.ts` ile aynı izinler ve süzgeçler). */
const STAFF_APPROVAL_PERMS = ['leave.approve', 'advance.manage', 'expense.approve', 'attendance.manage'] as const;

/** Ay dönemi: Türkiye günüyle ayın ilk günü → son günü; sınırlar İstanbul saatiyle (00:00 +03). */
function monthRange(month: string): ResolvedRange {
  const from = `${month}-01`;
  const to = addMonths(from, 1);
  const last = new Date(Date.parse(`${to}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return boundsOf({ from, to: last });
}

export type MonthOverview = Awaited<ReturnType<MonthOverviewService['overview']>>;

/**
 * Ar-Ge tur 9 — patronun ay özeti (docs/01 "Ar-Ge tur 9 (yönetim özeti)"). Yeni veri tutmaz; sayılar mevcut rapor
 * tanımlarından gelir: ciro ve tahsilat yönetim paneliyle, kâr kârlılık raporuyla, beklenen gelir bakım borcunun
 * yazıldığı sözleşme fiyatı kuralıyla, onay sayısı Onaylar kutusuyla aynıdır. Kapı izni `report.dashboard` (varsayılan
 * yalnız firma sahibi); her bölüm ayrıca kendi modül iznine bağlıdır, kâr satırı kârlılık izinleri + harcama onayı ister.
 * İç belgedir: müşteri tarafına (portal/PDF/e-posta) gitmez.
 */
@Injectable()
export class MonthOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dashboard: DashboardService,
    private readonly profit: ProfitService,
    private readonly maintenance: MaintenanceService,
    private readonly settings: SettingsService,
    private readonly staff: StaffService,
    private readonly exports: ReportExportService,
  ) {}

  async overview(auth: AuthContext, q: { month?: string }) {
    requireAll(auth, ['report.dashboard']);
    if (isAssignedScope(auth)) throw Errors.forbidden();
    const today = istanbulDate();
    const thisMonth = today.slice(0, 7);
    const month = q.month && q.month <= thisMonth ? q.month : thisMonth;
    const current = month === thisMonth;
    const prevMonth = addMonths(`${month}-01`, -1).slice(0, 7);
    const r = monthRange(month);
    const p = monthRange(prevMonth);
    const now = new Date();
    const tenantId = auth.tenantId;
    if (current && has(auth, 'maintenance.read')) await this.maintenance.ensurePeriod(tenantId, thisMonth);
    const targets = has(auth, 'fault.read') ? (await this.settings.faultSettings(tenantId)).targets : null;

    const base = await this.prisma.tx(
      tenantId,
      async (tx) => {
        const maintenance = has(auth, 'maintenance.read')
          ? await (async () => {
              const [c, pc] = [await this.maintenance.monthCounts(tx, month), await this.maintenance.monthCounts(tx, prevMonth)];
              return {
                planned: vs(c.total, pc.total),
                completed: vs(c.completed, pc.completed),
                skipped: vs(c.skipped, pc.skipped),
                overdue: vs(await this.overdueMaintenance(tx, month, r, current, today), await this.overdueMaintenance(tx, prevMonth, p, false, today)),
              };
            })()
          : null;
        const faults = targets
          ? await (async () => {
              const [c, pc] = [await this.faultStats(tx, r, current, targets, now), await this.faultStats(tx, p, false, targets, now)];
              return {
                opened: vs(c.opened, pc.opened),
                closed: vs(c.closed, pc.closed),
                open: vs(c.open, pc.open),
                trapped: vs(c.trapped, pc.trapped),
                avgArrivalMinutes: vs(c.avgArrival, pc.avgArrival),
                overTarget: vs(c.overTarget, pc.overTarget),
                arrivalCount: c.arrivalCount,
              };
            })()
          : null;
        const expectedMonthly = has(auth, 'contract.read')
          ? await (async () => {
              const [c, pc] = [await this.expectedMonthly(tx, tenantId, current ? today : r.to), await this.expectedMonthly(tx, tenantId, p.to)];
              return { ...vs(c.total.toFixed(2), pc.total.toFixed(2)), elevators: c.elevators };
            })()
          : null;
        const revenue = has(auth, 'account.read')
          ? [await this.dashboard.revenue(tx, tenantId, r), await this.dashboard.revenue(tx, tenantId, p)]
          : null;
        const payments = has(auth, 'payment.read') ? [await this.payments(tx, r), await this.payments(tx, p)] : null;
        const expenses = has(auth, 'expense.approve') ? [await this.expenses(tx, r), await this.expenses(tx, p)] : null;
        const advances = has(auth, 'advance.manage') ? [await this.advances(tx, r), await this.advances(tx, p)] : null;
        return { maintenance, faults, expectedMonthly, revenue, payments, expenses, advances };
      },
      { timeoutMs: 60_000 },
    );

    const rate = (pay: Prisma.Decimal, gross: Prisma.Decimal) =>
      gross.isZero() ? null : Number(pay.dividedBy(gross).times(100).toDecimalPlaces(1).toFixed(1));
    const [rev, prevRev] = base.revenue ?? [];
    const [pay, prevPay] = base.payments ?? [];
    const [exp, prevExp] = base.expenses ?? [];
    const [adv, prevAdv] = base.advances ?? [];

    return {
      month,
      previousMonth: prevMonth,
      current,
      period: { from: r.from, to: r.to },
      generatedAt: now,
      work: {
        maintenance: base.maintenance,
        faults: base.faults,
        // Bekleyen onay anlık bir sayıdır: yalnız içinde bulunulan ayda gösterilir.
        approvals: current ? await this.approvalCount(auth) : null,
      },
      money: {
        expectedMonthly: base.expectedMonthly,
        revenue: rev && prevRev ? vs(rev.net.toFixed(2), prevRev.net.toFixed(2)) : null,
        revenueGross: rev && prevRev ? vs(rev.gross.toFixed(2), prevRev.gross.toFixed(2)) : null,
        payments: pay && prevPay ? { ...vs(pay.total.toFixed(2), prevPay.total.toFixed(2)), count: pay.count } : null,
        collectionRate: rev && prevRev && pay && prevPay ? vs(rate(pay.total, rev.gross), rate(prevPay.total, prevRev.gross)) : null,
        staffExpense: exp && prevExp ? { ...vs(exp.total.toFixed(2), prevExp.total.toFixed(2)), count: exp.count } : null,
        advancesPaid: adv && prevAdv ? { ...vs(adv.total.toFixed(2), prevAdv.total.toFixed(2)), count: adv.count } : null,
        profit: await this.realProfit(auth, r, p),
      },
    };
  }

  /**
   * Geciken bakım. İçinde bulunulan ay: bakım listesindeki "Gecikti" ile aynı (yapılmamış ve planlanan günü geçmiş ya
   * da önceki aydan kalmış). Geçmiş ay: o ayın bakımlarından ay sonunda hâlâ yapılmamış olanlar (sonradan yapılsa da).
   * Arşivlenen/montaja alınan asansörün yapılmamış bakımı sayılmaz (liste kuralı).
   */
  private overdueMaintenance(tx: Tx, month: string, r: ResolvedRange, current: boolean, today: string) {
    const active = { elevator: { archivedAt: null, lifecycle: 'ACTIVE' as const } };
    if (current)
      return tx.maintenance.count({
        where: {
          deletedAt: null,
          status: { not: 'COMPLETED' },
          ...active,
          OR: [{ period: toDay(`${month}-01`), plannedDate: { lt: toDay(today) } }, { period: { lt: toDay(`${month}-01`) } }],
        },
      });
    return tx.maintenance.count({
      where: {
        deletedAt: null,
        period: toDay(`${month}-01`),
        OR: [{ status: { not: 'COMPLETED' }, ...active }, { status: 'COMPLETED', completedAt: { gte: r.end } }],
      },
    });
  }

  /**
   * Arıza sayıları (silinenler hariç). Açılan: ayda açılan, iptal edilmeyen. Kapanan: ayda giderilen. Açık: içinde
   * bulunulan ayda şu an açık olanlar; geçmiş ayda ay sonunda açık kalanlar. Ortalama varış: yönetim paneli tanımı
   * (`faultTimings`: atama/üstlenme → varış), ayda açılan arızalarda. Hedefi aşan: ayda açılan arızalardan sahaya
   * geç varılan ya da hâlâ varılmamış ve süresi geçmiş olanlar (tur 8 hedef süresi, `faultTargetStatus`).
   */
  private async faultStats(tx: Tx, r: ResolvedRange, current: boolean, targets: Parameters<typeof faultTargetMinutes>[1], now: Date) {
    const rows = await tx.fault.findMany({
      where: { deletedAt: null, status: { not: 'CANCELLED' }, createdAt: { gte: r.start, lt: r.end } },
      select: {
        status: true,
        trapped: true,
        urgent: true,
        createdAt: true,
        assignedAt: true,
        arrivedAt: true,
        resolvedAt: true,
        postponedUntil: true,
        assignMethod: true,
        outOfHours: true,
      },
    });
    const arrival = durationStats(rows.map((f) => faultTimings(f).arrival));
    const overTarget = rows.filter((f) => {
      const st = faultTargetStatus(f, faultTargetMinutes(f, targets), now);
      return st?.state === 'LATE' || st?.state === 'OVERDUE';
    }).length;
    const open = current
      ? await tx.fault.count({ where: { deletedAt: null, status: { in: [...OPEN_FAULT_STATUSES] } } })
      : await tx.fault.count({
          where: {
            deletedAt: null,
            createdAt: { lt: r.end },
            AND: [
              { OR: [{ resolvedAt: null }, { resolvedAt: { gte: r.end } }] },
              { OR: [{ cancelledAt: null }, { cancelledAt: { gte: r.end } }] },
              { OR: [{ status: { not: 'CANCELLED' } }, { cancelledAt: { not: null } }] },
            ],
          },
        });
    return {
      opened: rows.length,
      trapped: rows.filter((f) => f.trapped).length,
      closed: await tx.fault.count({ where: { deletedAt: null, status: 'RESOLVED', resolvedAt: { gte: r.start, lt: r.end } } }),
      open,
      avgArrival: arrival.avg,
      arrivalCount: arrival.count,
      overTarget,
    };
  }

  /**
   * Sözleşmelerden beklenen aylık gelir: referans günde (içinde bulunulan ay için bugün, geçmiş ay için ayın son günü)
   * geçerli sözleşme fiyatlarının toplamı (TL; KDV hariç, sözleşmede yazdığı gibi). Asansör başına bakım borcunu yazan
   * `contractPriceOn` ile aynı kural: sözleşme taslak değil, gün sözleşme aralığında, feshedilmemiş, asansör çıkarılmamış.
   */
  private async expectedMonthly(tx: Tx, tenantId: string, day: string) {
    const rows = await tx.$queryRaw<{ total: string | null; n: number }[]>`
      SELECT SUM(x.monthly_price)::text AS total, count(*)::int AS n FROM (
        SELECT DISTINCT ON (ce.elevator_id) p.monthly_price, p.currency
          FROM contract_price p
          JOIN contract_elevator ce ON ce.id = p.contract_elevator_id
          JOIN contract c ON c.id = ce.contract_id
         WHERE c.tenant_id = ${tenantId}::uuid
           AND c.status IN ('ACTIVE', 'EXPIRED', 'TERMINATED')
           AND c.start_date <= ${day}::date AND c.end_date >= ${day}::date
           AND (c.terminated_on IS NULL OR c.terminated_on >= ${day}::date)
           AND (ce.removed_on IS NULL OR ce.removed_on > ${day}::date)
         ORDER BY ce.elevator_id, c.start_date DESC,
                  CASE WHEN p.valid_from <= ${day}::date THEN 0 ELSE 1 END,
                  CASE WHEN p.valid_from <= ${day}::date THEN p.valid_from END DESC NULLS LAST,
                  p.valid_from ASC
      ) x WHERE x.currency = 'TRY'`;
    return { total: D(rows[0]?.total ?? 0), elevators: rows[0]?.n ?? 0 };
  }

  /** Tahsilat: ayda giren TL (makbuz günü), ters kaydedilenler hariç. Döviz tahsilatı TL toplamına karışmaz. */
  private async payments(tx: Tx, r: ResolvedRange) {
    const a = await tx.payment.aggregate({
      where: { reversedAt: null, currency: 'TRY', paidOn: { gte: toDay(r.from), lte: toDay(r.to) } },
      _sum: { amount: true },
      _count: { _all: true },
    });
    return { total: a._sum.amount ?? ZERO, count: a._count._all };
  }

  /** Personel harcaması: harcama günü bu ayda olan, onaylanmış, silinmemiş TL harcamalar (Harcamalar listesiyle aynı kayıtlar). */
  private async expenses(tx: Tx, r: ResolvedRange, onlyNotWorkOrder = false) {
    const a = await tx.expense.aggregate({
      where: {
        deletedAt: null,
        status: 'APPROVED',
        currency: 'TRY',
        spentOn: { gte: toDay(r.from), lte: toDay(r.to) },
        ...(onlyNotWorkOrder ? { OR: [{ refType: null }, { refType: { not: 'WORK_ORDER' } }] } : {}),
      },
      _sum: { amount: true },
      _count: { _all: true },
    });
    return { total: a._sum.amount ?? ZERO, count: a._count._all };
  }

  /** Verilen avans: ayda ödenen (ödendi / kapandı) TL avanslar. Maaştan düştüğü için gidere sayılmaz; bilgi satırı. */
  private async advances(tx: Tx, r: ResolvedRange) {
    const a = await tx.advance.aggregate({
      where: {
        deletedAt: null,
        status: { in: ['PAID', 'CLOSED'] },
        currency: 'TRY',
        paidOn: { gte: toDay(r.from), lte: toDay(r.to) },
      },
      _sum: { amount: true },
      _count: { _all: true },
    });
    return { total: a._sum.amount ?? ZERO, count: a._count._all };
  }

  /**
   * Gerçek kâr = kârlılık raporunun kârı (ciro − bakım/arıza malzeme maliyeti − teslim edilen iş emrinin malzemesi ve
   * iş emrine bağlı onaylı harcamaları) − iş emrine bağlı olmayan onaylı personel harcamaları (ikinci kez düşülmesin
   * diye iş emrine bağlı harcama burada yok). İşçilik/maaş sistemde tutulmadığı için dahil değildir.
   * Yalnız kârlılık izinleri (report.profit + stock.view_cost + workorder.view_cost + quote.view_cost) ve harcama onayı olana döner.
   */
  private async realProfit(auth: AuthContext, r: ResolvedRange, p: ResolvedRange) {
    if (!PROFIT_PERMISSIONS.every((x) => has(auth, x)) || !has(auth, 'expense.approve')) return null;
    const one = async (x: ResolvedRange) => {
      const rep = await this.profit.report(auth, { view: 'customer', period: 'custom', from: x.from, to: x.to });
      const other = await this.prisma.tx(auth.tenantId, (tx) => this.expenses(tx, x, true));
      return {
        revenue: D(rep.totals.revenue),
        cost: D(rep.totals.cost),
        other: other.total,
        profit: D(rep.totals.profit).minus(other.total),
        costMissing: rep.items.some((i) => i.costMissing),
        estimated: rep.items.some((i) => i.estimated),
      };
    };
    const [c, pc] = [await one(r), await one(p)];
    return {
      revenue: c.revenue.toFixed(2),
      materialCost: vs(c.cost.toFixed(2), pc.cost.toFixed(2)),
      otherExpense: c.other.toFixed(2),
      realProfit: vs(c.profit.toFixed(2), pc.profit.toFixed(2)),
      costMissing: c.costMissing,
      estimated: c.estimated,
      laborIncluded: false,
    };
  }

  /**
   * Onaylar kutusundaki sayı: kişinin yetkisi olan kaynakların toplamı (izin/avans/harcama/tahmini çıkış, fiyat bekleyen
   * parça, işe dönüşmemiş onaylı teklif, portal kaydı, onay bekleyen denetim, işlenemeyen saha kaydı, hesap silme
   * talebi). Web `lib/approval-inbox.ts` ile aynı kaynaklar; hiçbirini göremeyene null.
   */
  async approvalCount(auth: AuthContext): Promise<number | null> {
    const seeStaff = STAFF_APPROVAL_PERMS.some((x) => has(auth, x));
    const any =
      seeStaff ||
      ['quote.create', 'quote.read', 'portal.manage', 'inspection.manage', 'field.unprocessed', 'user.archive'].some((x) =>
        auth.permissions.has(x),
      );
    if (!any) return null;
    let total = 0;
    if (seeStaff) {
      const a = await this.staff.approvals(auth);
      total += a.leaves.length + a.advances.length + a.expenses.length + a.estimatedCheckOuts.length;
    }
    total += await this.prisma.tx(auth.tenantId, async (tx) => {
      let n = 0;
      if (has(auth, 'quote.create')) n += await tx.faultPartRequest.count({ where: { status: 'AWAITING_PRICE' } });
      if (has(auth, 'quote.read')) n += await tx.quote.count({ where: NOT_STARTED_WHERE });
      if (has(auth, 'portal.manage'))
        n += await tx.user.count({
          where: { status: 'PENDING', archivedAt: null, roleAssignments: { some: { role: { side: 'CUSTOMER', archivedAt: null } } } },
        });
      if (has(auth, 'inspection.manage')) n += await tx.inspection.count({ where: { archivedAt: null, status: 'PENDING_APPROVAL' } });
      if (has(auth, 'field.unprocessed')) n += await tx.fieldUnprocessed.count({ where: { status: 'OPEN' } });
      if (has(auth, 'user.archive')) n += await tx.accountDeletionRequest.count({ where: { status: 'OPEN' } });
      return n;
    });
    return total;
  }

  // ---------------------------------------------------------------- PDF (iç belge)

  async pdf(auth: AuthContext, q: { month?: string }, ip: string) {
    const d = await this.overview(auth, q);
    const s = await this.settings.get(auth.tenantId);
    const logo = s.logoFileId ? await this.settings.logoBuffer(auth.tenantId) : null;
    const u = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { locale: true } }),
    );
    const L = u.locale;
    const loc = L === 'tr' ? 'tr' : 'en';
    const dash = '—';
    const money = (v: string | null | undefined) => (v === null || v === undefined ? dash : formatMoney(v, loc, 'TRY'));
    const num = (v: string | number | null | undefined) =>
      v === null || v === undefined ? dash : String(v).replace('.', loc === 'tr' ? ',' : '.');
    const pct = (v: number | null | undefined) => (v === null || v === undefined ? dash : `%${num(v)}`);
    const change = (v: number | null) => (v === null ? dash : `${v > 0 ? '+' : ''}${num(v)}%`);
    const row = <T extends string | number | null>(key: string, c: Vs<T>, f: (v: T) => string): [string, string] => [
      t(L, `reports.monthOverview.${key}`),
      `${f(c.value)}  (${t(L, 'reports.monthOverview.previous')}: ${f(c.previous)}, ${change(c.change)})`,
    ];
    const blocks: PdfBlock[] = [];
    const w = d.work;
    if (w.maintenance || w.faults || w.approvals !== null) {
      blocks.push({ heading: t(L, 'reports.monthOverview.work') });
      const pairs: [string, string][] = [];
      if (w.maintenance) {
        pairs.push(row('maintenanceCompleted', w.maintenance.completed, num));
        pairs.push(row('maintenancePlanned', w.maintenance.planned, num));
        pairs.push(row('maintenanceOverdue', w.maintenance.overdue, num));
      }
      if (w.faults) {
        pairs.push(row('faultsOpened', w.faults.opened, num));
        pairs.push(row('faultsClosed', w.faults.closed, num));
        pairs.push(row(d.current ? 'faultsOpenNow' : 'faultsOpenEnd', w.faults.open, num));
        pairs.push(row('faultsTrapped', w.faults.trapped, num));
        pairs.push(row('avgArrival', w.faults.avgArrivalMinutes, (v) => (v === null ? dash : `${num(v)} ${t(L, 'reports.pdf.minutes')}`)));
        pairs.push(row('overTarget', w.faults.overTarget, num));
      }
      if (w.approvals !== null) pairs.push([t(L, 'reports.monthOverview.approvals'), num(w.approvals)]);
      blocks.push({ pairs });
    }
    const m = d.money;
    if (m.expectedMonthly || m.revenue || m.payments || m.staffExpense || m.advancesPaid || m.profit) {
      blocks.push({ heading: t(L, 'reports.monthOverview.money') });
      const pairs: [string, string][] = [];
      if (m.expectedMonthly) pairs.push(row('expectedMonthly', m.expectedMonthly, money));
      if (m.revenue) pairs.push(row('revenue', m.revenue, money));
      if (m.payments) pairs.push(row('payments', m.payments, money));
      if (m.collectionRate) pairs.push(row('collectionRate', m.collectionRate, pct));
      if (m.staffExpense) pairs.push(row('staffExpense', m.staffExpense, money));
      if (m.advancesPaid) pairs.push(row('advancesPaid', m.advancesPaid, money));
      if (m.profit) {
        pairs.push(row('materialCost', m.profit.materialCost, money));
        pairs.push([t(L, 'reports.monthOverview.otherExpense'), money(m.profit.otherExpense)]);
        pairs.push(row('realProfit', m.profit.realProfit, money));
      }
      blocks.push({ pairs });
      if (m.profit) blocks.push({ note: t(L, 'reports.monthOverview.profitNote') });
      if (m.profit?.costMissing) blocks.push({ note: t(L, 'reports.monthOverview.costMissing') });
    }
    blocks.push({ note: t(L, 'reports.monthOverview.vatNote') });
    const buffer = await renderReportPdf({
      locale: L,
      company: { name: s.companyName, phone: s.phone, email: s.email, address: s.address, taxOffice: s.taxOffice, taxNumber: s.taxNumber, logo, color: s.primaryColor },
      title: t(L, 'reports.monthOverview.title'),
      lines: [d.month, `${t(L, 'reports.pdf.printedOn')}: ${istanbulDate()}`],
      blocks,
      footer: t(L, 'reports.pdf.confidential'),
    });
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.exports.logExport(
        tx,
        auth,
        {
          report: 'month-overview',
          filters: { month: d.month },
          rows: null,
          personal: false,
          hasContact: false,
          hasCost: !!m.profit,
          format: 'pdf',
        },
        ip,
        undefined,
        'report.pdf',
      ),
    );
    return { buffer, filename: `ay-ozeti_${d.month}.pdf` };
  }
}
