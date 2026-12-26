import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  addDays,
  ATTENDANCE_BOARD_STATES,
  type AttendanceBoardState,
  computeTimesheet,
  fallbackEnd,
  personalWorkHours,
  shiftOn,
  hasWeeklyRest,
  istanbulDate,
  localParts,
  monthRange,
  previousPeriod,
  weekStartOf,
  type attendanceCorrectSchema,
  type attendanceCorrectionRequestSchema,
  type attendanceEventSchema,
  type attendanceManualSchema,
  type LeaveType,
  type TimesheetDayInput,
  type WorkHours,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { notifyUsers, usersWithPermission } from '../contracts/common.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { assertSelfOr, assertStaffUser, dayText, fullName, monthDate, remember, toDay, todayIso, userRef, assertNotOwnRequest } from './common.js';
import { pushOptedOut } from '../messaging/app-push.js';
import { fieldLocation } from '../field/site-check.js';

type EventRow = Prisma.AttendanceEventGetPayload<object>;
const localMidnight = (date: string) => new Date(`${date}T00:00:00+03:00`);
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

function eventView(e: EventRow) {
  return {
    id: e.id,
    userId: e.userId,
    kind: e.kind,
    at: e.at,
    receivedAt: e.receivedAt,
    workDate: dayText(e.workDate),
    locationMissing: e.latitude === null,
    source: e.source,
    estimated: e.estimated,
    clockSkew: e.clockSkew,
    supersedesId: e.supersedesId,
    reason: e.reason,
    approvedAt: e.approvedAt,
  };
}

/** Düzeltilmemiş (yerine yenisi yazılmamış) kayıtlar. */
async function effective(tx: Tx, where: Prisma.AttendanceEventWhereInput) {
  const rows = await tx.attendanceEvent.findMany({ where, orderBy: [{ at: 'asc' }, { createdAt: 'asc' }] });
  if (!rows.length) return rows;
  const replaced = new Set(
    (await tx.attendanceEvent.findMany({ where: { supersedesId: { in: rows.map((r) => r.id) } }, select: { supersedesId: true } })).map((r) => r.supersedesId),
  );
  return rows.filter((r) => !replaced.has(r.id));
}

/**
 * Mesai (Aşama 12): "Günü başlat / Günü bitir" (konum yalnızca o an, sürekli takip yok), unutulan çıkışın gece tahmini,
 * ofis düzeltmesi (eski değer silinmez), nöbet çağrı süresi, aylık puantaj ve ay kilidi. Ücret hesaplanmaz.
 */
