import { Injectable } from '@nestjs/common';
import { addDays, inRange, istanbulDate, weekStartOf, type CalendarQuery, type DispatchMaintenanceState } from '@artlift/shared';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { PrismaService } from '../db/prisma.service.js';
import { isAssignedScope } from '../field/assigned-scope.js';
import { InspectionService } from '../inspections/inspection.service.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { fieldStaffWhere } from '../oncall/oncall.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { assertCompanyUser } from '../staff/common.js';

type Ref = { id: string; firstName: string; lastName: string };
const userSelect = { id: true, firstName: true, lastName: true } as const;
const toDb = (d: string) => new Date(`${d}T00:00:00Z`);
const fromDb = (d: Date) => d.toISOString().slice(0, 10);
/** Takvimde gösterilecek en çok bakım ve denetim randevusu (üstü `truncated`). */
const MAX_MAINTENANCE = 3000;
const MAX_APPOINTMENTS = 500;
const has = (auth: AuthContext, ...p: string[]) => auth.isOwner || p.some((x) => auth.permissions.has(x));

/**
 * Ar-Ge tur 11: tek takvim (salt okunur, yeni tablo yok). Kaynaklar: bakımlar `MaintenanceService.range` (dağıtım
 * panosunun `day` tanımı), denetim randevuları `InspectionService.listAppointments`, izinler `leave_request`, nöbet
 * `on_call_week`, resmi tatiller `SettingsService.workHours().holidays`. Kurallar docs/01 "Ar-Ge tur 11" (Takvim:).
 *
 * Kim ne görür:
 * - Ofis modu (`ALL`): bakım okuma izni (`maintenance.read`) ve firma geneli kapsam. Herkesin kayıtları; `technicianId`
 *   ile bir kişiye süzülür. Her kaynak ayrıca kendi okuma iznine bağlıdır (denetim: inspection.*, izin: leave.read /
 *   leave.approve, nöbet: oncall.read); izni olmayan kaynak `null` döner.
 * - Kendi takvimi (`SELF`): bakım yapan (`maintenance.perform`) ama ofis modu olmayan kişi (hazır Teknisyen). Yalnız
 *   kendi bakımları, kendi denetim randevuları, kendi izinleri ve kendi nöbet haftaları; başka `technicianId` → 403.
 * - Diğerleri 403.
 */
