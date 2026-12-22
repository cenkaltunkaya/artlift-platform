import { Injectable } from '@nestjs/common';
import {
  addDays,
  DISPATCH_LAST_BUILDING_DAYS,
  dispatchFaultStage,
  dispatchPriority,
  istanbulDate,
  istanbulDayBounds,
  sortDispatchFaults,
  type DispatchBoardQuery,
  type DispatchLocationSource,
  type DispatchMaintenanceState,
} from '@artlift/shared';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { isAssignedScope } from '../field/assigned-scope.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { OnCallService, staffWhere } from '../oncall/oncall.service.js';
import { assertCompanyUser } from '../staff/common.js';
import { AttendanceService } from '../staff/attendance.service.js';
import { FaultService } from './fault.service.js';

type LastLocation = { latitude: number; longitude: number; at: string; source: DispatchLocationSource; buildingName: string | null };

/** Panoda gösterilecek en çok açık arıza (sayfalı liste bu kadar okunur; üstü `truncated`). */
const MAX_FAULTS = 1000;
const num = (d: { toString(): string } | null) => (d === null ? null : Number(d.toString()));

/**
 * Ar-Ge tur 10: dağıtım panosu (salt okunur). Yeni tablo ve yeni konum takibi yok; veriler mevcut servislerden:
 * açık arızalar `FaultService.list` (ofis listesiyle aynı tanım ve `targetMinutes`), günün bakımları
 * `MaintenanceService.day`, nöbet `OnCallService.now`, izin `OnCallService.onLeaveIds`, mesai
 * `AttendanceService.dayStatus`. Teknisyenin son bilinen konumu yalnız kendi bastığı iş anlarından okunur (docs/01).
 */
