import { daysBetween } from '@artlift/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { dayOrNull, moneyText, userRef } from '../contracts/common.js';
import { qty } from '../stock/ledger.js';
import { Prisma as P } from '../generated/prisma/client.js';

/**
 * İş emri yanıtları. Maliyet alanları (malzeme birim maliyeti, malzeme maliyeti, teklif tutarı) yalnızca
 * `workorder.view_cost` olan isteğe eklenir; teknisyen ve portal yanıtları ve teslim tutanağı PDF'i maliyetsizdir.
 */
export const OPEN_STATUSES = ['TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD'] as const;

export const memberSelect = { id: true, role: true, userId: true, user: { select: { id: true, firstName: true, lastName: true, phone: true } } } satisfies Prisma.WorkOrderMemberSelect;

export const listSelect = {
  id: true,
  number: true,
  type: true,
  status: true,
  priority: true,
  holdReason: true,
  holdNote: true,
  title: true,
  elevatorIds: true,
  plannedStart: true,
  plannedEnd: true,
  startedAt: true,
  completedAt: true,
  deliveredAt: true,
  ackAt: true,
  billingStatus: true,
  version: true,
  createdAt: true,
  customer: { select: { id: true, name: true } },
  building: { select: { id: true, name: true, district: true, city: true } },
  responsible: userRef,
  quote: { select: { id: true, number: true, revision: true, netTotal: true } },
  steps: { select: { status: true, required: true } },
  customerTasks: { select: { status: true } },
  _count: { select: { members: { where: { removedAt: null } } } },
} satisfies Prisma.WorkOrderSelect;
export type ListRow = Prisma.WorkOrderGetPayload<{ select: typeof listSelect }>;

export function stepCounts(steps: { status: string; required: boolean }[]) {
  const finished = (s: { status: string }) => s.status !== 'TODO';
  return {
    total: steps.length,
    done: steps.filter(finished).length,
    required: steps.filter((s) => s.required).length,
    requiredDone: steps.filter((s) => s.required && finished(s)).length,
  };
}

export const isOverdue = (w: { status: string; plannedEnd: Date | null }, day: string) =>
  (OPEN_STATUSES as readonly string[]).includes(w.status) && !!w.plannedEnd && dayOrNull(w.plannedEnd)! < day;

export function listView(w: ListRow, withCost: boolean, day: string, elevators: Map<string, { id: string; code: string; name: string }>, materialMissing = false) {
  const base = {
    id: w.id,
    number: w.number,
    type: w.type,
    status: w.status,
    priority: w.priority,
    holdReason: w.holdReason,
    title: w.title,
    customer: w.customer,
    building: w.building,
    elevators: w.elevatorIds.map((id) => elevators.get(id)).filter((e) => e !== undefined),
    responsible: w.responsible,
    memberCount: w._count.members,
    plannedStart: dayOrNull(w.plannedStart),
    plannedEnd: dayOrNull(w.plannedEnd),
    overdue: isOverdue(w, day),
    daysOverdue: isOverdue(w, day) ? daysBetween(dayOrNull(w.plannedEnd)!, day) : 0,
    /** Planlanan bitişe kalan gün (bugün biten 0, geçmişte eksi); bitiş yoksa null. */
    daysLeft: w.plannedEnd ? daysBetween(day, dayOrNull(w.plannedEnd)!) : null,
    startedAt: w.startedAt,
    completedAt: w.completedAt,
    deliveredAt: w.deliveredAt,
    acknowledged: Boolean(w.ackAt),
    billingStatus: w.billingStatus,
    steps: stepCounts(w.steps),
    pendingCustomerTasks: w.customerTasks.filter((t) => t.status === 'PENDING').length,
    /** Ayrıntıdaki "Malzeme eksik" ile aynı hesap (açık işte merkez depo teklifteki ihtiyacı karşılamıyor). */
    materialMissing,
    quote: w.quote ? { id: w.quote.id, number: w.quote.number, revision: w.quote.revision } : null,
    createdAt: w.createdAt,
    version: w.version,
  };
  return withCost ? { ...base, quoteNetTotal: w.quote ? moneyText(w.quote.netTotal) : null } : base;
}

