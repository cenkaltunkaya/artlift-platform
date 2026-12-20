import { Injectable } from '@nestjs/common';
import {
  addDays,
  average,
  averageMetrics,
  faultsAfterMaintenance,
  faultTimings,
  isInLastDays,
  istanbulDate,
  monthsBetween,
  performanceRange,
  PERFORMANCE_VERSION,
  rate,
  repeatedFaults,
  weekStartOf,
  type PerformancePeriod,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { SettingsService } from '../settings/settings.service.js';
import { staffWhere } from '../oncall/oncall.service.js';

const MIN_AVERAGE_GROUP = 3;
import { dayText, toDay, userRef } from './common.js';

type Rec = { type: 'MAINTENANCE' | 'FAULT' | 'WORK_ORDER' | 'PAYMENT' | 'STOCK_MOVEMENT'; id: string; number: string | null };
export type Metrics = Record<string, number | null>;
type Result = { metrics: Metrics; context: Metrics; records: Record<string, Rec[]> };
const localStart = (d: string) => new Date(`${d}T00:00:00+03:00`);
const minutes = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60_000));
const unregisteredParts = (parts: unknown) => (Array.isArray(parts) ? parts.filter((p) => p && typeof p === 'object' && !(p as { materialId?: string }).materialId).length : 0);

/**
 * Performans (Aşama 12): puan ve sıralama yok, sayılar var; mevcut kayıtlardan canlı hesaplanır (tanımlar
 * `packages/shared` saf fonksiyonlarında). Otomatik karar üretilmez. Teknisyen yalnızca kendi sayılarını ve isimsiz firma
 * ortalamasını görür; başka personelin adı ve sayıları yanıtta hiç yer almaz.
 */
