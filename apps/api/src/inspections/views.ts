import { addDays, defectLabel, FOLLOW_UP_COLORS, labelStatus, type LabelColor, type LabelStatus } from '@artlift/shared';
import { dayOrNull, toDay } from '../contracts/common.js';
import type { Prisma } from '../generated/prisma/client.js';

/** Teklifin portalda görünen durumları (quote.service ile aynı kural). */
export const PORTAL_QUOTE_STATUSES = ['SENT', 'APPROVED', 'REJECTED', 'EXPIRED', 'CONVERTED'];
/** Kusurun "açık teklifi var" sayıldığı teklif durumları (ikinci teklifte uyarı). */
export const LIVE_QUOTE_STATUSES = ['DRAFT', 'SENT', 'APPROVED', 'CONVERTED'];

const userRef = { select: { id: true, firstName: true, lastName: true } } as const;
export type UserRef = { id: string; firstName: string; lastName: string };

/** Asansörün etiket durumuna göre süzgeç (önbellek alanları; Europe/Istanbul günü). */
export function labelStatusWhere(status: LabelStatus, today: string, dueSoonDays: number): Prisma.ElevatorWhereInput {
  const limit = toDay(addDays(today, dueSoonDays));
  const t = toDay(today);
  if (status === 'NONE') return { labelColor: 'NONE' };
  if (status === 'NO_DATE') return { labelColor: { not: 'NONE' }, labelValidUntil: null };
  if (status === 'EXPIRED') return { labelColor: { not: 'NONE' }, labelValidUntil: { lt: t } };
  if (status === 'DUE_SOON') return { labelColor: { not: 'NONE' }, labelValidUntil: { gte: t, lte: limit } };
  return { labelColor: { not: 'NONE' }, labelValidUntil: { gt: limit } };
}

export const elevatorRefSelect = {
  id: true,
  code: true,
  name: true,
  labelColor: true,
  labelValidUntil: true,
  labelFixDeadline: true,
  lifecycle: true,
  archivedAt: true,
  maintenanceTechnicianId: true,
  building: { select: { id: true, name: true, customer: { select: { id: true, name: true, smsEnabled: true, status: true } } } },
} satisfies Prisma.ElevatorSelect;
type ElevatorRef = Prisma.ElevatorGetPayload<{ select: typeof elevatorRefSelect }>;

export function elevatorRefView(e: ElevatorRef, today: string, dueSoonDays: number) {
  const s = labelStatus(e.labelColor, dayOrNull(e.labelValidUntil), today, dueSoonDays);
  const fixDeadline = dayOrNull(e.labelFixDeadline);
  return {
    id: e.id,
    code: e.code,
    name: e.name,
    labelColor: e.labelColor,
    labelValidUntil: dayOrNull(e.labelValidUntil),
    labelStatus: s.status,
    daysLeft: s.daysLeft,
    /** Sarı/kırmızıda kusur giderme son tarihi ve kalan gün (geçtiyse eksi); "Geçerli" rozeti yerine gösterilir. */
    labelFixDeadline: fixDeadline,
    fixDaysLeft: defectLabel(e.labelColor, fixDeadline, today)?.daysLeft ?? null,
  };
}

export const listSelect = {
  id: true,
  number: true,
  kind: true,
  status: true,
  source: true,
  inspectedOn: true,
  bodyName: true,
  labelColor: true,
  validUntil: true,
  fixDeadline: true,
  correctionCount: true,
  createdById: true,
  createdAt: true,
  elevator: { select: elevatorRefSelect },
  defects: { select: { status: true } },
  files: { where: { defectId: null }, select: { id: true } },
  followUps: { where: { status: 'APPROVED', archivedAt: null }, select: { id: true } },
} satisfies Prisma.InspectionSelect;
export type ListRow = Prisma.InspectionGetPayload<{ select: typeof listSelect }>;