@Injectable()
export class DispatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly faults: FaultService,
    private readonly maintenance: MaintenanceService,
    private readonly onCall: OnCallService,
    private readonly attendance: AttendanceService,
  ) {}

  async board(auth: AuthContext, q: DispatchBoardQuery, now = new Date()) {
    assertCompanyUser(auth);
    // Pano firmanın tüm işlerini ve personelin konumunu gösterir: "yalnız kendi işleri" kapsamındaki kişi açamaz.
    if (isAssignedScope(auth)) throw Errors.forbidden();
    const today = istanbulDate(now);
    const date = q.date ?? today;

    // 1) Açık arızalar: ofis listesinin "Açık" sekmesi, sayfa sayfa (seçilen günden bağımsız, şu anki durum).
    const rows: Awaited<ReturnType<FaultService['list']>>['items'] = [];
    let cursor: string | undefined;
    do {
      const page = await this.faults.list(auth, { tab: 'open', limit: 200, ...(cursor ? { cursor } : {}) });
      rows.push(...page.items);
      cursor = page.nextCursor ?? undefined;
    } while (cursor && rows.length < MAX_FAULTS);
    const faults = sortDispatchFaults(rows).map((f) => {
      const b = f.elevator.building;
      return {
        id: f.id,
        number: f.number,
        status: f.status,
        stage: dispatchFaultStage(f)!,
        priority: dispatchPriority(f),
        trapped: f.trapped,
        urgent: f.urgent,
        description: f.description,
        createdAt: f.createdAt,
        assignedAt: f.assignedAt,
        departedAt: f.departedAt,
        arrivedAt: f.arrivedAt,
        targetMinutes: f.targetMinutes,
        awaitingParts: f.awaitingParts,
        assignee: f.assignee ? { id: f.assignee.id, firstName: f.assignee.firstName, lastName: f.assignee.lastName } : null,
        elevator: { id: f.elevator.id, code: f.elevator.code, name: f.elevator.name },
        building: { id: b.id, name: b.name, address: b.address, district: b.district, region: b.region, latitude: b.latitude, longitude: b.longitude },
        customer: { id: b.customer.id, name: b.customer.name },
      };
    });

    // 2) Günün bakımları (bakım okuma izni olana).
    const canMaintenance = auth.isOwner || auth.permissions.has('maintenance.read');
    const day = canMaintenance ? await this.maintenance.day(auth, date) : null;
    const maintenances =
      day?.items.map((m) => {
        const b = m.elevator.building;
        const state: DispatchMaintenanceState = m.status === 'COMPLETED' ? 'DONE' : m.overdue ? 'OVERDUE' : m.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'PLANNED';
        return {
          id: m.id,
          state,
          plannedDate: m.plannedDate,
          completedAt: m.completedAt,
          technician: m.responsible ? { id: m.responsible.id, firstName: m.responsible.firstName, lastName: m.responsible.lastName } : null,
          elevator: { id: m.elevator.id, code: m.elevator.code, name: m.elevator.name },
          building: { id: b.id, name: b.name, address: b.address, district: b.district, region: b.region, latitude: b.latitude, longitude: b.longitude },
          customer: { id: b.customer.id, name: b.customer.name },
        };
      }) ?? null;

    // 3) Teknisyenler: saha izni (arıza üstlenme veya bakım yapma) olan aktif personel + panodaki işlerin sahipleri.
    const onCall = await this.onCall.now(auth, date === today ? now : new Date(`${date}T12:00:00+03:00`));
    const away = await this.onCall.onLeaveIds(auth.tenantId, date);
    const technicians = await this.prisma.tx(auth.tenantId, async (tx) => {
      const extra = [...faults.map((f) => f.assignee?.id), ...(maintenances ?? []).map((m) => m.technician?.id)].filter((x): x is string => Boolean(x));
      const users = await tx.user.findMany({
        where: {
          ...staffWhere,
          OR: [{ roleAssignments: { some: { role: { archivedAt: null, permissions: { some: { permission: { in: ['fault.claim', 'maintenance.perform'] } } } } } } }, { id: { in: [...new Set(extra)] } }],
        },
        select: { id: true, firstName: true, lastName: true, phone: true },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      });
      const ids = users.map((u) => u.id);
      // Mesai yalnız bugün ve geçmiş günlerde anlamlıdır (yarın için kayıt olamaz).
      const att = date <= today ? await this.attendance.dayStatus(tx, ids, date) : null;
      // Konum penceresi: geçmiş günde o günün tamamı; bugün ve yarın için bugünün şu ana kadarki kısmı.
      const locDate = date < today ? date : today;
      const win = istanbulDayBounds(locDate);
      const until = new Date(Math.min(win.end.getTime(), now.getTime()));
      const located = await this.lastLocations(tx, ids, win.start, until, locDate === date ? (att ?? new Map()) : await this.attendance.dayStatus(tx, ids, locDate));
      return users.map((u) => {
        const myFaults = faults.filter((f) => f.assignee?.id === u.id);
        const myMaint = (maintenances ?? []).filter((m) => m.technician?.id === u.id);
        const a = att?.get(u.id);
        return {
          ...u,
          onCall: onCall.user?.id === u.id,
          onLeave: away.has(u.id),
          attendance: a ? { checkedIn: a.checkedIn, startedAt: a.startedAt, endedAt: a.endedAt } : null,
          openFaults: myFaults.length,
          onSite: myFaults.some((f) => f.stage === 'ON_SITE'),
          maintenances: myMaint.length,
          maintenancesDone: myMaint.filter((m) => m.state === 'DONE').length,
          faultIds: myFaults.map((f) => f.id),
          maintenanceIds: myMaint.map((m) => m.id),
          lastLocation: located.get(u.id) ?? null,
        };
      });
    });
    // İzindeki en sona; sonra mesaide olan önce; sonra ad sırası (sorgu sırası korunur).
    const rank = (t: (typeof technicians)[number]) => (t.onLeave ? 2 : t.attendance?.checkedIn || t.onSite ? 0 : 1);
    technicians.sort((a, b) => rank(a) - rank(b));

    return {
      date,
      today,
      generatedAt: now.toISOString(),
      faults,
      truncated: rows.length >= MAX_FAULTS,
      maintenances,
      overdueMaintenances: day?.overdue ?? null,
      technicians,
      onCall: { inWorkHours: onCall.inWorkHours, userId: onCall.user?.id ?? null },
    };
  }

  /**
   * Son bilinen konum (yeni takip yok). Pencere içinde kişinin kendi bastığı ve telefonun konum verdiği anlar:
   * arızada sahaya varış (`fault.latitude`), bakımı başlatma (`maintenance.latitude`), Günü başlat / bitir
   * (`attendance_event`). En yenisi seçilir. Hiçbiri yoksa son 30 günde en son çalıştığı (varış/başlatma) binanın
   * kayıtlı konumu (`LAST_BUILDING`). Zaman telefonun konumu aldığı an (`location_captured_at`), yoksa olay anı.
   */
  private async lastLocations(tx: Tx, ids: string[], from: Date, until: Date, att: Awaited<ReturnType<AttendanceService['dayStatus']>>) {
    const out = new Map<string, LastLocation>();
    if (!ids.length) return out;
    const consider = (userId: string, l: LastLocation) => {
      const cur = out.get(userId);
      if (!cur || Date.parse(l.at) > Date.parse(cur.at)) out.set(userId, l);
    };
    const inWindow = (d: Date) => d >= from && d <= until;
    const [arrivals, starts] = await Promise.all([
      tx.fault.findMany({
        where: { assigneeId: { in: ids }, deletedAt: null, arrivedAt: { gte: from, lte: until }, latitude: { not: null }, longitude: { not: null } },
        select: { assigneeId: true, latitude: true, longitude: true, arrivedAt: true, locationCapturedAt: true, elevator: { select: { building: { select: { name: true } } } } },
      }),
      tx.maintenance.findMany({
        where: { performedById: { in: ids }, deletedAt: null, startedAt: { gte: from, lte: until }, latitude: { not: null }, longitude: { not: null } },
        select: { performedById: true, latitude: true, longitude: true, startedAt: true, locationCapturedAt: true, elevator: { select: { building: { select: { name: true } } } } },
      }),
    ]);
    for (const f of arrivals) {
      consider(f.assigneeId!, { latitude: num(f.latitude)!, longitude: num(f.longitude)!, at: (f.locationCapturedAt ?? f.arrivedAt!).toISOString(), source: 'FAULT_ARRIVAL', buildingName: f.elevator.building.name });
    }
    for (const m of starts) {
      consider(m.performedById!, { latitude: num(m.latitude)!, longitude: num(m.longitude)!, at: (m.locationCapturedAt ?? m.startedAt!).toISOString(), source: 'MAINTENANCE_START', buildingName: m.elevator.building.name });
    }
    for (const [userId, a] of att) {
      for (const e of a.located) if (inWindow(e.at)) consider(userId, { latitude: e.latitude, longitude: e.longitude, at: e.at.toISOString(), source: e.kind, buildingName: null });
    }

    // Yedek: en son çalıştığı binanın kayıtlı konumu.
    const missing = ids.filter((id) => !out.has(id));
    if (!missing.length) return out;
    const since = new Date(`${addDays(istanbulDate(until), -DISPATCH_LAST_BUILDING_DAYS)}T00:00:00+03:00`);
    const building = { select: { building: { select: { name: true, latitude: true, longitude: true } } } } as const;
    const hasLoc = { building: { latitude: { not: null }, longitude: { not: null } } };
    const [lastFaults, lastMaint] = await Promise.all([
      tx.fault.findMany({
        where: { assigneeId: { in: missing }, deletedAt: null, arrivedAt: { gte: since, lte: until }, elevator: hasLoc },
        select: { assigneeId: true, arrivedAt: true, elevator: building },
        orderBy: [{ arrivedAt: 'desc' }],
        distinct: ['assigneeId'],
      }),
      tx.maintenance.findMany({
        where: { performedById: { in: missing }, deletedAt: null, startedAt: { gte: since, lte: until }, elevator: hasLoc },
        select: { performedById: true, startedAt: true, completedAt: true, elevator: building },
        orderBy: [{ startedAt: 'desc' }],
        distinct: ['performedById'],
      }),
    ]);
    const viaBuilding = (userId: string, at: Date, b: { name: string; latitude: unknown; longitude: unknown }) =>
      consider(userId, { latitude: Number(b.latitude), longitude: Number(b.longitude), at: at.toISOString(), source: 'LAST_BUILDING', buildingName: b.name });
    for (const f of lastFaults) viaBuilding(f.assigneeId!, f.arrivedAt!, f.elevator.building);
    for (const m of lastMaint) viaBuilding(m.performedById!, m.completedAt && m.completedAt <= until ? m.completedAt : m.startedAt!, m.elevator.building);
    return out;
  }
}

export type DispatchBoard = Awaited<ReturnType<DispatchService['board']>>;
export type DispatchTechnician = DispatchBoard['technicians'][number];