@Injectable()
export class PerformanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  private canSee(auth: AuthContext, userId: string) {
    if (auth.permissions.has('performance.read')) return;
    if (userId === auth.userId && auth.permissions.has('performance.read_own')) return;
    throw Errors.notFound();
  }

  /**
   * Personel listesi için toplu hesap. `range` verilirse dönem yerine bu aralık kullanılır (Aşama 13 yönetim paneli
   * "Personel özeti" aynı hesabı panelin tarih aralığıyla çağırır).
   */
  async compute(tx: Tx, tenantId: string, userIds: string[], period: PerformancePeriod, month: string, range?: { from: string; to: string }): Promise<Map<string, Result>> {
    const s = await this.settings.staffSettings(tenantId);
    const handoverDays = (await this.settings.accountSettings(tenantId)).handoverDays;
    const r = range ? { ...range, months: monthsBetween(range) } : performanceRange(period, month);
    const from = localStart(r.from);
    const to = localStart(addDays(r.to, 1));
    const now = new Date();
    const ids = { in: userIds };

    const maint = await tx.maintenance.findMany({
      where: { status: 'COMPLETED', performedById: ids, completedAt: { gte: from, lt: to } },
      select: { id: true, number: true, elevatorId: true, performedById: true, startedAt: true, completedAt: true, signatureFileId: true, startMethod: true, locationStatus: true, parts: true },
    });
    const assigned = await tx.maintenance.findMany({
      where: { assignedTechnicianId: ids, deletedAt: null, period: { in: r.months.map((m) => toDay(`${m}-01`)) } },
      select: { id: true, number: true, assignedTechnicianId: true, status: true, completedAt: true, period: true },
    });
    // Yalnız teknisyenin sahada (saha formuyla) kapattığı arızalar: ofisten "Arızayı gider" ile kapatılanlar
    // (officeClosedById dolu) teknisyenin çözülen arızasına ve arıza göstergelerine yazılmaz (19.12.2026, Cenk).
    const faults = await tx.fault.findMany({
      where: { status: 'RESOLVED', assigneeId: ids, resolvedAt: { gte: from, lt: to }, officeClosedById: null },
      select: { id: true, number: true, elevatorId: true, assigneeId: true, assignMethod: true, createdAt: true, assignedAt: true, arrivedAt: true, departedAt: true, resolvedAt: true, trapped: true, outOfHours: true, runState: true, signatureFileId: true, startMethod: true, locationStatus: true, parts: true },
    });
    const elevatorIds = [...new Set([...maint.map((m) => m.elevatorId), ...faults.map((f) => f.elevatorId)])];
    const later = elevatorIds.length
      ? await tx.fault.findMany({ where: { elevatorId: { in: elevatorIds }, deletedAt: null, createdAt: { gt: from, lte: new Date(to.getTime() + 30 * 86_400_000) } }, select: { id: true, elevatorId: true, createdAt: true, cause: true, status: true } })
      : [];
    const weeks = await tx.onCallWeek.findMany({ where: { userId: ids, weekStart: { gte: toDay(weekStartOf(r.from)), lte: toDay(r.to) } }, select: { userId: true, weekStart: true } });
    const steps = await tx.workOrderStep.groupBy({ by: ['doneById'], where: { doneById: ids, status: 'DONE', doneAt: { gte: from, lt: to } }, _count: { _all: true } });
    const wos = await tx.workOrder.findMany({ where: { responsibleId: ids, plannedEnd: { gte: toDay(r.from), lte: toDay(r.to) }, status: { not: 'CANCELLED' } }, select: { id: true, number: true, responsibleId: true, plannedEnd: true, completedAt: true } });
    const pays = await tx.payment.findMany({ where: { collectedById: ids, createdAt: { gte: from, lt: to }, reversedAt: null, cashAccount: { type: 'STAFF' } }, select: { id: true, number: true, collectedById: true, createdAt: true, handedOverAt: true } });
    const depots = await tx.depot.findMany({ where: { userId: ids, type: 'VEHICLE' }, select: { id: true, userId: true } });
    const counts = depots.length
      ? await tx.stockMovement.findMany({ where: { type: 'COUNT', deletedAt: null, createdAt: { gte: from, lt: to }, OR: [{ sourceDepotId: { in: depots.map((d) => d.id) } }, { targetDepotId: { in: depots.map((d) => d.id) } }] }, select: { id: true, number: true, sourceDepotId: true, targetDepotId: true, lines: { select: { quantity: true } } } })
      : [];
    const elevCount = await tx.elevator.groupBy({ by: ['maintenanceTechnicianId'], where: { maintenanceTechnicianId: ids, archivedAt: null }, _count: { _all: true } });
    const leaves = await tx.leaveRequest.findMany({ where: { userId: ids, status: 'APPROVED', startDate: { lte: toDay(r.to) }, endDate: { gte: toDay(r.from) } }, select: { userId: true, startDate: true, endDate: true, days: true } });

    const out = new Map<string, Result>();
    for (const uid of userIds) {
      const records: Record<string, Rec[]> = {};
      const rec = (key: string, list: Rec[]) => (records[key] = list);
      const M = (x: { id: string; number: string | null }): Rec => ({ type: 'MAINTENANCE', id: x.id, number: x.number });
      const F = (x: { id: string; number: string }): Rec => ({ type: 'FAULT', id: x.id, number: x.number });

      // Bakım
      const mine = maint.filter((m) => m.performedById === uid);
      const durations = mine.filter((m) => m.startedAt && m.completedAt).map((m) => minutes(m.startedAt!, m.completedAt!));
      const short = mine.filter((m) => m.startedAt && m.completedAt && minutes(m.startedAt, m.completedAt) < s.performance.shortMaintenanceMinutes);
      const unsignedM = mine.filter((m) => !m.signatureFileId);
      const qrM = mine.filter((m) => m.startMethod === 'MANUAL');
      const farM = mine.filter((m) => m.locationStatus === 'FAR' || m.locationStatus === 'MISSING');
      const late = mine.filter((m) => isInLastDays(istanbulDate(m.completedAt!), s.performance.endOfMonthDays));
      const after7 = new Set(faultsAfterMaintenance(mine.map((m) => ({ id: m.id, elevatorId: m.elevatorId, completedAt: m.completedAt! })), later, 7));
      const asg = assigned.filter((a) => a.assignedTechnicianId === uid);
      const asgDone = asg.filter((a) => a.status === 'COMPLETED' && a.completedAt && istanbulDate(a.completedAt).slice(0, 7) === dayText(a.period).slice(0, 7));
      rec('maintCompleted', mine.map(M));
      rec('maintShort', short.map(M));
      rec('maintUnsigned', unsignedM.map(M));
      rec('maintQrSkipped', qrM.map(M));
      rec('maintFar', farM.map(M));
      rec('maintEndOfMonth', late.map(M));
      rec('maintFaultAfter7', mine.filter((m) => after7.has(m.id)).map(M));
      rec('maintAssigned', asg.map(M));
      rec('maintAssignedDone', asgDone.map(M));

      // Arıza
      const fl = faults.filter((f) => f.assigneeId === uid);
      // Süre tanımları firma geneli raporla ortak (packages/shared faultTimings).
      const tm = new Map(fl.map((f) => [f.id, faultTimings(f)]));
      const tim = (f: { id: string }) => tm.get(f.id)!;
      const claim = fl.filter((f) => f.assignMethod === 'CLAIM');
      const claimInHours = claim.filter((f) => !f.outOfHours && f.assignedAt);
      const arrivals = fl.filter((f) => f.arrivedAt && f.assignedAt && !f.trapped);
      const arrivalsTrapped = fl.filter((f) => f.arrivedAt && f.assignedAt && f.trapped);
      const onSite = fl.filter((f) => f.arrivedAt && f.resolvedAt);
      const closed = fl.map((f) => ({ id: f.id, elevatorId: f.elevatorId, resolvedAt: f.resolvedAt! }));
      const rep7 = new Set(repeatedFaults(closed, later, 7));
      const rep30 = new Set(repeatedFaults(closed, later, 30));
      const notWorking = fl.filter((f) => f.runState === 'NOT_WORKING' || f.runState === 'WAITING_PARTS');
      const unsignedF = fl.filter((f) => !f.signatureFileId);
      const qrF = fl.filter((f) => f.startMethod === 'MANUAL');
      const farF = fl.filter((f) => f.locationStatus === 'FAR' || f.locationStatus === 'MISSING');
      const ooh = fl.filter((f) => f.outOfHours);
      const travel = s.attendance.calloutTravelMinutes;
      const calloutMinutes = ooh.reduce((a, f) => {
        const start = f.departedAt ?? (f.arrivedAt ? new Date(f.arrivedAt.getTime() - travel * 60_000) : null);
        return a + (start && f.resolvedAt ? minutes(start, f.resolvedAt) : 0);
      }, 0);
      rec('faultResolved', fl.map(F));
      rec('faultRepeat7', fl.filter((f) => rep7.has(f.id)).map(F));
      rec('faultRepeat30', fl.filter((f) => rep30.has(f.id)).map(F));
      rec('faultNotWorking', notWorking.map(F));
      rec('faultUnsigned', unsignedF.map(F));
      rec('faultQrSkipped', qrF.map(F));
      rec('faultFar', farF.map(F));
      rec('outOfHoursFaults', ooh.map(F));

      // İş emri, tahsilat, stok
      const woMine = wos.filter((w) => w.responsibleId === uid);
      const woLate = woMine.filter((w) => w.plannedEnd && (w.completedAt ? istanbulDate(w.completedAt) : istanbulDate(now)) > dayText(w.plannedEnd));
      rec('overdueResponsible', woLate.map((w) => ({ type: 'WORK_ORDER', id: w.id, number: w.number })));
      const pm = pays.filter((p) => p.collectedById === uid);
      const handed = pm.filter((p) => p.handedOverAt);
      const overdue = pm.filter((p) => ((p.handedOverAt ?? now).getTime() - p.createdAt.getTime()) / 86_400_000 > handoverDays);
      rec('handoverOverdue', overdue.map((p) => ({ type: 'PAYMENT', id: p.id, number: p.number })));
      const myDepots = new Set(depots.filter((d) => d.userId === uid).map((d) => d.id));
      const diffs = counts.filter((c) => (myDepots.has(c.sourceDepotId ?? '') || myDepots.has(c.targetDepotId ?? '')) && c.lines.some((l) => !l.quantity.isZero()));
      rec('countDifferences', diffs.map((c) => ({ type: 'STOCK_MOVEMENT', id: c.id, number: c.number })));
      const unreg = [...mine.map((m) => ({ rec: M(m), n: unregisteredParts(m.parts) })), ...fl.map((f) => ({ rec: F(f), n: unregisteredParts(f.parts) }))].filter((x) => x.n > 0);
      rec('unregisteredParts', unreg.map((x) => x.rec));

      const weeksMine = weeks.filter((w) => w.userId === uid);
      const leaveDays = leaves.filter((l) => l.userId === uid).reduce((a, l) => a + Number(l.days.toFixed(1)), 0);
      out.set(uid, {
        metrics: {
          maintCompleted: mine.length,
          maintAssigned: asg.length,
          maintAssignedDone: asgDone.length,
          maintAssignedRate: rate(asgDone.length, asg.length),
          maintAvgMinutes: average(durations),
          maintShort: short.length,
          maintUnsignedRate: rate(unsignedM.length, mine.length),
          maintQrSkipRate: rate(qrM.length, mine.length),
          maintFarRate: rate(farM.length, mine.length),
          maintEndOfMonthRate: rate(late.length, mine.length),
          maintFaultAfter7: after7.size,
          faultResolved: fl.length,
          faultByClaim: claim.length,
          faultByAssign: fl.filter((f) => f.assignMethod === 'ASSIGN').length,
          faultByOnCall: fl.filter((f) => f.assignMethod === 'ON_CALL').length,
          faultByField: fl.filter((f) => f.assignMethod === 'FIELD').length,
          faultAvgClaimMinutes: average(claimInHours.map((f) => tim(f).claim!)),
          faultAvgArrivalMinutes: average(arrivals.map((f) => tim(f).arrival!)),
          faultAvgArrivalTrappedMinutes: average(arrivalsTrapped.map((f) => tim(f).arrival!)),
          faultAvgOnSiteMinutes: average(onSite.map((f) => tim(f).onSite!)),
          faultRepeat7: rep7.size,
          faultRepeat30: rep30.size,
          faultNotWorkingRate: rate(notWorking.length, fl.length),
          faultUnsignedRate: rate(unsignedF.length, fl.length),
          faultQrSkipRate: rate(qrF.length, fl.length),
          faultFarRate: rate(farF.length, fl.length),
          onCallWeeks: weeksMine.length,
          outOfHoursFaults: ooh.length,
          calloutMinutes,
          stepsDone: steps.find((x) => x.doneById === uid)?._count._all ?? 0,
          overdueResponsible: woLate.length,
          avgHandoverHours: average(handed.map((p) => Math.round((p.handedOverAt!.getTime() - p.createdAt.getTime()) / 3_600_000))),
          handoverOverdue: overdue.length,
          countDifferences: diffs.length,
          unregisteredParts: unreg.reduce((a, x) => a + x.n, 0),
        },
        context: {
          assignedElevators: elevCount.find((e) => e.maintenanceTechnicianId === uid)?._count._all ?? 0,
          leaveDays,
          onCallWeeks: weeksMine.length,
        },
        records,
      });
    }
    return out;
  }

  private async staffIds(tx: Tx) {
    return tx.user.findMany({ where: staffWhere, ...userRef, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] });
  }

  /** Personel karşılaştırma listesi (performance.read). */
  async list(auth: AuthContext, period: PerformancePeriod, month: string) {
    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const users = await this.staffIds(tx);
        const res = await this.compute(tx, auth.tenantId, users.map((u) => u.id), period, month);
        return { period, month, range: performanceRange(period, month), version: PERFORMANCE_VERSION, items: users.map((u) => ({ user: u, metrics: res.get(u.id)!.metrics, context: res.get(u.id)!.context })) };
      },
      { timeoutMs: 60_000 },
    );
  }

  /** Bir personelin sayıları (performance.read veya kendisi + read_own). */
  async user(auth: AuthContext, userId: string, period: PerformancePeriod, month: string) {
    this.canSee(auth, userId);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const u = await tx.user.findFirst({ where: { id: userId, roleAssignments: { some: { role: { side: 'COMPANY' } } } }, ...userRef });
      if (!u) throw Errors.notFound();
      const r = (await this.compute(tx, auth.tenantId, [userId], period, month)).get(userId)!;
      return { user: u, period, month, range: performanceRange(period, month), version: PERFORMANCE_VERSION, metrics: r.metrics, context: r.context };
    });
  }

  /** Sayıya dokununca o sayıyı oluşturan kayıtlar. */
  async records(auth: AuthContext, userId: string, period: PerformancePeriod, month: string, metric: string) {
    this.canSee(auth, userId);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = (await this.compute(tx, auth.tenantId, [userId], period, month)).get(userId)!;
      const list = r.records[metric];
      if (!list) throw Errors.badRequest('UNKNOWN_METRIC');
      return { metric, items: list };
    });
  }

  /**
   * "Performansım": kendi sayıları + firma ortalaması (isimsiz; ortalamaya dönemde bakım veya arızası olan personel
   * girer). Yanıtta başka personelin adı, kimliği veya tek tek sayıları yoktur.
   */
  async mine(auth: AuthContext, period: PerformancePeriod, month: string) {
    if (!auth.permissions.has('performance.read_own') && !auth.permissions.has('performance.read')) throw Errors.forbidden();
    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const users = await this.staffIds(tx);
        const ids = [...new Set([auth.userId, ...users.map((u) => u.id)])];
        const res = await this.compute(tx, auth.tenantId, ids, period, month);
        const own = res.get(auth.userId)!;
        const active = [...res.values()].filter((r) => (r.metrics.maintCompleted ?? 0) + (r.metrics.faultResolved ?? 0) > 0);
        return {
          period,
          month,
          range: performanceRange(period, month),
          version: PERFORMANCE_VERSION,
          metrics: own.metrics,
          context: own.context,
          // Küçük ekipte ortalamadan başkasının sayıları çıkarılmasın diye en az 3 aktif personel gerekir (KVKK).
          companyAverage: active.length >= MIN_AVERAGE_GROUP ? averageMetrics(active.map((r) => r.metrics)) : null,
          companyAverageCount: active.length >= MIN_AVERAGE_GROUP ? active.length : 0,
        };
      },
      { timeoutMs: 60_000 },
    );
  }
}
