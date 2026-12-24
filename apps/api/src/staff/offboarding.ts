import { weekStartOf } from '@artlift/shared';
import { v7 as uuidv7 } from 'uuid';
import type { Tx } from '../db/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import { Errors } from '../common/errors.js';
import { notifyUsers, usersWithPermission } from '../contracts/common.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { onLeaveUserIds } from './common.js';
import { days1, leaveBalance, money, staffBalance, staffCash, toDay, todayIso, ZERO } from './common.js';

export type OffboardingItem =
  | { key: 'OPEN_ASSETS'; count: number; items: { assignmentId: string; number: string; asset: string }[] }
  | { key: 'ADVANCE_DEBT'; amount: string }
  | { key: 'OWED_TO_STAFF'; amount: string }
  | { key: 'PENDING_EXPENSES'; count: number }
  | { key: 'STAFF_CASH'; amount: string }
  | { key: 'VEHICLE_STOCK'; depots: { id: string; name: string; lines: number }[] }
  | { key: 'OPEN_FAULTS'; count: number; items: { id: string; number: string }[] }
  | { key: 'OPEN_WORK_ORDERS'; count: number; items: { id: string; number: string }[] }
  | { key: 'ELEVATOR_RESPONSIBILITY'; count: number }
  | { key: 'FUTURE_ON_CALL'; weeks: string[] }
  | { key: 'REMAINING_LEAVE'; days: string };

const OPEN_FAULT = ['ASSIGNED', 'IN_PROGRESS'] as const;
const OPEN_WORK_ORDER = ['TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD'] as const;
/** Kontrol listesinde adıyla gösterilen kayıt sayısı (fazlası yalnız sayıya girer). */
const LIST_MAX = 20;
const ownedElevators = (userId: string) => ({ archivedAt: null, OR: [{ maintenanceTechnicianId: userId }, { faultTechnicianId: userId }] });
const ownedWorkOrders = (userId: string) => ({ status: { in: [...OPEN_WORK_ORDER] }, OR: [{ responsibleId: userId }, { members: { some: { userId, removedAt: null } } }] });
const currentWeek = () => toDay(weekStartOf(todayIso()));

/**
 * İşten ayrılış kontrol listesi (B.1): arşive almadan önce gösterilir. Engel değil uyarıdır; arşive alan gerekçe yazar.
 * Kalan izin günü bilgi amaçlıdır (çıkışta ücreti ödenir).
 */