/** Kusur giderme son tarihi durumu: takip denetimi girilmemiş sarı/kırmızı onaylı kayıtta. */
export function fixState(r: { status: string; labelColor: LabelColor | string; fixDeadline: Date | null; followUps: { id: string }[] }, today: string, warnDays: number) {
  if (r.status !== 'APPROVED' || !r.fixDeadline || !FOLLOW_UP_COLORS.includes(r.labelColor as LabelColor) || r.followUps.length) return null;
  const d = dayOrNull(r.fixDeadline)!;
  if (d < today) return 'OVERDUE' as const;
  return d <= addDays(today, warnDays) ? ('SOON' as const) : ('OPEN' as const);
}

export function listView(r: ListRow, today: string, cfg: { dueSoonDays: number; warnDays: number }, users: Map<string, UserRef>) {
  return {
    id: r.id,
    number: r.number,
    kind: r.kind,
    status: r.status,
    source: r.source,
    inspectedOn: dayOrNull(r.inspectedOn),
    bodyName: r.bodyName,
    labelColor: r.labelColor,
    validUntil: dayOrNull(r.validUntil),
    fixDeadline: dayOrNull(r.fixDeadline),
    fixState: fixState(r, today, cfg.warnDays),
    corrected: r.correctionCount > 0,
    elevator: elevatorRefView(r.elevator, today, cfg.dueSoonDays),
    building: { id: r.elevator.building.id, name: r.elevator.building.name },
    customer: { id: r.elevator.building.customer.id, name: r.elevator.building.customer.name },
    defectCount: r.defects.length,
    openDefects: r.defects.filter((d) => d.status === 'OPEN').length,
    fileCount: r.files.length,
    createdBy: r.createdById ? (users.get(r.createdById) ?? null) : null,
    createdAt: r.createdAt,
  };
}

export const defectSelect = {
  id: true,
  position: true,
  en81ItemId: true,
  customerTaskId: true,
  groupTitle: true,
  title: true,
  description: true,
  color: true,
  responsibility: true,
  status: true,
  declineReason: true,
  note: true,
  photoFileId: true,
  fixedAt: true,
  quote: { select: { id: true, number: true, revision: true, status: true } },
} satisfies Prisma.InspectionDefectSelect;
type DefectRow = Prisma.InspectionDefectGetPayload<{ select: typeof defectSelect }>;

