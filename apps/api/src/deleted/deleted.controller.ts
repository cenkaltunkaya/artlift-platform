import { Controller, Get, Query } from '@nestjs/common';
import { DELETABLE_TYPES, deletedRecordsQuerySchema, quoteDisplayNumber, type DeletableType, type DeletedRecordsQuery } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, type AuthContext } from '../common/request.js';
import { Errors } from '../common/errors.js';

/** Geri getirme izni: o bölümün silme (iptal/ters kayıt) izni. */
export const RESTORE_PERMISSION: Record<DeletableType, string> = {
  quote: 'quote.create',
  work_order: 'workorder.manage',
  fault: 'fault.manage',
  maintenance: 'maintenance.manage',
  part_request: 'quote.create',
  stock_movement: 'stock.move',
  payment: 'payment.manage',
  account_entry: 'account.manage',
  advance: 'advance.manage',
  expense: 'expense.approve',
  inspection_appointment: 'inspection.manage',
  task: 'task.manage',
};

type Row = { type: DeletableType; id: string; number: string; title: string; deletedAt: Date; deletedById: string | null };
type Page = { take: number; where: { deletedAt: { not: null } } & Record<string, unknown> };

const name = (u: { firstName: string; lastName: string } | null | undefined) => (u ? `${u.firstName} ${u.lastName}`.trim() : '');
const dayText = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '');

/** İmleç: silinme anı + kimlik ("2026-12-20T10:00:00.000Z_<uuid>"). */
function parseCursor(c: string | undefined) {
  if (!c) return null;
  const i = c.lastIndexOf('_');
  const at = new Date(c.slice(0, i));
  const id = c.slice(i + 1);
  if (i < 0 || Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) throw Errors.badRequest('INVALID_CURSOR');
  return { at, id };
}

/**
 * Yönetim > Silinenler (docs/01 §3): tüm türlerden silinen kayıtlar, en yeni silinen önce. Sayfayı işlem geçmişini
 * görebilen (audit.read) açar; satırdaki "Geri getir" o bölümün silme izniyle (canRestore).
 */