@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Giriş/çıkış kaydı (kendi). Çekim yoksa telefonda bekler ve bir kez gönderilir (clientId tekil). Telefon saati
   * sunucudan ayardaki süreden (10 dk) fazla farklıysa kayıt işaretlenir; gelecekteki an sunucu anına çekilir.
   */
  async record(auth: AuthContext, input: z.output<typeof attendanceEventSchema>, ip: string) {
    const s = (await this.settings.staffSettings(auth.tenantId)).attendance;
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const dup = await tx.attendanceEvent.findUnique({ where: { tenantId_clientId: { tenantId: auth.tenantId, clientId: input.clientId } } });
      if (dup) {
        if (dup.userId !== auth.userId) throw Errors.conflict('CLIENT_ID_REUSED');
        return { ...eventView(dup), duplicate: true };
      }
      await assertStaffUser(tx, auth.userId);
      const now = new Date();
      const claimed = new Date(input.at);
      const phoneNow = input.sentAt ? new Date(input.sentAt) : claimed;
      const clockSkew = Math.abs(now.getTime() - phoneNow.getTime()) > s.clockSkewMinutes * 60_000;
      // Telefon saati ileri/geri ise dokunma anı aynı farkla düzeltilir; gelecekteki an sunucu anına çekilir.
      const corrected = input.sentAt && clockSkew ? new Date(claimed.getTime() + (now.getTime() - phoneNow.getTime())) : claimed;
      const at = corrected > now ? now : corrected;
      let workDate = istanbulDate(at);
      if (input.kind === 'CHECK_OUT') {
        // Gece yarısını geçen çalışma: son 20 saatteki girişin gününe yazılır.
        const lastIn = (await effective(tx, { userId: auth.userId, kind: 'CHECK_IN', at: { gte: new Date(at.getTime() - 20 * 3_600_000), lte: at } })).at(-1);
        if (lastIn) workDate = dayText(lastIn.workDate);
      }
      // Aşama 14: "önceki konum" yalnız dokunma anından en çok 10 dk önce alınmışsa kullanılır.
      const loc = fieldLocation(input.location, input.at);
      const e = await tx.attendanceEvent.create({
        data: {
          tenantId: auth.tenantId,
          userId: auth.userId,
          kind: input.kind,
          at,
          receivedAt: now,
          workDate: toDay(workDate),
          latitude: loc ? new Prisma.Decimal(loc.latitude.toFixed(7)) : null,
          longitude: loc ? new Prisma.Decimal(loc.longitude.toFixed(7)) : null,
          accuracyM: loc?.accuracy !== undefined ? Math.round(loc.accuracy) : null,
          locationSource: loc?.source ?? null,
          locationCapturedAt: loc?.capturedAt ?? null,
          source: 'BUTTON',
          clockSkew,
          clientId: input.clientId,
          createdById: auth.userId,
        },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: `attendance.${input.kind.toLowerCase()}`, entityType: 'attendance_event', entityId: e.id, after: { at, workDate, clockSkew, locationMissing: !loc, locationSource: loc?.source ?? null }, ip });
      return { ...eventView(e), duplicate: false };
    });
  }

  /**
   * Bugünün durumu ("Günü başlat / bitir" düğmesi için). `prompt` ana sayfadaki hatırlatmanın girdileridir
   * (@artlift/shared attendancePrompt): kişinin bugünkü mesai saati, izinli mi, açık giriş önceki günden mi.
   */
  async today(auth: AuthContext) {
    const today = todayIso();
    const firm = await this.settings.workHours(auth.tenantId);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await effective(tx, { userId: auth.userId, workDate: { in: [toDay(today), toDay(addDays(today, -1))] } });
      const open = [...rows].reverse().find((r) => r.kind === 'CHECK_IN');
      const closedAfter = open ? rows.some((r) => r.kind === 'CHECK_OUT' && r.at >= open.at) : true;
      const todays = rows.filter((r) => dayText(r.workDate) === today);
      const checkedIn = Boolean(open && !closedAfter);
      const wh = personalWorkHours(firm, await this.ownHours(tx, auth.userId));
      const onLeave = (await this.morningOnLeave(tx, [auth.userId], today)).has(auth.userId);
      return {
        date: today,
        checkedIn,
        events: todays.map(eventView),
        prompt: {
          shift: shiftOn(wh, today),
          endTime: fallbackEnd(wh),
          onLeave,
          startedToday: todays.some((r) => r.kind === 'CHECK_IN'),
          carriedOver: checkedIn && Boolean(open) && dayText(open!.workDate) !== today,
        },
      };
    });
  }

  /** Kişinin kendi mesai saati (boşsa firmanınki geçerli). */
  private async ownHours(tx: Tx, userId: string) {
    const u = await tx.user.findUnique({ where: { id: userId }, select: { workStart: true, workEnd: true } });
    return u ? { start: u.workStart, end: u.workEnd } : null;
  }

  /** Kişi başına firmanın mesai saatlerine kendi saati uygulanmış hâli. */
  private async personalMap(tx: Tx, firm: WorkHours, userIds: string[]) {
    const users = await tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, workStart: true, workEnd: true } });
    const out = new Map<string, WorkHours>();
    for (const id of userIds) out.set(id, firm);
    for (const u of users) out.set(u.id, personalWorkHours(firm, { start: u.workStart, end: u.workEnd }));
    return out;
  }

  /** Sabahı izinli olanlar: izin bugünü kapsıyor ve bugün "öğleden sonra başlayan" ilk yarım gün değil. */
  private async morningOnLeave(tx: Tx, userIds: string[], today: string) {
    const leaves = await tx.leaveRequest.findMany({ where: { status: 'APPROVED', userId: { in: userIds }, startDate: { lte: toDay(today) }, endDate: { gte: toDay(today) } }, select: { userId: true, startDate: true, startHalf: true } });
    return new Set(leaves.filter((l) => !(l.startHalf && dayText(l.startDate) === today)).map((l) => l.userId));
  }

  /**
   * Ar-Ge tur 10 (dağıtım panosu): kişilerin bir günkü mesai durumu — `today()` ile aynı kural (düzeltilmiş kayıtlar,
   * gece yarısını geçen giriş önceki günden). Konumlu kayıtlar "son bilinen konum" için ayrıca döner (yalnız o günün).
   */
  async dayStatus(tx: Tx, userIds: string[], date: string) {
    const out = new Map<string, { checkedIn: boolean; startedAt: Date | null; endedAt: Date | null; located: { latitude: number; longitude: number; at: Date; kind: 'CHECK_IN' | 'CHECK_OUT' }[] }>();
    if (!userIds.length) return out;
    const rows = await effective(tx, { userId: { in: userIds }, workDate: { in: [toDay(date), toDay(addDays(date, -1))] } });
    for (const id of userIds) {
      const mine = rows.filter((r) => r.userId === id);
      const open = [...mine].reverse().find((r) => r.kind === 'CHECK_IN');
      const closedAfter = open ? mine.some((r) => r.kind === 'CHECK_OUT' && r.at >= open.at) : true;
      const todays = mine.filter((r) => dayText(r.workDate) === date);
      out.set(id, {
        checkedIn: Boolean(open && !closedAfter),
        startedAt: todays.find((r) => r.kind === 'CHECK_IN')?.at ?? null,
        endedAt: [...todays].reverse().find((r) => r.kind === 'CHECK_OUT')?.at ?? null,
        located: todays
          .filter((r) => r.latitude !== null && r.longitude !== null)
          .map((r) => ({ latitude: Number(r.latitude), longitude: Number(r.longitude), at: r.locationCapturedAt ?? r.at, kind: r.kind })),
      });
    }
    return out;
  }

  /**
   * Ana sayfa "Mesai takip" (26.12.2026, Cenk; docs/01): puantajı tutulan herkesin bugünkü durumu. Kişiler ve
   * "başlatmadı" kuralı sabah hatırlatmasıyla aynıdır (izni rolünde açık olanlar; firma sahibi yok; kişinin kendi saati;
   * kapalı gün, tatil ve sabahı izinli olan uyarıya girmez). `late`: mesai başlangıcı + ayardaki dakika (varsayılan 5)
   * geçti, mesai bitmedi, gün başlatılmadı. Konum dönmez; telefon yalnız personel kartını görebilene döner.
   */
  async board(auth: AuthContext, now = new Date()) {
    const firm = await this.settings.workHours(auth.tenantId);
    const grace = (await this.settings.staffSettings(auth.tenantId)).attendance.startReminderMinutes;
    const local = localParts(now);
    const phones = auth.permissions.has('staff.read');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const ids = await usersWithPermission(tx, 'attendance.record', { explicitOnly: true });
      const users = await tx.user.findMany({ where: { id: { in: ids } }, select: { ...userRef.select, phone: true, workStart: true, workEnd: true }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] });
      const status = await this.dayStatus(tx, ids, local.date);
      const onLeave = await this.morningOnLeave(tx, ids, local.date);
      const items = users.map((u) => {
        const st = status.get(u.id)!;
        const shift = AttendanceService.minutesFor(personalWorkHours(firm, { start: u.workStart, end: u.workEnd }), local.date);
        const state: AttendanceBoardState = st.checkedIn ? 'WORKING' : st.startedAt ? 'DONE' : onLeave.has(u.id) ? 'LEAVE' : shift ? 'NOT_STARTED' : 'OFF';
        return {
          user: { id: u.id, firstName: u.firstName, lastName: u.lastName },
          phone: phones ? u.phone : null,
          state,
          startedAt: st.startedAt,
          endedAt: state === 'DONE' ? st.endedAt : null,
          late: state === 'NOT_STARTED' && shift !== null && local.minutes >= shift.start + grace && local.minutes < shift.end,
        };
      });
      const rank = (i: (typeof items)[number]) => (i.late ? 0 : ATTENDANCE_BOARD_STATES.indexOf(i.state) + 1);
      return { date: local.date, items: items.sort((a, b) => rank(a) - rank(b)) };
    });
  }

  /** Bir kişinin bir günlük kayıtları (puantaj satırına dokununca). */
  async day(auth: AuthContext, userId: string, date: string) {
    assertSelfOr(auth, userId, 'attendance.read', 'attendance.manage');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.attendanceEvent.findMany({ where: { userId, workDate: toDay(date) }, orderBy: [{ createdAt: 'asc' }] });
      const users = new Map((await tx.user.findMany({ where: { id: { in: rows.map((r) => r.createdById).filter((x): x is string => Boolean(x)) } }, ...userRef })).map((u) => [u.id, u]));
      return rows.map((r) => ({ ...eventView(r), createdBy: r.createdById ? (users.get(r.createdById) ?? null) : null }));
    });
  }

  private async assertUnlocked(tx: Tx, userId: string, workDate: string) {
    if (await tx.timesheetMonth.count({ where: { userId, month: monthDate(workDate.slice(0, 7)) } })) throw Errors.conflict('TIMESHEET_LOCKED');
  }

  /** Ofis düzeltmesi (attendance.manage): yeni satır yazılır, eski değer silinmez; gerekçe ve düzelten kişi kalır. */
  async correct(auth: AuthContext, id: string, input: z.output<typeof attendanceCorrectSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const orig = await tx.attendanceEvent.findUnique({ where: { id } });
      if (!orig) throw Errors.notFound();
      // Personel kendi kaydını sonradan değiştiremez (docs/01 B.4); "düzeltme iste" ile başkası düzeltir.
      assertNotOwnRequest(auth, orig.userId);
      if (await tx.attendanceEvent.count({ where: { supersedesId: id } })) throw Errors.conflict('ATTENDANCE_ALREADY_CORRECTED');
      await this.assertUnlocked(tx, orig.userId, dayText(orig.workDate));
      const e = await tx.attendanceEvent.create({
        data: {
          tenantId: auth.tenantId,
          userId: orig.userId,
          kind: orig.kind,
          at: new Date(input.at),
          workDate: orig.workDate,
          source: 'OFFICE',
          supersedesId: orig.id,
          reason: input.reason,
          createdById: auth.userId,
          approvedAt: new Date(),
          approvedById: auth.userId,
        },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'attendance.correct', entityType: 'attendance_event', entityId: e.id, before: { id: orig.id, at: orig.at, source: orig.source, estimated: orig.estimated }, after: { at: e.at, reason: input.reason }, ip });
      return eventView(e);
    });
  }

  /** Eksik kaydı ofis ekler (attendance.manage), gerekçeli. */
  async manual(auth: AuthContext, input: z.output<typeof attendanceManualSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      assertNotOwnRequest(auth, input.userId);
      await assertStaffUser(tx, input.userId, { allowArchived: true });
      const at = new Date(input.at);
      const workDate = istanbulDate(at);
      await this.assertUnlocked(tx, input.userId, workDate);
      const e = await tx.attendanceEvent.create({
        data: { tenantId: auth.tenantId, userId: input.userId, kind: input.kind, at, workDate: toDay(workDate), source: 'OFFICE', reason: input.reason, createdById: auth.userId, approvedAt: new Date(), approvedById: auth.userId },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'attendance.manual', entityType: 'attendance_event', entityId: e.id, after: { userId: input.userId, kind: input.kind, at, reason: input.reason }, ip });
      return eventView(e);
    });
  }

  /** Tahmini çıkışı olduğu gibi onaylar (attendance.manage). */
  async approve(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const e = await tx.attendanceEvent.findUnique({ where: { id } });
      if (!e) throw Errors.notFound();
      assertNotOwnRequest(auth, e.userId);
      if (!e.estimated || e.approvedAt) throw Errors.conflict('ATTENDANCE_NOT_PENDING');
      const after = await tx.attendanceEvent.update({ where: { id }, data: { approvedAt: new Date(), approvedById: auth.userId } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'attendance.approve', entityType: 'attendance_event', entityId: id, after: { at: e.at }, ip });
      return eventView(after);
    });
  }

  /** Personel kendi kaydını değiştiremez; "düzeltme iste" notu ofise bildirim olarak gider. */
  async requestCorrection(auth: AuthContext, input: z.output<typeof attendanceCorrectionRequestSchema>, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const u = await tx.user.findUniqueOrThrow({ where: { id: auth.userId }, ...userRef });
      const office = (await usersWithPermission(tx, 'attendance.manage')).filter((id) => id !== auth.userId);
      await notifyUsers(tx, auth.tenantId, office, 'attendance.correction_requested', { userId: auth.userId, name: fullName(u), workDate: input.workDate, note: input.note });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'attendance.correction_request', entityType: 'user', entityId: auth.userId, after: input, ip });
    });
    return { ok: true };
  }

  // ---------- Puantaj ----------

  /** Nöbet çağrıları: mesai dışı arızada "Yola çıktım"dan (yoksa varıştan yol süresi geri) kapanışa kadar. */
  private async callouts(tx: Tx, userId: string, from: Date, to: Date, travelMinutes: number) {
    const rows = await tx.fault.findMany({
      where: { assigneeId: userId, outOfHours: true, status: 'RESOLVED', resolvedAt: { not: null }, OR: [{ departedAt: { gte: from, lt: to } }, { departedAt: null, arrivedAt: { gte: new Date(from.getTime() - 86_400_000), lt: to } }] },
      select: { id: true, number: true, departedAt: true, arrivedAt: true, resolvedAt: true },
    });
    return rows
      .map((f) => {
        const estimated = !f.departedAt;
        const start = f.departedAt ?? (f.arrivedAt ? new Date(f.arrivedAt.getTime() - travelMinutes * 60_000) : null);
        if (!start || !f.resolvedAt) return null;
        return { faultId: f.id, number: f.number, start, end: f.resolvedAt, estimated, minutes: Math.max(0, Math.round((f.resolvedAt.getTime() - start.getTime()) / 60_000)), date: istanbulDate(start) };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null && x.start >= from && x.start < to);
  }

  /** Puantaj hesabı (kilitli değilse canlı). */
  async compute(tx: Tx, tenantId: string, userId: string, month: string) {
    // 24.12.2026: fazla mesai kişinin kendi mesai saatine göre (boşsa firmanınki).
    const wh = personalWorkHours(await this.settings.workHours(tenantId), await this.ownHours(tx, userId));
    const s = (await this.settings.staffSettings(tenantId)).attendance;
    const r = monthRange(month);
    const from = weekStartOf(r.from);
    const to = addDays(weekStartOf(r.to), 6);
    const events = await effective(tx, { userId, workDate: { gte: toDay(from), lte: toDay(to) } });
    const byDay = new Map<string, TimesheetDayInput>();
    for (const e of events) {
      const d = dayText(e.workDate);
      const row = byDay.get(d) ?? { date: d, checkIn: null, checkOut: null };
      if (e.kind === 'CHECK_IN' && (!row.checkIn || e.at < row.checkIn)) row.checkIn = e.at;
      if (e.kind === 'CHECK_OUT' && (!row.checkOut || e.at > row.checkOut)) {
        row.checkOut = e.at;
        row.estimated = e.estimated && !e.approvedAt;
      }
      byDay.set(d, row);
    }
    const calls = await this.callouts(tx, userId, localMidnight(from), localMidnight(addDays(to, 1)), s.calloutTravelMinutes);
    for (const c of calls) {
      const row = byDay.get(c.date) ?? { date: c.date, checkIn: null, checkOut: null };
      row.calloutMinutes = (row.calloutMinutes ?? 0) + c.minutes;
      row.calloutEstimated = Boolean(row.calloutEstimated) || c.estimated;
      byDay.set(c.date, row);
    }
    const leaves = await tx.leaveRequest.findMany({ where: { userId, status: 'APPROVED', startDate: { lte: toDay(r.to) }, endDate: { gte: toDay(r.from) } } });
    for (const l of leaves) {
      for (let d = dayText(l.startDate); d <= dayText(l.endDate); d = addDays(d, 1)) {
        if (d < r.from || d > r.to) continue;
        const row = byDay.get(d) ?? { date: d, checkIn: null, checkOut: null };
        row.leave = l.type as LeaveType;
        byDay.set(d, row);
      }
    }
    const ts = computeTimesheet(month, [...byDay.values()], wh, s);
    const warnings: { code: string; weekStart?: string; minutes?: number }[] = [];
    // Yıllık fazla çalışma: kilitli ayların anlık görüntüleri + bu ay
    const year = month.slice(0, 4);
    const locked = await tx.timesheetMonth.findMany({ where: { userId, month: { gte: toDay(`${year}-01-01`), lt: monthDate(month) } }, select: { snapshot: true } });
    const yearly = locked.reduce((a, l) => a + ((l.snapshot as { summary?: { overtimeMinutes?: number } }).summary?.overtimeMinutes ?? 0), 0) + ts.summary.overtimeMinutes;
    const limit = s.yearlyOvertimeLimitHours * 60;
    if (yearly > limit) warnings.push({ code: 'YEARLY_OVERTIME_OVER', minutes: yearly });
    else if (yearly >= (limit * s.yearlyOvertimeWarnPercent) / 100) warnings.push({ code: 'YEARLY_OVERTIME_NEAR', minutes: yearly });
    // Nöbet haftasında 24 saat kesintisiz dinlenme
    const weeks = await tx.onCallWeek.findMany({ where: { userId, weekStart: { gte: toDay(from), lte: toDay(r.to) } }, select: { weekStart: true } });
    for (const w of weeks) {
      const ws = dayText(w.weekStart);
      const start = localMidnight(ws);
      const end = localMidnight(addDays(ws, 7));
      const intervals = [
        ...[...byDay.values()].filter((d) => d.checkIn && d.checkOut).map((d) => ({ start: d.checkIn!, end: d.checkOut! })),
        ...calls.map((c) => ({ start: c.start, end: c.end })),
      ];
      if (!hasWeeklyRest(intervals, start, end)) warnings.push({ code: 'NO_WEEKLY_REST', weekStart: ws });
    }
    return {
      userId,
      month,
      locked: false,
      lockedAt: null as Date | null,
      days: ts.days,
      summary: { ...ts.summary, yearlyOvertimeMinutes: yearly },
      callouts: calls.filter((c) => c.date >= r.from && c.date <= r.to).map((c) => ({ faultId: c.faultId, number: c.number, start: c.start, end: c.end, minutes: c.minutes, estimated: c.estimated })),
      warnings,
    };
  }

  /** Aylık puantaj (kişinin kendisi veya attendance.read). Kilitli ay anlık görüntüden döner (değişmez). */
  async timesheet(auth: AuthContext, month: string, userId = auth.userId) {
    assertSelfOr(auth, userId, 'attendance.read', 'attendance.manage');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      if (!(await tx.user.count({ where: { id: userId, roleAssignments: { some: { role: { side: 'COMPANY' } } } } }))) throw Errors.notFound();
      const locked = await tx.timesheetMonth.findUnique({ where: { tenantId_userId_month: { tenantId: auth.tenantId, userId, month: monthDate(month) } } });
      if (locked) return { ...(locked.snapshot as object), locked: true, lockedAt: locked.lockedAt };
      return this.compute(tx, auth.tenantId, userId, month);
    });
  }

  /** Aylık puantaj özeti (tüm personel; attendance.read). */
  async summary(auth: AuthContext, month: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const users = await tx.user.findMany({ where: staffWhere, ...userRef, orderBy: [{ firstName: 'asc' }] });
      const out = [];
      for (const u of users) {
        const locked = await tx.timesheetMonth.findUnique({ where: { tenantId_userId_month: { tenantId: auth.tenantId, userId: u.id, month: monthDate(month) } } });
        const t = locked ? (locked.snapshot as unknown as Awaited<ReturnType<AttendanceService['compute']>>) : await this.compute(tx, auth.tenantId, u.id, month);
        out.push({ user: u, locked: Boolean(locked), summary: t.summary, warnings: t.warnings });
      }
      return { month, items: out };
    }, { timeoutMs: 60_000 });
  }

  /**
   * Ay kilidi (attendance.manage): yalnızca bitmiş ay; kişi başına anlık görüntü yazılır. Kilitli ay değişmez
   * (ofis düzeltmesi veritabanında da reddedilir).
   */
  async lock(auth: AuthContext, month: string, userIds: string[] | undefined, ip: string) {
    if (month >= todayIso().slice(0, 7)) throw Errors.conflict('TIMESHEET_MONTH_OPEN');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const users = userIds?.length
        ? await tx.user.findMany({ where: { id: { in: userIds }, roleAssignments: { some: { role: { side: 'COMPANY' } } } }, select: { id: true } })
        : await tx.user.findMany({ where: staffWhere, select: { id: true } });
      let locked = 0;
      for (const u of users) {
        if (await tx.timesheetMonth.count({ where: { userId: u.id, month: monthDate(month) } })) continue;
        const snap = await this.compute(tx, auth.tenantId, u.id, month);
        await tx.timesheetMonth.create({ data: { tenantId: auth.tenantId, userId: u.id, month: monthDate(month), lockedById: auth.userId, snapshot: JSON.parse(JSON.stringify(snap)) as Prisma.InputJsonValue } });
        locked++;
      }
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'attendance.lock', entityType: 'timesheet_month', after: { month, users: users.map((u) => u.id), locked }, ip });
      return { month, locked };
    }, { timeoutMs: 60_000 });
  }

  // ---------- Taramalar (testte zamanlayıcı kapalı; elle çağrılır) ----------

  /**
   * Bugün hatırlatma gidecek iş günü mü? Kapalı gün (hafta sonu) ve tatil listesindeki günde hiçbir şey gitmez.
   * Dönen: o günün mesai başlangıcı/bitişi (dakika) veya null.
   */
  private async workday(tenantId: string, now: Date) {
    const wh = await this.settings.workHours(tenantId);
    const local = localParts(now);
    if (!shiftOn(wh, local.date)) return null;
    return { local, firm: wh };
  }

  /** Kişinin bugünkü mesai başlangıç/bitişi (dakika); 24.12.2026'dan beri kişiye özel saat uygulanır. */
  private static minutesFor(wh: WorkHours, date: string) {
    const sh = shiftOn(wh, date);
    return sh ? { start: minutesOf(sh.start), end: minutesOf(sh.end) } : null;
  }

  /** Hatırlatmaları kapatmış kişiler (Profilim > Bildirimler > Mesai hatırlatmaları): onlara zil kaydı da yazılmaz. */
  private async withoutOptedOut(tx: Tx, userIds: string[]) {
    const off = await pushOptedOut(tx, userIds, 'ATTENDANCE_REMINDERS');
    return userIds.filter((id) => !off.has(id));
  }

  /**
   * Sabah "Günaydın, mesaini başlatmayı unutma" (19.12.2026, sahip isteği): iş gününde mesai başlangıcı + ayardaki
   * dakika (varsayılan 5) geçince, "Günü başlat" demiş olmayan ve sabahı izinli olmayan personele kişi başı günde bir
   * kez. Mesai bitişinden sonra (ör. sunucu gün içinde geç açıldıysa) artık gönderilmez. Dönen: gönderilen sayı.
   */
  async startReminders(tenantId: string, now = new Date()) {
    const s = (await this.settings.staffSettings(tenantId)).attendance;
    if (!s.startReminder) return 0;
    const w = await this.workday(tenantId, now);
    if (!w) return 0;
    const today = w.local.date;
    let sent = 0;
    await this.prisma.tx(tenantId, async (tx) => {
      // 19.12.2026 Cenk: yetkililerin mesaisi tutulmaz; firma sahibine mesai hatırlatması gitmez (ofis ve sahada gider).
      const staff = await usersWithPermission(tx, 'attendance.record', { explicitOnly: true });
      if (!staff.length) return;
      // 24.12.2026: her kişinin kendi mesai başlangıcı/bitişi.
      const hours = await this.personalMap(tx, w.firm, staff);
      const due = staff.filter((id) => {
        const m = AttendanceService.minutesFor(hours.get(id)!, today);
        return m !== null && w.local.minutes >= m.start + s.startReminderMinutes && w.local.minutes < m.end;
      });
      if (!due.length) return;
      const checkedIn = new Set((await effective(tx, { kind: 'CHECK_IN', workDate: toDay(today) })).map((r) => r.userId));
      const onLeave = await this.morningOnLeave(tx, due, today);
      const targets = await this.withoutOptedOut(tx, due.filter((id) => !checkedIn.has(id) && !onLeave.has(id)));
      const names = new Map((await tx.user.findMany({ where: { id: { in: targets } }, ...userRef })).map((u) => [u.id, u.firstName]));
      for (const userId of targets) {
        if (!(await this.remember(tx, tenantId, 'ATT_START', userId, today))) continue;
        await notifyUsers(tx, tenantId, [userId], 'attendance.start_reminder', { date: today, name: names.get(userId) ?? '', url: '/me' }, { now });
        sent++;
      }
    });
    return sent;
  }

  /**
   * Akşam "İyi akşamlar, mesaini bitirmeyi unutma": iş gününde mesai bitişi + ayardaki dakika (varsayılan 0) geçince,
   * bugün "Günü başlat" deyip henüz "Günü bitir" demeyenlere kişi başı günde bir kez. Daha geç gelen "Günü bitirmeyi
   * unuttun" (mesai bitişi + saat) son hatırlatma olarak kalır; o saat geldiyse/aynıysa bu hatırlatma gönderilmez
   * (aynı kişiye arka arkaya iki bildirim gitmesin). Dönen: gönderilen sayı.
   */
  async endReminders(tenantId: string, now = new Date()) {
    const s = (await this.settings.staffSettings(tenantId)).attendance;
    if (!s.endReminder) return 0;
    const w = await this.workday(tenantId, now);
    if (!w) return 0;
    const today = w.local.date;
    let sent = 0;
    await this.prisma.tx(tenantId, async (tx) => {
      const rows = await effective(tx, { workDate: toDay(today) });
      const byUser = new Map<string, EventRow[]>();
      for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
      const open = [...byUser].filter(([, list]) => {
        const lastIn = [...list].reverse().find((r) => r.kind === 'CHECK_IN');
        return lastIn && !list.some((r) => r.kind === 'CHECK_OUT' && r.at >= lastIn.at);
      }).map(([userId]) => userId);
      if (!open.length) return;
      // Yalnız hâlâ aktif ve "Günü başlat / bitir" yetkisi olan personel.
      const allowed = new Set(await usersWithPermission(tx, 'attendance.record', { explicitOnly: true }));
      // 24.12.2026: kişinin kendi mesai bitişi + ayardaki dakika; "unuttun" saati geldiyse bu gönderilmez.
      const hours = await this.personalMap(tx, w.firm, open);
      const due = open.filter((id) => {
        const m = AttendanceService.minutesFor(hours.get(id)!, today);
        if (!m) return false;
        const forgotAt = m.end + Math.round(s.reminderHoursAfterEnd * 60);
        return w.local.minutes >= m.end + s.endReminderMinutes && w.local.minutes < forgotAt;
      });
      const targets = await this.withoutOptedOut(tx, due.filter((id) => allowed.has(id)));
      const names = new Map((await tx.user.findMany({ where: { id: { in: targets } }, ...userRef })).map((u) => [u.id, u.firstName]));
      for (const userId of targets) {
        if (!(await this.remember(tx, tenantId, 'ATT_END', userId, today))) continue;
        await notifyUsers(tx, tenantId, [userId], 'attendance.end_reminder', { date: today, name: names.get(userId) ?? '', url: '/me' }, { now });
        sent++;
      }
    });
    return sent;
  }

  /** Akşam bir kez "Günü bitirmeyi unuttun" (mesai bitişi + ayardaki saat). Dönen: gönderilen hatırlatma sayısı. */
  async forgotReminders(tenantId: string, now = new Date()) {
    const wh = await this.settings.workHours(tenantId);
    const s = (await this.settings.staffSettings(tenantId)).attendance;
    const local = localParts(now);
    let sent = 0;
    await this.prisma.tx(tenantId, async (tx) => {
      const rows = await effective(tx, { workDate: toDay(local.date) });
      const byUser = new Map<string, EventRow[]>();
      for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
      const hours = await this.personalMap(tx, wh, [...byUser.keys()]);
      for (const [userId, list] of byUser) {
        // 24.12.2026: kişinin kendi mesai bitişi (kapalı günde ilk açık günün bitişi).
        const own = hours.get(userId)!;
        const end = minutesOf(shiftOn(own, local.date)?.end ?? fallbackEnd(own));
        if (local.minutes < end + Math.round(s.reminderHoursAfterEnd * 60)) continue;
        const lastIn = [...list].reverse().find((r) => r.kind === 'CHECK_IN');
        if (!lastIn || list.some((r) => r.kind === 'CHECK_OUT' && r.at >= lastIn.at)) continue;
        if (!(await this.remember(tx, tenantId, 'ATT_FORGOT', userId, local.date))) continue;
        await notifyUsers(tx, tenantId, [userId], 'attendance.forgot_checkout', { date: local.date });
        sent++;
      }
    });
    return sent;
  }

  /**
   * Gece taraması: önceki günlerde "Günü bitir" denmemişse o günün son iş kaydının bitişi (bakım tamamlama, arıza
   * kapanışı, iş emri kaydı) "tahmini" çıkış olarak yazılır ve ofisin onayına düşer. Dönen: yazılan çıkış sayısı.
   */
  async autoClose(tenantId: string, now = new Date()) {
    const today = istanbulDate(now);
    let written = 0;
    await this.prisma.tx(tenantId, async (tx) => {
      const rows = await effective(tx, { workDate: { gte: toDay(addDays(today, -7)), lt: toDay(today) } });
      const groups = new Map<string, EventRow[]>();
      for (const r of rows) {
        const k = `${r.userId}|${dayText(r.workDate)}`;
        groups.set(k, [...(groups.get(k) ?? []), r]);
      }
      const days = new Set<string>();
      for (const [k, list] of groups) {
        const lastIn = [...list].reverse().find((r) => r.kind === 'CHECK_IN');
        if (!lastIn || list.some((r) => r.kind === 'CHECK_OUT' && r.at >= lastIn.at)) continue;
        const [userId, date] = k.split('|') as [string, string];
        if (await tx.timesheetMonth.count({ where: { userId, month: monthDate(date.slice(0, 7)) } })) continue;
        const dayEnd = localMidnight(addDays(date, 1));
        const after = { gte: lastIn.at, lt: dayEnd };
        const [m, f, w] = await Promise.all([
          tx.maintenance.findFirst({ where: { performedById: userId, completedAt: after }, orderBy: { completedAt: 'desc' }, select: { completedAt: true } }),
          tx.fault.findFirst({ where: { assigneeId: userId, resolvedAt: after }, orderBy: { resolvedAt: 'desc' }, select: { resolvedAt: true } }),
          tx.workOrderEntry.findFirst({ where: { createdById: userId, occurredAt: after }, orderBy: { occurredAt: 'desc' }, select: { occurredAt: true } }),
        ]);
        const candidates = [m?.completedAt, f?.resolvedAt, w?.occurredAt].filter((x): x is Date => Boolean(x));
        const at = candidates.length ? new Date(Math.max(...candidates.map((c) => c.getTime()))) : lastIn.at;
        const e = await tx.attendanceEvent.create({ data: { tenantId, userId, kind: 'CHECK_OUT', at, workDate: toDay(date), source: 'AUTO', estimated: true, reason: candidates.length ? 'LAST_WORK' : 'NO_WORK' } });
        await this.audit.log(tx, { tenantId, action: 'attendance.auto_check_out', entityType: 'attendance_event', entityId: e.id, after: { userId, date, at, basis: e.reason } });
        days.add(date);
        written++;
      }
      if (days.size) {
        const office = await usersWithPermission(tx, 'attendance.manage');
        if (await this.remember(tx, tenantId, 'ATT_ESTIMATED', null, today))
          await notifyUsers(tx, tenantId, office, 'attendance.estimated_pending', { count: written });
      }
    });
    return written;
  }

  /** Önceki ay ayın N. gününden sonra hâlâ kilitlenmemişse ofise bir kez uyarı. */
  async lockReminder(tenantId: string, now = new Date()) {
    const today = istanbulDate(now);
    const s = (await this.settings.staffSettings(tenantId)).attendance;
    if (Number(today.slice(8, 10)) < s.lockReminderDay) return 0;
    const prev = previousPeriod(today.slice(0, 7));
    return this.prisma.tx(tenantId, async (tx) => {
      const staff = await tx.user.count({ where: staffWhere });
      const locked = await tx.timesheetMonth.count({ where: { month: monthDate(prev) } });
      if (!staff || locked >= staff) return 0;
      if (!(await this.remember(tx, tenantId, 'ATT_LOCK', null, `${prev}-01`))) return 0;
      await notifyUsers(tx, tenantId, await usersWithPermission(tx, 'attendance.manage'), 'attendance.month_unlocked', { month: prev });
      return 1;
    });
  }

  remember(tx: Tx, tenantId: string, kind: string, refId: string | null, refDate: string) {
    return remember(tx, tenantId, kind, refId, refDate);
  }
}

export const lockedError = () => new AppError(HttpStatus.CONFLICT, 'TIMESHEET_LOCKED');
