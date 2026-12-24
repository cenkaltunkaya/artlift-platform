import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import type { Prisma } from '../generated/prisma/client.js';
import { dayOrNull, moneyText } from '../contracts/common.js';
import { assignedElevatorIds, customerScopeWhere, isAssignedScope } from '../field/assigned-scope.js';

/**
 * Cari kartı "İş geçmişi" (24.12.2026, Cenk; docs/01 "Cari kartı — İş geçmişi"): carinin aktif ve tamamlanan
 * şantiyeleri, tamirat işleri, giderilmiş arızaları (eski ayrı "Geçmiş arızalar" kartı), parça değişimleri ve yedek
 * parça satışları tek uçta, gruplar halinde.
 * Her grup kendi okuma iznine bağlıdır; izni olmayan grubun anahtarı yanıtta hiç yer almaz. Hiçbir grup izni yoksa 403.
 * İç maliyet (alış fiyatı, maliyet toplamı, stok hareket maliyeti) hiçbir grupta yoktur; satış tutarı yalnız teklif
 * gruplarında (quote.read). Kapsamlı kişi (ASSIGNED) yalnız kapsamındaki asansörlerin kayıtlarını görür.
 */
const LIMIT = 50;
const OPEN = ['TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD'] as const;
const DONE = ['COMPLETED', 'DELIVERED'] as const;

type Part = { name: string; quantity: number; unit?: string | null };
const partsOf = (v: Prisma.JsonValue): Part[] =>
  Array.isArray(v)
    ? v.flatMap((p) => (p && typeof p === 'object' && !Array.isArray(p) && typeof p.name === 'string' ? [{ name: p.name, quantity: Number(p.quantity ?? 0), unit: typeof p.unit === 'string' ? p.unit : null }] : []))
    : [];
const fullName = (u: { firstName: string; lastName: string } | null | undefined) => (u ? `${u.firstName} ${u.lastName}`.trim() : null);
const DESCRIPTION_MAX = 200;
const NOT_EMPTY_PARTS = { NOT: { parts: { equals: [] } } } as const;