@Controller('deleted-records')
export class DeletedRecordsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermission('audit.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(deletedRecordsQuerySchema)) q: DeletedRecordsQuery) {
    const cursor = parseCursor(q.cursor);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = cursor ? { OR: [{ deletedAt: { lt: cursor.at } }, { deletedAt: cursor.at, id: { lt: cursor.id } }] } : {};
      const page: Page = { take: q.limit + 1, where: { deletedAt: { not: null }, ...before } };
      const types = q.type ? [q.type] : [...DELETABLE_TYPES];
      const rows = (await Promise.all(types.map((t) => this.load(tx, t, page)))).flat();
      rows.sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime() || (a.id < b.id ? 1 : -1));
      const hasMore = rows.length > q.limit;
      const items = rows.slice(0, q.limit);
      const users = new Map(
        (await tx.user.findMany({ where: { id: { in: [...new Set(items.map((r) => r.deletedById).filter((v): v is string => Boolean(v)))] } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, u]),
      );
      const last = items[items.length - 1];
      return {
        items: items.map((r) => ({
          type: r.type,
          id: r.id,
          number: r.number,
          title: r.title,
          deletedAt: r.deletedAt,
          deletedBy: r.deletedById ? (users.get(r.deletedById) ?? null) : null,
          canRestore: auth.permissions.has(RESTORE_PERMISSION[r.type]),
        })),
        nextCursor: hasMore && last ? `${last.deletedAt.toISOString()}_${last.id}` : null,
      };
    });
  }

  private async load(tx: Tx, type: DeletableType, p: Page): Promise<Row[]> {
    const order = [{ deletedAt: 'desc' as const }, { id: 'desc' as const }];
    const base = { take: p.take, orderBy: order };
    const stamp = { id: true, deletedAt: true, deletedById: true } as const;
    const out = <T extends { id: string; deletedAt: Date | null; deletedById: string | null }>(rows: T[], f: (r: T) => { number: string; title: string }) =>
      rows.map((r) => ({ type, id: r.id, deletedAt: r.deletedAt!, deletedById: r.deletedById, ...f(r) }));
    switch (type) {
      case 'quote': {
        // Teklifin tüm revizyonları birlikte gizlenir; listede yalnız geçerli revizyon görünür.
        const rows = await tx.quote.findMany({ ...base, where: { ...p.where, status: { not: 'SUPERSEDED' } }, select: { ...stamp, number: true, revision: true, title: true, customer: { select: { name: true } } } });
        return out(rows, (r) => ({ number: quoteDisplayNumber(r.number, r.revision), title: [r.customer.name, r.title].filter(Boolean).join(' · ') }));
      }
      case 'work_order': {
        const rows = await tx.workOrder.findMany({ ...base, where: p.where, select: { ...stamp, number: true, title: true, building: { select: { name: true } } } });
        return out(rows, (r) => ({ number: r.number, title: [r.building.name, r.title].filter(Boolean).join(' · ') }));
      }
      case 'fault': {
        const rows = await tx.fault.findMany({ ...base, where: p.where, select: { ...stamp, number: true, elevator: { select: { code: true, building: { select: { name: true } } } } } });
        return out(rows, (r) => ({ number: r.number, title: `${r.elevator.code} · ${r.elevator.building.name}` }));
      }
      case 'maintenance': {
        const rows = await tx.maintenance.findMany({ ...base, where: p.where, select: { ...stamp, number: true, period: true, elevator: { select: { code: true, building: { select: { name: true } } } } } });
        return out(rows, (r) => ({ number: r.number ?? r.elevator.code, title: `${dayText(r.period).slice(0, 7)} · ${r.elevator.code} · ${r.elevator.building.name}` }));
      }
      case 'part_request': {
        const rows = await tx.faultPartRequest.findMany({ ...base, where: p.where, select: { ...stamp, fault: { select: { number: true, elevator: { select: { code: true, building: { select: { name: true } } } } } } } });
        return out(rows, (r) => ({ number: r.fault.number, title: `${r.fault.elevator.code} · ${r.fault.elevator.building.name}` }));
      }
      case 'stock_movement': {
        // Ters hareket asıl hareketle birlikte gizlenir; listede yalnız asıl hareket görünür.
        const rows = await tx.stockMovement.findMany({ ...base, where: { ...p.where, type: { not: 'REVERSAL' } }, select: { ...stamp, number: true, reason: true, supplier: true } });
        return out(rows, (r) => ({ number: r.number, title: r.reason || r.supplier || '' }));
      }
      case 'payment': {
        const rows = await tx.payment.findMany({ ...base, where: p.where, select: { ...stamp, number: true, amount: true, currency: true, customer: { select: { name: true } } } });
        return out(rows, (r) => ({ number: r.number, title: `${r.customer.name} · ${r.amount.toFixed(2)} ${r.currency}` }));
      }
      case 'account_entry': {
        // Tahsilat satırları tahsilatla, ters kayıtlar asıl hareketle birlikte listelenir.
        const rows = await tx.accountEntry.findMany({ ...base, where: { ...p.where, kind: { notIn: ['PAYMENT', 'REVERSAL'] } }, select: { ...stamp, number: true, description: true, totalAmount: true, currency: true, customer: { select: { name: true } } } });
        return out(rows, (r) => ({ number: r.number, title: [r.customer.name, r.description, `${r.totalAmount.toFixed(2)} ${r.currency}`].filter(Boolean).join(' · ') }));
      }
      case 'advance': {
        const rows = await tx.advance.findMany({ ...base, where: p.where, select: { ...stamp, number: true, userId: true, amount: true, currency: true } });
        const users = await this.userNames(tx, rows.map((r) => r.userId));
        return out(rows, (r) => ({ number: r.number, title: `${users.get(r.userId) ?? ''} · ${r.amount.toFixed(2)} ${r.currency}` }));
      }
      case 'expense': {
        const rows = await tx.expense.findMany({ ...base, where: p.where, select: { ...stamp, number: true, userId: true, category: true, amount: true, currency: true } });
        const users = await this.userNames(tx, rows.map((r) => r.userId));
        return out(rows, (r) => ({ number: r.number, title: `${users.get(r.userId) ?? ''} · ${r.amount.toFixed(2)} ${r.currency}` }));
      }
      case 'inspection_appointment': {
        const rows = await tx.inspectionAppointment.findMany({ ...base, where: p.where, select: { ...stamp, plannedOn: true, bodyName: true, elevator: { select: { code: true, building: { select: { name: true } } } } } });
        return out(rows, (r) => ({ number: r.elevator.code, title: [dayText(r.plannedOn), r.elevator.building.name, r.bodyName].filter(Boolean).join(' · ') }));
      }
      case 'task': {
        const rows = await tx.task.findMany({ ...base, where: { ...p.where, archivedAt: null, OR: [{ parentId: null }, { parent: { deletedAt: null } }] }, select: { ...stamp, title: true, customer: { select: { name: true } } } });
        return out(rows, (r) => ({ number: r.title, title: r.customer?.name ?? '' }));
      }
    }
  }

  private async userNames(tx: Tx, ids: string[]) {
    const rows = await tx.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, firstName: true, lastName: true } });
    return new Map(rows.map((u) => [u.id, name(u)]));
  }
}