@Injectable()
export class CalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly maintenance: MaintenanceService,
    private readonly inspections: InspectionService,
    private readonly settings: SettingsService,
  ) {}

  async get(auth: AuthContext, q: CalendarQuery) {
    assertCompanyUser(auth);
    const office = has(auth, 'maintenance.read') && !isAssignedScope(auth);
    if (!office && !has(auth, 'maintenance.perform')) throw Errors.forbidden();
    if (!office && q.technicianId && q.technicianId !== auth.userId) throw Errors.forbidden();
    const who = office ? q.technicianId : auth.userId;
    const { from, to } = q;

    // İzinler: onaylı + onay bekleyen, aralıkla kesişen. Çakışma uyarısı yalnız onaylı izinle yapılır.
    const canLeaves = !office || has(auth, 'leave.read', 'leave.approve');
    const leaveRows = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.leaveRequest.findMany({
        where: { status: { in: ['APPROVED', 'REQUESTED'] }, startDate: { lte: toDb(to) }, endDate: { gte: toDb(from) }, ...(who ? { userId: who } : {}) },
        select: { id: true, number: true, userId: true, type: true, status: true, startDate: true, endDate: true, startHalf: true, endHalf: true },
        orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
      }),
    );
    const approved = leaveRows.filter((l) => l.status === 'APPROVED');
    const leaveOn = (userId: string | null | undefined, date: string | null) =>
      userId && date ? (approved.find((l) => l.userId === userId && inRange(date, fromDb(l.startDate), fromDb(l.endDate))) ?? null) : null;
    const leaveRef = (l: { id: string } | null) => (l ? { leaveId: canLeaves ? l.id : null } : null);

    // Bakımlar.
    const m = await this.maintenance.range(auth, from, to, { technicianId: who, take: MAX_MAINTENANCE });
    const maintenances = m.items.map((r) => {
      const done = r.status === 'COMPLETED';
      // Yapılan bakım yapıldığı günde (Türkiye saati), yapılmamış olan planlanan gününde görünür.
      const date = done && r.completedAt ? istanbulDate(r.completedAt) : r.plannedDate!;
      const state: DispatchMaintenanceState = done ? 'DONE' : r.overdue ? 'OVERDUE' : r.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'PLANNED';
      const t = r.responsible;
      const b = r.elevator.building;
      return {
        id: r.id,
        date,
        period: r.period,
        status: r.status,
        state,
        technician: t ? { id: t.id, firstName: t.firstName, lastName: t.lastName } : null,
        elevator: { id: r.elevator.id, code: r.elevator.code, name: r.elevator.name },
        building: { id: b.id, name: b.name },
        customer: { id: b.customer.id, name: b.customer.name },
        leave: done ? null : leaveRef(leaveOn(t?.id, date)),
      };
    });
    // Aynı bakım hem planlanan günü hem başka bir tamamlanma günüyle gelebilir; tek öğe, gösterim günü yukarıdaki kural.
    const inWindow = maintenances.filter((x) => inRange(x.date, from, to));

    // Denetim randevuları (iptal edilen gelmez).
    const canInspections = has(auth, 'inspection.read', 'inspection.manage', 'inspection.record');
    const appts = canInspections ? await this.inspections.listAppointments(auth, { from, to, ...(who ? { technicianId: who } : {}), limit: MAX_APPOINTMENTS }) : null;
    const inspections =
      appts
        ?.filter((a) => a.status !== 'CANCELLED' && a.plannedOn)
        .map((a) => ({
          id: a.id,
          date: a.plannedOn!,
          status: a.status,
          timeWindow: a.timeWindow,
          bodyName: a.bodyName,
          technician: a.technician,
          elevator: a.elevator,
          building: a.building,
          customer: a.customer,
          leave: a.status === 'DONE' ? null : leaveRef(leaveOn(a.technician?.id, a.plannedOn)),
        })) ?? null;

    // 24.12.2026 denetim (ekran-masaustu-saha-13): planlı iş emirleri (revizyon/montaj) ve son günü olan açık görevler.
    const canWorkOrders = office ? has(auth, 'workorder.read', 'workorder.manage') : has(auth, 'workorder.perform');
    const workOrderRows = canWorkOrders
      ? await this.prisma.tx(auth.tenantId, (tx) =>
          tx.workOrder.findMany({
            where: {
              deletedAt: null,
              status: { not: 'CANCELLED' },
              plannedStart: { not: null, lte: toDb(to) },
              AND: [
                { OR: [{ plannedEnd: { gte: toDb(from) } }, { plannedEnd: null, plannedStart: { gte: toDb(from) } }] },
                ...(who ? [{ OR: [{ responsibleId: who }, { members: { some: { userId: who, removedAt: null } } }] }] : []),
              ],
            },
            select: {
              id: true, number: true, type: true, status: true, title: true, plannedStart: true, plannedEnd: true,
              responsible: { select: userSelect },
              building: { select: { id: true, name: true } },
              customer: { select: { id: true, name: true } },
            },
            orderBy: [{ plannedStart: 'asc' }, { id: 'asc' }],
            take: MAX_APPOINTMENTS,
          }),
        )
      : null;
    const workOrders =
      workOrderRows?.map((w) => {
        const startDate = fromDb(w.plannedStart!);
        const endDate = w.plannedEnd && fromDb(w.plannedEnd) >= startDate ? fromDb(w.plannedEnd) : startDate;
        const open = w.status !== 'COMPLETED' && w.status !== 'DELIVERED';
        const clash = open && w.responsible ? (approved.find((l) => l.userId === w.responsible!.id && fromDb(l.startDate) <= endDate && fromDb(l.endDate) >= startDate) ?? null) : null;
        return { id: w.id, number: w.number, type: w.type, status: w.status, title: w.title, startDate, endDate, responsible: w.responsible, building: w.building, customer: w.customer, leave: leaveRef(clash) };
      }) ?? null;

    const canTasks = has(auth, 'task.read');
    const taskRows = canTasks
      ? await this.prisma.tx(auth.tenantId, (tx) =>
          tx.task.findMany({
            where: {
              archivedAt: null,
              deletedAt: null,
              parentId: null,
              status: 'OPEN',
              // Gün sınırı Türkiye saatiyle (UTC+3, yaz saati yok).
              dueAt: { gte: new Date(`${from}T00:00:00+03:00`), lt: new Date(`${addDays(to, 1)}T00:00:00+03:00`) },
              ...(who ? { assigneeId: who } : {}),
            },
            select: { id: true, title: true, dueAt: true, allDay: true, priority: true, assignee: { select: userSelect } },
            orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
            take: MAX_APPOINTMENTS,
          }),
        )
      : null;
    const tasks = taskRows?.map((k) => ({ id: k.id, title: k.title, date: istanbulDate(k.dueAt!), dueAt: k.dueAt!.toISOString(), allDay: k.allDay, priority: k.priority, assignee: k.assignee })) ?? null;

    // Nöbet haftaları (aralıkla kesişen).
    const canOnCall = has(auth, 'oncall.read');
    const weeks = canOnCall
      ? await this.prisma.tx(auth.tenantId, (tx) =>
          tx.onCallWeek.findMany({
            where: { weekStart: { gte: toDb(weekStartOf(from)), lte: toDb(to) }, userId: who ? who : { not: null } },
            select: { weekStart: true, note: true, user: { select: userSelect } },
            orderBy: { weekStart: 'asc' },
          }),
        )
      : null;
    const onCall = weeks?.map((w) => ({ weekStart: fromDb(w.weekStart), weekEnd: addDays(fromDb(w.weekStart), 6), user: w.user!, onLeave: Boolean(leaveOn(w.user!.id, fromDb(w.weekStart))) })) ?? null;

    // Kişi adları (izin satırları ve süzgeç listesi).
    const extra = [...leaveRows.map((l) => l.userId), ...inWindow.map((x) => x.technician?.id), ...(inspections ?? []).map((x) => x.technician?.id)].filter((x): x is string => Boolean(x));
    const people = await this.prisma.tx(auth.tenantId, async (tx) => {
      const users = office
        ? await tx.user.findMany({ where: fieldStaffWhere(extra), select: userSelect, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] })
        : await tx.user.findMany({ where: { id: { in: [auth.userId, ...extra] } }, select: userSelect });
      const byId = new Map<string, Ref>(users.map((u) => [u.id, u]));
      const missing = extra.filter((id) => !byId.has(id));
      if (missing.length) for (const u of await tx.user.findMany({ where: { id: { in: [...new Set(missing)] } }, select: userSelect })) byId.set(u.id, u);
      return { list: users, byId };
    });
    const leaves = canLeaves
      ? leaveRows.map((l) => ({
          id: l.id,
          number: l.number,
          user: people.byId.get(l.userId) ?? null,
          type: l.type,
          status: l.status,
          startDate: fromDb(l.startDate),
          endDate: fromDb(l.endDate),
          startHalf: l.startHalf,
          endHalf: l.endHalf,
        }))
      : null;

    const holidays = (await this.settings.workHours(auth.tenantId)).holidays.filter((h) => inRange(h.date, from, to));

    return {
      from,
      to,
      today: istanbulDate(),
      mode: office ? ('ALL' as const) : ('SELF' as const),
      technicianId: who ?? null,
      maintenances: inWindow,
      inspections,
      workOrders,
      tasks,
      leaves,
      onCall,
      holidays,
      truncated: m.truncated || (appts?.length ?? 0) >= MAX_APPOINTMENTS || (workOrderRows?.length ?? 0) >= MAX_APPOINTMENTS || (taskRows?.length ?? 0) >= MAX_APPOINTMENTS,
      /** Süzgeç listesi: ofiste saha personeli (+ aralıktaki işlerin sahipleri); kendi takviminde yalnız kişinin kendisi. */
      technicians: office ? people.list : people.list.filter((u) => u.id === auth.userId),
      /** Devretme bağlantısı (bakım planı toplu atama) yalnız bakım planlayana. */
      canReassign: has(auth, 'maintenance.manage'),
    };
  }
}