export const detailSelect = {
  ...listSelect,
  inspectorName: true,
  reportNo: true,
  note: true,
  clientId: true,
  accompaniedById: true,
  approvedById: true,
  approvedAt: true,
  lastCorrectionReason: true,
  correctedAt: true,
  version: true,
  updatedAt: true,
  workOrder: { select: { id: true, number: true } },
  followsInspection: { select: { id: true, number: true, labelColor: true, inspectedOn: true, fixDeadline: true } },
  followUps: { where: { status: 'APPROVED', archivedAt: null }, select: { id: true, number: true, labelColor: true, inspectedOn: true } },
  files: { select: { id: true, fileId: true, defectId: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
  defects: { select: defectSelect, orderBy: { position: 'asc' } },
  elevator: { select: { ...elevatorRefSelect, runState: true } },
} satisfies Prisma.InspectionSelect;
export type DetailRow = Prisma.InspectionGetPayload<{ select: typeof detailSelect }>;

export const defectView = (d: DefectRow) => ({
  id: d.id,
  position: d.position,
  en81ItemId: d.en81ItemId,
  customerTaskId: d.customerTaskId,
  group: d.groupTitle,
  title: d.title,
  description: d.description,
  color: d.color,
  responsibility: d.responsibility,
  status: d.status,
  declineReason: d.declineReason,
  note: d.note,
  photoFileId: d.photoFileId,
  fixedAt: d.fixedAt,
  quote: d.quote ? { id: d.quote.id, number: d.quote.revision ? `${d.quote.number} / Rev.${d.quote.revision}` : d.quote.number, status: d.quote.status } : null,
});

export const appointmentSelect = {
  id: true,
  plannedOn: true,
  timeWindow: true,
  bodyName: true,
  technicianId: true,
  status: true,
  deletedAt: true,
  deletedById: true,
  postponedFrom: true,
  cancelReason: true,
  note: true,
  managerSmsAt: true,
  version: true,
  createdAt: true,
  inspection: { select: { id: true, number: true } },
  elevator: { select: { id: true, code: true, name: true, building: { select: { id: true, name: true, customer: { select: { id: true, name: true } } } } } },
} satisfies Prisma.InspectionAppointmentSelect;
export type AppointmentRow = Prisma.InspectionAppointmentGetPayload<{ select: typeof appointmentSelect }>;

export function appointmentView(a: AppointmentRow, users: Map<string, UserRef>) {
  return {
    id: a.id,
    elevator: { id: a.elevator.id, code: a.elevator.code, name: a.elevator.name },
    building: { id: a.elevator.building.id, name: a.elevator.building.name },
    customer: { id: a.elevator.building.customer.id, name: a.elevator.building.customer.name },
    plannedOn: dayOrNull(a.plannedOn),
    timeWindow: a.timeWindow,
    bodyName: a.bodyName,
    technician: a.technicianId ? (users.get(a.technicianId) ?? null) : null,
    status: a.status,
    postponedFrom: dayOrNull(a.postponedFrom),
    cancelReason: a.cancelReason,
    note: a.note,
    inspection: a.inspection,
    managerSmsAt: a.managerSmsAt,
    version: a.version,
    createdAt: a.createdAt,
  };
}

/** Etiket genel görünümü satırı (aktif asansör başına bir satır). */
export const overviewSelect = {
  ...elevatorRefSelect,
  /** İlçe: randevu penceresinde muayene kuruluşu ilçeye göre kendiliğinden seçilir. */
  building: { select: { ...elevatorRefSelect.building.select, district: true } },
  labelDate: true,
  maintenanceTechnician: userRef,
  inspections: {
    where: { status: 'APPROVED', archivedAt: null },
    orderBy: [{ inspectedOn: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
    select: {
      id: true,
      number: true,
      kind: true,
      inspectedOn: true,
      labelColor: true,
      fixDeadline: true,
      defects: { where: { status: 'OPEN' }, select: { id: true } },
    },
  },
  inspectionAppointments: {
    where: { status: { in: ['PLANNED', 'POSTPONED'] } },
    take: 1,
    select: { id: true, plannedOn: true, timeWindow: true, bodyName: true, status: true, technicianId: true },
  },
  _count: { select: { inspections: { where: { status: 'PENDING_APPROVAL', archivedAt: null } } } },
} satisfies Prisma.ElevatorSelect;
export type OverviewRow = Prisma.ElevatorGetPayload<{ select: typeof overviewSelect }>;

export function overviewView(e: OverviewRow, today: string, cfg: { dueSoonDays: number; warnDays: number }, users: Map<string, UserRef>) {
  const last = e.inspections[0] ?? null;
  const appt = e.inspectionAppointments[0] ?? null;
  const awaitingFollowUp = Boolean(last && last.fixDeadline && FOLLOW_UP_COLORS.includes(last.labelColor));
  const fixDeadline = awaitingFollowUp ? dayOrNull(last!.fixDeadline) : null;
  return {
    elevator: elevatorRefView(e, today, cfg.dueSoonDays),
    labelDate: dayOrNull(e.labelDate),
    building: { id: e.building.id, name: e.building.name, district: e.building.district },
    customer: { id: e.building.customer.id, name: e.building.customer.name },
    maintenanceTechnician: e.maintenanceTechnician,
    lastInspection: last
      ? { id: last.id, number: last.number, kind: last.kind, inspectedOn: dayOrNull(last.inspectedOn), labelColor: last.labelColor, openDefects: last.defects.length }
      : null,
    pendingApproval: e._count.inspections,
    awaitingFollowUp,
    fixDeadline,
    fixState: fixDeadline ? (fixDeadline < today ? 'OVERDUE' : fixDeadline <= addDays(today, cfg.warnDays) ? 'SOON' : 'OPEN') : null,
    nextAppointment: appt
      ? { id: appt.id, plannedOn: dayOrNull(appt.plannedOn), timeWindow: appt.timeWindow, bodyName: appt.bodyName, status: appt.status, technician: appt.technicianId ? (users.get(appt.technicianId) ?? null) : null }
      : null,
  };
}