export async function offboardingChecklist(tx: Tx, userId: string): Promise<OffboardingItem[]> {
  const out: OffboardingItem[] = [];
  const open = await tx.assetAssignment.findMany({ where: { userId, returnedAt: null }, select: { id: true, number: true, asset: { select: { name: true } } } });
  if (open.length) out.push({ key: 'OPEN_ASSETS', count: open.length, items: open.map((a) => ({ assignmentId: a.id, number: a.number, asset: a.asset.name })) });
  const bal = await staffBalance(tx, userId);
  if (bal.gt(ZERO)) out.push({ key: 'ADVANCE_DEBT', amount: money(bal)! });
  if (bal.lt(ZERO)) out.push({ key: 'OWED_TO_STAFF', amount: money(bal.negated())! });
  const pending = await tx.expense.count({ where: { userId, status: 'SUBMITTED' } });
  if (pending) out.push({ key: 'PENDING_EXPENSES', count: pending });
  const cash = await staffCash(tx, userId);
  if (cash && !cash.balance.isZero()) out.push({ key: 'STAFF_CASH', amount: money(cash.balance)! });
  const depots = await tx.depot.findMany({ where: { userId, archivedAt: null }, select: { id: true, name: true } });
  if (depots.length) {
    const lines = await tx.stockBalance.groupBy({ by: ['depotId'], where: { depotId: { in: depots.map((d) => d.id) }, quantity: { not: 0 } }, _count: { _all: true } });
    const byDepot = new Map(lines.map((l) => [l.depotId, l._count._all]));
    const withStock = depots.filter((d) => (byDepot.get(d.id) ?? 0) > 0).map((d) => ({ ...d, lines: byDepot.get(d.id)! }));
    if (withStock.length) out.push({ key: 'VEHICLE_STOCK', depots: withStock });
  }
  // Denetim 24.12.2026 (backend-saha-03): kişinin üzerindeki açık işler (pasife alınırken devredilir ya da boşaltılır).
  const faults = await tx.fault.findMany({ where: { assigneeId: userId, status: { in: [...OPEN_FAULT] }, deletedAt: null }, select: { id: true, number: true }, orderBy: { createdAt: 'asc' } });
  if (faults.length) out.push({ key: 'OPEN_FAULTS', count: faults.length, items: faults.slice(0, LIST_MAX) });
  const orders = await tx.workOrder.findMany({ where: { ...ownedWorkOrders(userId), deletedAt: null }, select: { id: true, number: true }, orderBy: { createdAt: 'asc' } });
  if (orders.length) out.push({ key: 'OPEN_WORK_ORDERS', count: orders.length, items: orders.slice(0, LIST_MAX) });
  const elevators = await tx.elevator.count({ where: ownedElevators(userId) });
  if (elevators) out.push({ key: 'ELEVATOR_RESPONSIBILITY', count: elevators });
  const weeks = await tx.onCallWeek.findMany({ where: { userId, weekStart: { gte: currentWeek() } }, select: { weekStart: true }, orderBy: { weekStart: 'asc' } });
  if (weeks.length) out.push({ key: 'FUTURE_ON_CALL', weeks: weeks.map((w) => w.weekStart.toISOString().slice(0, 10)) });
  const leave = await leaveBalance(tx, userId);
  if (leave.gt(ZERO)) out.push({ key: 'REMAINING_LEAVE', days: days1(leave)! });
  return out;
}

export type HandoverSummary = { successorId: string | null; faults: number; workOrders: number; elevators: number; onCallWeeks: number };

/**
 * Ayrılışta işlerin devri (denetim 24.12.2026, backend-saha-03; docs/01 B.1 "Ayrılışta işlerin devri"). Kişi pasife
 * alındıktan SONRA, aynı işlemde çağrılır (devralan olarak kendisi verilirse "aktif personel" denetimine takılır).
 * Devralan varsa açık arızalar, sorumlusu olduğu iş emirleri, asansör kartlarındaki teknisyenlik ve bu haftadan
 * itibaren nöbet ona geçer; yoksa arızalar havuza döner, diğerleri boşalır ve ofise "sahipsiz kalanlar" bildirimi gider.
 */
