import { periodOf } from '@artlift/shared';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import type { Tx } from '../db/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { fieldPeriodOr, mineOr } from '../maintenance/scope.js';

/** İş emrinin sahada açık sayıldığı durumlar (work-order.service FIELD_OPEN ile aynı). */
const WORK_ORDER_OPEN = ['TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD'] as const;

/**
 * Aşama 14 (M.8): ASSIGNED kapsamlı kişinin (hazır Teknisyen) okuyabildiği asansörler — tek yardımcı:
 * bakım teknisyeni veya arıza teknisyeni olduğu asansörler ∪ bu ay bakımı kendisine atanmış / kendisinin yaptığı (önceki
 * aylardan kalan yapılmamış bakımlar dahil) ∪
 * kendisine atanmış açık arızaların asansörleri ∪ havuzdaki açık arızaların asansörleri (arıza açıkken) ∪ ekibinde
 * olduğu (veya sorumlusu olduğu) açık iş emirlerinin asansörleri ∪ planlı denetim randevusu olanlar.
 */
export async function assignedElevatorIds(tx: Tx, userId: string, now = new Date()): Promise<Set<string>> {
  const period = periodOf(now);
  const [cards, maintenances, faults, workOrders, appointments] = await Promise.all([
    tx.elevator.findMany({
      where: { OR: [{ maintenanceTechnicianId: userId }, { faultTechnicianId: userId }] },
      select: { id: true },
    }),
    tx.maintenance.findMany({ where: { deletedAt: null, AND: [{ OR: mineOr(userId) }, { OR: fieldPeriodOr(period) }] }, select: { elevatorId: true } }),
    tx.fault.findMany({
      where: {
        OR: [{ status: 'OPEN' }, { assigneeId: userId, status: { in: ['ASSIGNED', 'IN_PROGRESS'] } }],
      },
      select: { elevatorId: true },
    }),
    tx.workOrder.findMany({
      where: {
        status: { in: [...WORK_ORDER_OPEN] },
        OR: [{ responsibleId: userId }, { members: { some: { userId, removedAt: null } } }],
      },
      select: { elevatorIds: true, createdElevatorId: true },
    }),
    tx.inspectionAppointment.findMany({
      where: { technicianId: userId, status: 'PLANNED' },
      select: { elevatorId: true },
    }),
  ]);
  return new Set([
    ...cards.map((e) => e.id),
    ...maintenances.map((m) => m.elevatorId),
    ...faults.map((f) => f.elevatorId),
    ...workOrders.flatMap((w) => [...w.elevatorIds, ...(w.createdElevatorId ? [w.createdElevatorId] : [])]),
    ...appointments.map((a) => a.elevatorId),
  ]);
}

/** Kişi kapsam süzgecine tabi mi (ASSIGNED). */
export const isAssignedScope = (auth: AuthContext) => auth.dataScope === 'ASSIGNED' && !auth.isOwner;

/** Kapsamlı kişinin cari/asansör listesinde yazması gereken en az harf sayısı (web genel aramasıyla aynı). */
export const SCOPED_SEARCH_MIN = 2;

/**
 * Ar-Ge tur 8 kararı (22.12.2026): teknisyen (ASSIGNED) cari ve asansör listesine göz atamaz; asansöre QR veya
 * aramayla ulaşır. Liste ucu bu kişiye yalnız en az 2 harflik aramayla (ya da tek bir cari/binayla daraltılmışsa) yanıt
 * verir; tekil okuma (QR'dan asansör kartı) etkilenmez. Kapsam yine ayrıca uygulanır.
 */
export function requireScopedSearch(auth: AuthContext, q: string | undefined, narrowed = false) {
  if (isAssignedScope(auth) && !narrowed && (q?.trim().length ?? 0) < SCOPED_SEARCH_MIN) throw Errors.badRequest('SEARCH_REQUIRED');
}

/** Asansör listesi/tekil okuma süzgeci (TENANT kapsamında boş). */
export async function elevatorScopeWhere(tx: Tx, auth: AuthContext): Promise<Prisma.ElevatorWhereInput> {
  if (!isAssignedScope(auth)) return {};
  return { id: { in: [...(await assignedElevatorIds(tx, auth.userId))] } };
}

/** Bina okuma süzgeci: kapsamdaki asansörlerin binaları. Montajdaki iş emrinin binası da (asansörü henüz yoksa). */
export async function buildingScopeWhere(tx: Tx, auth: AuthContext): Promise<Prisma.BuildingWhereInput> {
  if (!isAssignedScope(auth)) return {};
  const ids = [...(await assignedElevatorIds(tx, auth.userId))];
  const wo = await tx.workOrder.findMany({
    where: {
      status: { in: [...WORK_ORDER_OPEN] },
      OR: [{ responsibleId: auth.userId }, { members: { some: { userId: auth.userId, removedAt: null } } }],
    },
    select: { buildingId: true },
  });
  return { OR: [{ elevators: { some: { id: { in: ids } } } }, { id: { in: wo.map((w) => w.buildingId) } }] };
}

/** Cari okuma süzgeci: kapsamdaki binaların carileri. */
export async function customerScopeWhere(tx: Tx, auth: AuthContext): Promise<Prisma.CustomerWhereInput> {
  if (!isAssignedScope(auth)) return {};
  return { buildings: { some: await buildingScopeWhere(tx, auth) } };
}