export const detailSelect = {
  id: true,
  number: true,
  type: true,
  status: true,
  priority: true,
  holdReason: true,
  holdNote: true,
  heldAt: true,
  title: true,
  reason: true,
  elevatorIds: true,
  createdElevatorId: true,
  responsibleId: true,
  plannedStart: true,
  plannedEnd: true,
  startedAt: true,
  completedAt: true,
  completedById: true,
  deliveredAt: true,
  deliveredById: true,
  receiverName: true,
  signatureFileId: true,
  signatureMissingReason: true,
  managerInformed: true,
  managerSmsAt: true,
  deliveryNote: true,
  publicToken: true,
  warrantyUntil: true,
  ackAt: true,
  ackById: true,
  maintenanceQuoteId: true,
  billingStatus: true,
  deletedAt: true,
  deletedById: true,
  cancelledAt: true,
  cancelReason: true,
  materialWarnedAt: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  customer: { select: { id: true, name: true, status: true, phone: true, smsEnabled: true } },
  building: { select: { id: true, name: true, address: true, district: true, city: true, latitude: true, longitude: true, managerName: true, managerPhone: true } },
  quote: { select: { id: true, number: true, revision: true, netTotal: true, costTotal: true } },
  responsible: userRef,
  createdBy: userRef,
  members: { where: { removedAt: null }, select: memberSelect, orderBy: { addedAt: 'asc' } },
  steps: {
    orderBy: { position: 'asc' },
    select: {
      id: true,
      position: true,
      title: true,
      required: true,
      source: true,
      templateId: true,
      en81ItemId: true,
      elevatorId: true,
      color: true,
      status: true,
      reason: true,
      note: true,
      doneAt: true,
      doneBy: userRef,
      photoFileIds: true,
    },
  },
  customerTasks: { orderBy: { position: 'asc' }, select: { id: true, position: true, title: true, status: true, doneAt: true, doneById: true } },
  materials: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      materialId: true,
      quotedQty: true,
      dispatchedQty: true,
      returnedQty: true,
      vehicleUsedQty: true,
      outOfQuote: true,
      unitCost: true,
      currency: true,
      material: { select: { id: true, code: true, name: true, unit: true, purchasePrice: true } },
    },
  },
  inspection: true,
  notifiedBodyInspection: {
    select: {
      id: true,
      number: true,
      status: true,
      inspectedOn: true,
      bodyName: true,
      labelColor: true,
      note: true,
      files: { where: { defectId: null }, select: { fileId: true }, orderBy: { createdAt: 'asc' } },
    },
  },
  extraQuotes: { where: { deletedAt: null }, select: { id: true, number: true, revision: true, status: true, type: true, netTotal: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.WorkOrderSelect;
export type DetailRow = Prisma.WorkOrderGetPayload<{ select: typeof detailSelect }>;
export type MaterialRow = DetailRow['materials'][number];

const ZERO = new P.Decimal(0);
const maxZero = (d: P.Decimal) => (d.isNegative() ? ZERO : d);

/**
 * Malzeme ihtiyaç satırı. İşte olan = sevk − iade; kullanılan = işte olan + araçtan kullanılan.
 * Eksik (iş açıkken) = teklifteki − işte olan − araçtan kullanılan − merkez depodaki (eksi bakiye 0 sayılır).
 */
export function materialView(m: MaterialRow, central: P.Decimal, open: boolean, withCost: boolean) {
  const onSite = m.dispatchedQty.minus(m.returnedQty);
  const used = onSite.plus(m.vehicleUsedQty);
  const toDispatch = maxZero(m.quotedQty.minus(onSite).minus(m.vehicleUsedQty));
  const missing = open ? maxZero(toDispatch.minus(maxZero(central))) : ZERO;
  const base = {
    id: m.id,
    material: { id: m.material.id, code: m.material.code, name: m.material.name, unit: m.material.unit },
    quoted: qty(m.quotedQty)!,
    dispatched: qty(m.dispatchedQty)!,
    returned: qty(m.returnedQty)!,
    onSite: qty(onSite)!,
    vehicleUsed: qty(m.vehicleUsedQty)!,
    used: qty(used)!,
    centralAvailable: qty(central)!,
    toDispatch: qty(toDispatch)!,
    missing: qty(missing)!,
    outOfQuote: m.outOfQuote,
  };
  if (!withCost) return base;
  const unitCost = m.unitCost ?? m.material.purchasePrice;
  return { ...base, unitCost: moneyText(unitCost), cost: unitCost ? used.times(unitCost).toDecimalPlaces(2).toFixed(2) : null };
}

/** Son muayene formu görünümü (maddeler + cevaplar + özet). */
export type InspectionAnswer = { result: 'OK' | 'NOT_OK' | 'NA'; value?: string; by?: string; at?: string };
export function inspectionView(w: Pick<DetailRow, 'inspection' | 'notifiedBodyInspection'>) {
  const i = w.inspection;
  const nb = w.notifiedBodyInspection;
  if (!i) return null;
  const items = (i.items ?? []) as { id: string; section: string; title: string; unit: string | null }[];
  const answers = (i.answers ?? {}) as Record<string, InspectionAnswer>;
  const rows = items.map((it) => ({ ...it, result: answers[it.id]?.result ?? null, value: answers[it.id]?.value ?? '' }));
  return {
    id: i.id,
    elevatorId: i.elevatorId,
    driveType: i.driveType,
    items: rows,
    summary: {
      total: rows.length,
      ok: rows.filter((r) => r.result === 'OK').length,
      notOk: rows.filter((r) => r.result === 'NOT_OK').length,
      na: rows.filter((r) => r.result === 'NA').length,
      unanswered: rows.filter((r) => !r.result).length,
    },
    override: i.overrideAt ? { reason: i.overrideReason, at: i.overrideAt, byId: i.overrideById } : null,
    /** Aşama 9: tek kaynak denetim kaydı (inspection.work_order_id). */
    notifiedBody: nb
      ? {
          date: dayOrNull(nb.inspectedOn),
          bodyName: nb.bodyName,
          result: nb.labelColor,
          note: nb.note,
          documentFileId: nb.files[0]?.fileId ?? null,
          inspectionId: nb.id,
          inspectionNumber: nb.number,
          inspectionStatus: nb.status,
        }
      : null,
  };
}

export const entrySelect = {
  id: true,
  kind: true,
  text: true,
  data: true,
  stepId: true,
  photoFileIds: true,
  locationStatus: true,
  distanceM: true,
  occurredAt: true,
  createdAt: true,
  createdBy: userRef,
} satisfies Prisma.WorkOrderEntrySelect;
export type EntryRow = Prisma.WorkOrderEntryGetPayload<{ select: typeof entrySelect }>;