export async function handOverWork(
  tx: Tx,
  audit: AuditService,
  ctx: { tenantId: string; actorId: string; ip: string },
  userId: string,
  successorId: string | null,
  now = new Date(),
): Promise<HandoverSummary> {
  if (successorId && (successorId === userId || !(await tx.user.count({ where: { ...staffWhere, id: successorId } })))) throw Errors.badRequest('STAFF_NOT_FOUND');
  const log = (action: string, entityType: string, entityId: string, before: unknown, after: unknown) =>
    audit.log(tx, { tenantId: ctx.tenantId, userId: ctx.actorId, action, entityType, entityId, before, after, ip: ctx.ip });

  // --- Arızalar: devralana "Atandı", yoksa havuza. Sahadaki arıza sahadan ayrılmış sayılır (ilk varış bilgisi kalır).
  const faults = await tx.fault.findMany({
    where: { assigneeId: userId, status: { in: [...OPEN_FAULT] } },
    select: { id: true, number: true, status: true, trapped: true, deletedAt: true, elevator: { select: { name: true, building: { select: { name: true } } } } },
  });
  const claimers = successorId || !faults.length ? [] : await poolWatchers(tx);
  for (const f of faults) {
    await tx.fault.update({
      where: { id: f.id },
      data: {
        status: successorId ? 'ASSIGNED' : 'OPEN',
        assigneeId: successorId,
        assignedAt: successorId ? now : null,
        assignMethod: successorId ? 'ASSIGN' : null,
        departedAt: null,
        seenAt: null,
        ...(f.status === 'IN_PROGRESS' ? { leftSiteAt: now } : {}),
        version: { increment: 1 },
      },
    });
    await log('fault.handover', 'fault', f.id, { status: f.status, assigneeId: userId }, { number: f.number, status: successorId ? 'ASSIGNED' : 'OPEN', assigneeId: successorId });
    if (f.deletedAt) continue;
    const data = { faultId: f.id, number: f.number, building: f.elevator.building.name, elevator: f.elevator.name, trapped: f.trapped };
    await notifyUsers(tx, ctx.tenantId, successorId ? [successorId] : claimers, f.trapped ? 'fault.trapped' : successorId ? 'fault.assigned' : 'fault.new', data);
  }

  // --- İş emirleri: sorumlusu olduklarında devralan sorumlu olur; yoksa sorumlu boşalır ve planlı iş "Planlanacak"a döner.
  const orders = await tx.workOrder.findMany({
    where: ownedWorkOrders(userId),
    select: { id: true, number: true, status: true, responsibleId: true, members: { where: { removedAt: null }, select: { id: true, userId: true, role: true } } },
  });
  for (const w of orders) {
    const responsible = w.responsibleId === userId;
    const leaving = w.members.filter((m) => m.userId === userId || (responsible && successorId && m.userId === successorId && m.role !== 'RESPONSIBLE'));
    if (leaving.length) await tx.workOrderMember.updateMany({ where: { id: { in: leaving.map((m) => m.id) } }, data: { removedAt: now } });
    if (!responsible) {
      await log('workorder.handover', 'work_order', w.id, { helperId: userId }, { number: w.number, helperId: null });
      continue;
    }
    if (successorId) await tx.workOrderMember.create({ data: { id: uuidv7(), tenantId: ctx.tenantId, workOrderId: w.id, userId: successorId, role: 'RESPONSIBLE', addedAt: now } });
    const status = !successorId && w.status === 'PLANNED' ? 'TO_PLAN' : w.status;
    await tx.workOrder.update({ where: { id: w.id }, data: { responsibleId: successorId, status, version: { increment: 1 } } });
    await log('workorder.handover', 'work_order', w.id, { status: w.status, responsibleId: userId }, { number: w.number, status, responsibleId: successorId });
  }

  // --- Asansör kartları ve nöbet (bu haftadan itibaren; geçmiş haftalar kayıt olarak kalır).
  const elevators = await tx.elevator.count({ where: { OR: [{ maintenanceTechnicianId: userId }, { faultTechnicianId: userId }] } });
  await tx.elevator.updateMany({ where: { maintenanceTechnicianId: userId }, data: { maintenanceTechnicianId: successorId, version: { increment: 1 } } });
  await tx.elevator.updateMany({ where: { faultTechnicianId: userId }, data: { faultTechnicianId: successorId, version: { increment: 1 } } });
  const weeks = await tx.onCallWeek.updateMany({ where: { userId, weekStart: { gte: currentWeek() } }, data: { userId: successorId, version: { increment: 1 } } });

  const summary: HandoverSummary = { successorId, faults: faults.length, workOrders: orders.filter((w) => w.responsibleId === userId).length, elevators, onCallWeeks: weeks.count };
  const { successorId: _s, ...counts } = summary;
  if (Object.values(counts).some((n) => n > 0)) {
    // Bildirimde kişi adı yok (anlık bildirim kuralı); kişinin kartı `staffUserId` ile açılır.
    if (successorId) await notifyUsers(tx, ctx.tenantId, [successorId], 'staff.handover_received', { ...counts, staffUserId: userId });
    else await notifyUsers(tx, ctx.tenantId, await usersWithPermission(tx, 'fault.assign'), 'staff.handover_unowned', { ...counts, staffUserId: userId });
  }
  return summary;
}

/** Havuza dönen arızayı görecekler: arıza üstlenebilen, bugün izinde olmayan aktif personel. */
async function poolWatchers(tx: Tx) {
  const away = await onLeaveUserIds(tx, todayIso());
  return (await usersWithPermission(tx, 'fault.claim', { explicitOnly: true })).filter((id) => !away.has(id));
}