@Injectable()
export class CustomerHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  get(auth: AuthContext, customerId: string) {
    const can = (p: string) => auth.permissions.has(p);
    const sites = can('workorder.read') || can('workorder.manage');
    const faults = can('fault.read');
    const maint = can('maintenance.read');
    const quotes = can('quote.read');
    if (!sites && !faults && !maint && !quotes) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await tx.customer.findFirst({ where: { AND: [{ id: customerId }, await customerScopeWhere(tx, auth)] }, select: { id: true } });
      if (!c) throw Errors.notFound();
      const scoped = isAssignedScope(auth) ? [...(await assignedElevatorIds(tx, auth.userId))] : null;
      const elevators = await tx.elevator.findMany({
        where: { building: { customerId }, ...(scoped ? { id: { in: scoped } } : {}) },
        select: { id: true, code: true, name: true, building: { select: { name: true } } },
      });
      const elevatorMap = new Map(elevators.map((e) => [e.id, { id: e.id, code: e.code, name: e.name, building: e.building.name }]));
      const elevatorIds = [...elevatorMap.keys()];
      const out: Record<string, unknown> = {};
      if (sites) {
        out.active = await this.sites(tx, customerId, [...OPEN], null, scoped, elevatorMap);
        out.revisions = await this.sites(tx, customerId, [...DONE], 'REVISION', scoped, elevatorMap);
        out.installations = await this.sites(tx, customerId, [...DONE], 'INSTALLATION', scoped, elevatorMap);
      }
      if (faults) out.faults = await this.faults(tx, elevatorIds, elevatorMap);
      if (faults || maint) out.parts = await this.parts(tx, elevatorIds, elevatorMap, faults, maint);
      if (quotes) {
        const where = (type: 'REPAIR' | 'PARTS'): Prisma.QuoteWhereInput => ({
          customerId,
          type,
          deletedAt: null,
          ...(type === 'REPAIR' ? { status: { in: ['APPROVED', 'CONVERTED'] } } : { status: 'CONVERTED', workDoneAt: { not: null } }),
          ...(scoped ? { OR: [{ elevatorIds: { hasSome: scoped } }, { fault: { elevatorId: { in: scoped } } }] } : {}),
        });
        out.repairs = await this.repairs(tx, where('REPAIR'), faults, elevatorMap);
        out.partSales = await this.partSales(tx, where('PARTS'), elevatorMap);
      }
      return out;
    });
  }

  private async sites(tx: Tx, customerId: string, statuses: string[], type: 'REVISION' | 'INSTALLATION' | null, scoped: string[] | null, elevators: Map<string, Elevator>) {
    const done = statuses.includes('DELIVERED');
    const where: Prisma.WorkOrderWhereInput = {
      customerId,
      ...(type ? { type } : {}),
      deletedAt: null,
      status: { in: statuses as Prisma.EnumWorkOrderStatusFilter['in'] },
      ...(scoped ? { OR: [{ elevatorIds: { hasSome: scoped } }, { createdElevatorId: { in: scoped } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      tx.workOrder.findMany({
        where,
        select: {
          id: true,
          number: true,
          type: true,
          status: true,
          priority: true,
          holdReason: true,
          title: true,
          plannedStart: true,
          plannedEnd: true,
          completedAt: true,
          deliveredAt: true,
          warrantyUntil: true,
          elevatorIds: true,
          createdElevatorId: true,
          building: { select: { id: true, name: true } },
        },
        orderBy: done ? [{ completedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }] : [{ priority: 'asc' }, { plannedStart: { sort: 'asc', nulls: 'first' } }, { id: 'desc' }],
        take: LIMIT,
      }),
      tx.workOrder.count({ where }),
    ]);
    const items = rows.map((w) => ({
      id: w.id,
      number: w.number,
      type: w.type,
      status: w.status,
      priority: w.priority,
      holdReason: w.holdReason,
      title: w.title,
      building: w.building,
      elevators: [...new Set([...w.elevatorIds, ...(w.createdElevatorId ? [w.createdElevatorId] : [])])].map((id) => elevators.get(id)).filter((e) => e !== undefined),
      plannedStart: dayOrNull(w.plannedStart),
      plannedEnd: dayOrNull(w.plannedEnd),
      completedAt: w.completedAt,
      deliveredAt: w.deliveredAt,
      warrantyUntil: dayOrNull(w.warrantyUntil),
    }));
    return { total, items };
  }

  /** Giderilmiş arızalar (en yeni üstte): asansör, kapanıştaki asansör durumu, kısa açıklama, kim giderdi. */
  private async faults(tx: Tx, elevatorIds: string[], elevators: Map<string, Elevator>) {
    const where: Prisma.FaultWhereInput = { elevatorId: { in: elevatorIds }, status: 'RESOLVED', deletedAt: null };
    const [rows, total] = await Promise.all([
      tx.fault.findMany({
        where,
        select: {
          id: true,
          number: true,
          elevatorId: true,
          description: true,
          runState: true,
          createdAt: true,
          resolvedAt: true,
          assignee: { select: { firstName: true, lastName: true } },
          officeClosedBy: { select: { firstName: true, lastName: true } },
        },
        orderBy: [{ resolvedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
        take: LIMIT,
      }),
      tx.fault.count({ where }),
    ]);
    return {
      total,
      items: rows.map((f) => ({
        id: f.id,
        number: f.number,
        elevator: elevators.get(f.elevatorId) ?? null,
        description: f.description.slice(0, DESCRIPTION_MAX),
        runState: f.runState,
        createdAt: f.createdAt,
        resolvedAt: f.resolvedAt,
        resolvedBy: fullName(f.assignee) ?? fullName(f.officeClosedBy),
      })),
    };
  }

  /** Arıza kapanışında ve bakımda takılan parçalar (kapanıştaki anlık görüntü; fiyatsız). */
  private async parts(tx: Tx, elevatorIds: string[], elevators: Map<string, Elevator>, faults: boolean, maint: boolean) {
    const fWhere: Prisma.FaultWhereInput = { elevatorId: { in: elevatorIds }, status: 'RESOLVED', deletedAt: null, ...NOT_EMPTY_PARTS };
    const mWhere: Prisma.MaintenanceWhereInput = { elevatorId: { in: elevatorIds }, status: 'COMPLETED', deletedAt: null, ...NOT_EMPTY_PARTS };
    const [fRows, fTotal, mRows, mTotal] = await Promise.all([
      faults
        ? tx.fault.findMany({
            where: fWhere,
            select: { id: true, number: true, elevatorId: true, resolvedAt: true, parts: true, assignee: { select: { firstName: true, lastName: true } } },
            orderBy: [{ resolvedAt: 'desc' }, { id: 'desc' }],
            take: LIMIT,
          })
        : [],
      faults ? tx.fault.count({ where: fWhere }) : 0,
      maint
        ? tx.maintenance.findMany({
            where: mWhere,
            select: { id: true, number: true, elevatorId: true, completedAt: true, parts: true, performedBy: { select: { firstName: true, lastName: true } } },
            orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
            take: LIMIT,
          })
        : [],
      maint ? tx.maintenance.count({ where: mWhere }) : 0,
    ]);
    const items = [
      ...fRows.map((f) => ({ source: 'FAULT' as const, id: f.id, number: f.number, date: f.resolvedAt, elevator: elevators.get(f.elevatorId) ?? null, technician: fullName(f.assignee), parts: partsOf(f.parts) })),
      ...mRows.map((m) => ({ source: 'MAINTENANCE' as const, id: m.id, number: m.number, date: m.completedAt, elevator: elevators.get(m.elevatorId) ?? null, technician: fullName(m.performedBy), parts: partsOf(m.parts) })),
    ]
      .filter((r) => r.parts.length)
      .sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0))
      .slice(0, LIMIT);
    return { total: fTotal + mTotal, items };
  }

  /** Onaylı / yapılmış tamirat teklifleri ve bağlı arıza (arıza bilgisi yalnız fault.read ile). */
  private async repairs(tx: Tx, where: Prisma.QuoteWhereInput, faults: boolean, elevators: Map<string, Elevator>) {
    const [rows, total] = await Promise.all([
      tx.quote.findMany({
        where,
        select: {
          id: true,
          number: true,
          revision: true,
          title: true,
          status: true,
          decidedAt: true,
          workDoneAt: true,
          elevatorIds: true,
          grandTotal: true,
          currency: true,
          building: { select: { name: true } },
          fault: { select: { id: true, number: true, status: true, resolvedAt: true, elevatorId: true, deletedAt: true } },
        },
        orderBy: [{ workDoneAt: { sort: 'desc', nulls: 'first' } }, { decidedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
        take: LIMIT,
      }),
      tx.quote.count({ where }),
    ]);
    return {
      total,
      items: rows.map((q) => ({
        id: q.id,
        number: q.number,
        revision: q.revision,
        title: q.title,
        done: Boolean(q.workDoneAt),
        approvedAt: q.decidedAt,
        workDoneAt: q.workDoneAt,
        building: q.building?.name ?? null,
        elevators: (q.fault ? [q.fault.elevatorId] : q.elevatorIds).map((id) => elevators.get(id)).filter((e) => e !== undefined),
        grandTotal: moneyText(q.grandTotal),
        currency: q.currency,
        fault: faults && q.fault && !q.fault.deletedAt ? { id: q.fault.id, number: q.fault.number, status: q.fault.status, resolvedAt: q.fault.resolvedAt } : null,
      })),
    };
  }

  /** Teslim edilmiş (işi yapılmış) yedek parça teklifleri ve kalemleri (ad + miktar; kalem fiyatı ve maliyet yok). */
  private async partSales(tx: Tx, where: Prisma.QuoteWhereInput, elevators: Map<string, Elevator>) {
    const [rows, total] = await Promise.all([
      tx.quote.findMany({
        where,
        select: {
          id: true,
          number: true,
          revision: true,
          title: true,
          workDoneAt: true,
          elevatorIds: true,
          grandTotal: true,
          currency: true,
          building: { select: { name: true } },
          fault: { select: { elevatorId: true } },
          lines: { select: { name: true, quantity: true, unit: true }, orderBy: { position: 'asc' } },
        },
        orderBy: [{ workDoneAt: 'desc' }, { id: 'desc' }],
        take: LIMIT,
      }),
      tx.quote.count({ where }),
    ]);
    return {
      total,
      items: rows.map((q) => ({
        id: q.id,
        number: q.number,
        revision: q.revision,
        title: q.title,
        deliveredAt: q.workDoneAt,
        building: q.building?.name ?? null,
        elevators: (q.fault ? [q.fault.elevatorId] : q.elevatorIds).map((id) => elevators.get(id)).filter((e) => e !== undefined),
        lines: q.lines.map((l) => ({ name: l.name, quantity: Number(l.quantity.toFixed(3)), unit: l.unit })),
        grandTotal: moneyText(q.grandTotal),
        currency: q.currency,
      })),
    };
  }
}

type Elevator = { id: string; code: string; name: string; building: string };
