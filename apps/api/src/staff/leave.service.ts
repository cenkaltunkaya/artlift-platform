import { HttpStatus, Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import {
  addDays,
  anniversaries,
  countLeaveDays,
  fullYears,
  istanbulDate,
  leaveEntitlement,
  monthRange,
  weekStartOf,
  weeksOverlapping,
  type leaveApproveSchema,
  type leaveLedgerEntrySchema,
  type leaveListSchema,
  type leavePreviewSchema,
  type leaveRequestSchema,
  type leaveShortenSchema,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { notifyUsers, usersWithPermission } from '../contracts/common.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { assertSelfOr, assertStaffUser, D, dayText, days1, fullName, leaveBalance, STAFF_SEQ, toDay, todayIso, userRef, ZERO, assertNotOwnRequest } from './common.js';
import type { Prisma } from '../generated/prisma/client.js';

type RequestInput = z.output<typeof leaveRequestSchema>;
type PreviewInput = z.output<typeof leavePreviewSchema>;
type User = { id: string; firstName: string; lastName: string };
type LeaveRow = Prisma.LeaveRequestGetPayload<object>;

function leaveView(l: LeaveRow, users: Map<string, User>) {
  return {
    id: l.id,
    number: l.number,
    user: users.get(l.userId) ?? null,
    type: l.type,
    subtype: l.subtype,
    startDate: dayText(l.startDate),
    endDate: dayText(l.endDate),
    startHalf: l.startHalf,
    endHalf: l.endHalf,
    days: days1(l.days),
    status: l.status,
    note: l.note,
    requestedBy: users.get(l.requestedById) ?? null,
    decidedBy: l.decidedById ? (users.get(l.decidedById) ?? null) : null,
    decidedAt: l.decidedAt,
    decisionNote: l.decisionNote,
    onCallDecision: l.onCallDecision,
    cancelledAt: l.cancelledAt,
    cancelReason: l.cancelReason,
    createdAt: l.createdAt,
    version: l.version,
  };
}

/**
 * İzin (Aşama 12): bakiye hareketleri (açılış, yıl dönümü hakkı, kullanım, düzeltme, ters kayıt), talep/onay, nöbet
 * çakışması, aynı anda izin sınırı, izin listesi. Yalnızca yıllık izin bakiyeden düşer. Satırlar silinmez.
 */
@Injectable()
export class LeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  private async users(tx: Tx, ids: (string | null | undefined)[]) {
    const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    return new Map((await tx.user.findMany({ where: { id: { in: list } }, ...userRef })).map((u) => [u.id, u]));
  }

  /** Talep sahibi: kendisi; ofis (leave.read/approve) personel adına girebilir. */
  private targetUser(auth: AuthContext, userId?: string) {
    if (!userId || userId === auth.userId) return auth.userId;
    if (!auth.permissions.has('leave.read') && !auth.permissions.has('leave.approve')) throw Errors.forbidden();
    return userId;
  }

  /** Düşülecek gün, bakiye, kalan ve uyarılar (bakiye eksiye düşer, nöbet çakışması, aynı anda izin sınırı). */
  private async evaluate(tx: Tx, tenantId: string, userId: string, input: PreviewInput, excludeId?: string) {
    const wh = await this.settings.workHours(tenantId);
    const s = await this.settings.staffSettings(tenantId);
    const days = countLeaveDays(input, wh, s.leave.saturday);
    const balance = await leaveBalance(tx, userId);
    const pending = await tx.leaveRequest.aggregate({ where: { userId, type: 'ANNUAL', status: 'REQUESTED', ...(excludeId ? { id: { not: excludeId } } : {}) }, _sum: { days: true } });
    const pendingDays = pending._sum.days ?? ZERO;
    const remainingAfter = input.type === 'ANNUAL' ? balance.minus(pendingDays).minus(D(days)) : balance.minus(pendingDays);
    const warnings: string[] = [];
    if (input.type === 'ANNUAL' && remainingAfter.lt(ZERO)) warnings.push('BALANCE_NEGATIVE');
    const weeks = weeksOverlapping(input.startDate, input.endDate);
    const onCall = await tx.onCallWeek.findMany({ where: { userId, weekStart: { in: weeks.map(toDay) } }, select: { weekStart: true } });
    const onCallWeeks = onCall.map((w) => dayText(w.weekStart)).sort();
    if (onCallWeeks.length) warnings.push('ONCALL_CONFLICT');
    // Aynı gün izinli diğer personel (onaylı + bekleyen)
    const others = await tx.leaveRequest.findMany({
      where: { userId: { not: userId }, status: { in: ['APPROVED', 'REQUESTED'] }, startDate: { lte: toDay(input.endDate) }, endDate: { gte: toDay(input.startDate) }, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { userId: true, startDate: true, endDate: true },
    });
    let maxSameDay = 0;
    for (let d = input.startDate; d <= input.endDate; d = addDays(d, 1)) {
      const n = new Set(others.filter((o) => dayText(o.startDate) <= d && dayText(o.endDate) >= d).map((o) => o.userId)).size;
      maxSameDay = Math.max(maxSameDay, n);
    }
    if (maxSameDay + 1 > s.leave.maxConcurrent) warnings.push('CONCURRENT_LIMIT');
    return { days, balance: days1(balance)!, pendingDays: days1(pendingDays)!, remainingAfter: days1(remainingAfter)!, onCallWeeks, sameDayOthers: maxSameDay, warnings };
  }

  async preview(auth: AuthContext, input: PreviewInput) {
    const userId = this.targetUser(auth, input.userId);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await assertStaffUser(tx, userId);
      return this.evaluate(tx, auth.tenantId, userId, input);
    });
  }

  /** İzin talebi: bakiye yetmese de gönderilebilir ("önden izin"); onaylayan uyarıyı görür. Çevrimdışı tekrar güvenli. */
  async create(auth: AuthContext, input: RequestInput, ip: string) {
    const userId = this.targetUser(auth, input.userId);
    const created = await this.prisma.tx(auth.tenantId, async (tx) => {
      if (input.clientId) {
        const dup = await tx.leaveRequest.findUnique({ where: { tenantId_clientId: { tenantId: auth.tenantId, clientId: input.clientId } } });
        if (dup) {
          if (dup.userId !== userId) throw Errors.conflict('CLIENT_ID_REUSED');
          return { leave: dup, evaluation: await this.evaluate(tx, auth.tenantId, userId, { ...input, startDate: dayText(dup.startDate), endDate: dayText(dup.endDate) }, dup.id) };
        }
      }
      await assertStaffUser(tx, userId);
      const ev = await this.evaluate(tx, auth.tenantId, userId, input);
      if (D(ev.days).lte(ZERO)) throw Errors.badRequest('LEAVE_NO_WORKDAYS');
      const number = await nextDocumentNumber(tx, auth.tenantId, STAFF_SEQ.leave[0], STAFF_SEQ.leave[1]);
      const leave = await tx.leaveRequest.create({
        data: {
          tenantId: auth.tenantId,
          number,
          userId,
          type: input.type,
          subtype: input.type === 'EXCUSE' ? input.subtype : '',
          startDate: toDay(input.startDate),
          endDate: toDay(input.endDate),
          startHalf: input.startHalf,
          endHalf: input.endHalf,
          days: D(ev.days),
          note: input.note,
          requestedById: auth.userId,
          clientId: input.clientId ?? null,
        },
      });
      const u = await tx.user.findUniqueOrThrow({ where: { id: userId }, ...userRef });
      const approvers = (await usersWithPermission(tx, 'leave.approve')).filter((id) => id !== userId);
      await notifyUsers(tx, auth.tenantId, approvers, 'leave.requested', { leaveId: leave.id, number, name: fullName(u), startDate: input.startDate, endDate: input.endDate, days: ev.days });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'leave.request', entityType: 'leave_request', entityId: leave.id, after: { number, userId, type: input.type, startDate: input.startDate, endDate: input.endDate, days: ev.days, warnings: ev.warnings }, ip });
      return { leave, evaluation: ev };
    });
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const users = await this.users(tx, [created.leave.userId, created.leave.requestedById]);
      return { ...leaveView(created.leave, users), evaluation: created.evaluation };
    });
  }

  async get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const l = await tx.leaveRequest.findUnique({ where: { id } });
      if (!l) throw Errors.notFound();
      assertSelfOr(auth, l.userId, 'leave.read', 'leave.approve');
      const users = await this.users(tx, [l.userId, l.requestedById, l.decidedById]);
      const evaluation = l.status === 'REQUESTED' ? await this.evaluate(tx, auth.tenantId, l.userId, { type: l.type, startDate: dayText(l.startDate), endDate: dayText(l.endDate), startHalf: l.startHalf, endHalf: l.endHalf }, l.id) : null;
      return { ...leaveView(l, users), evaluation };
    });
  }

  /** Liste: leave.read hepsini; diğerleri yalnızca kendi izinlerini görür (başkasının kaydı hiç dönmez). */
  async list(auth: AuthContext, q: z.output<typeof leaveListSchema>) {
    const all = auth.permissions.has('leave.read') || auth.permissions.has('leave.approve');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.LeaveRequestWhereInput = {
        ...(all ? (q.userId ? { userId: q.userId } : {}) : { userId: auth.userId }),
        ...(q.status ? { status: q.status } : {}),
        ...(q.type ? { type: q.type } : {}),
      };
      if (q.month) {
        const r = monthRange(q.month);
        Object.assign(where, { startDate: { lte: toDay(r.to) }, endDate: { gte: toDay(r.from) } });
      }
      const rows = await tx.leaveRequest.findMany({ where, orderBy: [{ startDate: 'desc' }, { id: 'desc' }], take: q.limit });
      const users = await this.users(tx, rows.flatMap((l) => [l.userId, l.requestedById, l.decidedById]));
      return rows.map((l) => leaveView(l, users));
    });
  }

  /** Bakiye ve hareketler (kişinin kendisi veya leave.read). */
  async balance(auth: AuthContext, userId: string) {
    assertSelfOr(auth, userId, 'leave.read', 'leave.approve', 'staff.manage');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.leaveLedger.findMany({ where: { userId }, orderBy: [{ effectiveOn: 'asc' }, { createdAt: 'asc' }] });
      const pending = await tx.leaveRequest.aggregate({ where: { userId, type: 'ANNUAL', status: 'REQUESTED' }, _sum: { days: true } });
      const total = rows.reduce((s, r) => s.plus(r.days), ZERO);
      return {
        userId,
        balance: days1(total),
        pendingDays: days1(pending._sum.days ?? ZERO),
        entries: rows.map((r) => ({ id: r.id, kind: r.kind, days: days1(r.days), effectiveOn: dayText(r.effectiveOn), leaveRequestId: r.leaveRequestId, reason: r.reason, createdAt: r.createdAt })),
      };
    });
  }

  /** Açılış bakiyesi (bir kez, tarihli) veya gerekçeli düzeltme (staff.manage). Satır silinmez. */
  async addLedgerEntry(auth: AuthContext, userId: string, input: z.output<typeof leaveLedgerEntrySchema>, ip: string) {
    if (input.kind === 'ADJUSTMENT' && input.reason.length < 3) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { reason: 'errors.reason_required' } });
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await assertStaffUser(tx, userId, { allowArchived: true });
      if (input.kind === 'OPENING' && (await tx.leaveLedger.count({ where: { userId, kind: 'OPENING' } }))) throw Errors.conflict('LEAVE_OPENING_EXISTS');
      const row = await tx.leaveLedger.create({ data: { tenantId: auth.tenantId, userId, kind: input.kind, days: D(input.days), effectiveOn: toDay(input.effectiveOn), reason: input.reason, createdById: auth.userId } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: `leave.${input.kind.toLowerCase()}`, entityType: 'leave_ledger', entityId: row.id, after: { userId, days: input.days, effectiveOn: input.effectiveOn, reason: input.reason }, ip });
      return { id: row.id, balance: days1(await leaveBalance(tx, userId)) };
    });
  }

  /**
   * Onay (leave.approve). İzin personelin nöbet haftasıyla çakışıyorsa her çakışan hafta için karar zorunludur:
   * başka personele devir veya açıkça "nöbetsiz kalsın" (userId: null). Seçim nöbet takvimine ve işlem geçmişine yazılır.
   */
  /**
   * `strict` (Onaylar'da satırdan / toplu onay, 19.12.2026): değerlendirmede uyarı varsa (bakiye eksiye düşüyor, aynı gün
   * sınırı, nöbet çakışması) onaylanmaz; `LEAVE_NEEDS_REVIEW` ile talep sayfasındaki onay penceresine yönlendirilir.
   */
  async approve(auth: AuthContext, id: string, input: z.output<typeof leaveApproveSchema>, ip: string, opts: { strict?: boolean } = {}) {
    const r = await this.prisma.tx(auth.tenantId, async (tx) => {
      const l = await tx.leaveRequest.findUnique({ where: { id } });
      if (!l) throw Errors.notFound();
      assertNotOwnRequest(auth, l.userId);
      if (l.status !== 'REQUESTED') throw Errors.conflict('LEAVE_NOT_PENDING');
      const ev = await this.evaluate(tx, auth.tenantId, l.userId, { type: l.type, startDate: dayText(l.startDate), endDate: dayText(l.endDate), startHalf: l.startHalf, endHalf: l.endHalf }, l.id);
      if (opts.strict && ev.warnings.length) throw new AppError(HttpStatus.CONFLICT, 'LEAVE_NEEDS_REVIEW', { meta: { warnings: ev.warnings } });
      const decisions = new Map(input.onCall.map((d) => [d.weekStart, d.userId]));
      const missing = ev.onCallWeeks.filter((w) => !decisions.has(w));
      if (missing.length) throw new AppError(HttpStatus.CONFLICT, 'LEAVE_ONCALL_DECISION_REQUIRED', { meta: { weeks: missing } });
      let handed = false;
      for (const week of ev.onCallWeeks) {
        const to = decisions.get(week) ?? null;
        if (to) {
          if (to === l.userId) throw Errors.badRequest('ONCALL_SAME_USER');
          await assertStaffUser(tx, to);
          handed = true;
        }
        const row = await tx.onCallWeek.findUniqueOrThrow({ where: { tenantId_weekStart: { tenantId: auth.tenantId, weekStart: toDay(week) } } });
        const after = await tx.onCallWeek.update({ where: { id: row.id }, data: { userId: to, note: `${l.number}`, version: { increment: 1 } } });
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'oncall.update',
          entityType: 'on_call_week',
          entityId: row.id,
          before: { weekStart: week, userId: row.userId, note: row.note },
          after: { weekStart: week, userId: after.userId, note: after.note, leave: l.number, decision: to ? 'HANDED_OVER' : 'LEFT_EMPTY' },
          ip,
        });
      }
      const onCallDecision = ev.onCallWeeks.length ? (handed ? 'HANDED_OVER' : 'LEFT_EMPTY') : 'NONE';
      const { count } = await tx.leaveRequest.updateMany({
        where: { id, status: 'REQUESTED' },
        data: { status: 'APPROVED', decidedById: auth.userId, decidedAt: new Date(), decisionNote: input.note, onCallDecision, version: { increment: 1 } },
      });
      if (!count) throw Errors.conflict('LEAVE_NOT_PENDING');
      if (l.type === 'ANNUAL') {
        await tx.leaveLedger.create({ data: { tenantId: auth.tenantId, userId: l.userId, kind: 'USAGE', days: l.days.negated(), effectiveOn: l.startDate, leaveRequestId: l.id, reason: l.number, createdById: auth.userId } });
      }
      if (l.userId !== auth.userId) await notifyUsers(tx, auth.tenantId, [l.userId], 'leave.approved', { leaveId: l.id, number: l.number, startDate: dayText(l.startDate), endDate: dayText(l.endDate) });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'leave.approve', entityType: 'leave_request', entityId: id, before: { status: l.status }, after: { status: 'APPROVED', onCallDecision, onCall: input.onCall, warnings: ev.warnings, note: input.note }, ip });
      return { warnings: ev.warnings };
    });
    return { ...(await this.get(auth, id)), warnings: r.warnings };
  }

  async reject(auth: AuthContext, id: string, note: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const l = await tx.leaveRequest.findUnique({ where: { id } });
      if (!l) throw Errors.notFound();
      assertNotOwnRequest(auth, l.userId);
      const { count } = await tx.leaveRequest.updateMany({ where: { id, status: 'REQUESTED' }, data: { status: 'REJECTED', decidedById: auth.userId, decidedAt: new Date(), decisionNote: note, version: { increment: 1 } } });
      if (!count) throw Errors.conflict('LEAVE_NOT_PENDING');
      if (l.userId !== auth.userId) await notifyUsers(tx, auth.tenantId, [l.userId], 'leave.rejected', { leaveId: l.id, number: l.number, startDate: dayText(l.startDate), endDate: dayText(l.endDate) });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'leave.reject', entityType: 'leave_request', entityId: id, after: { status: 'REJECTED', note }, ip });
    });
    return this.get(auth, id);
  }

  /**
   * İptal: onaydan önce talep eden (veya onaylayan); onaydan sonra yalnızca onaylayan (leave.approve), gerekçeli.
   * Başlamış izin iptal edilmez, kısaltılır. Onaylı yıllık izin iptalinde günler bakiyeye geri döner.
   */
  async cancel(auth: AuthContext, id: string, reason: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const l = await tx.leaveRequest.findUnique({ where: { id } });
      if (!l) throw Errors.notFound();
      const own = l.userId === auth.userId || l.requestedById === auth.userId;
      if (!own && !auth.permissions.has('leave.approve')) {
        if (!auth.permissions.has('leave.read')) throw Errors.notFound();
        throw Errors.forbidden();
      }
      if (l.status === 'APPROVED') {
        if (!auth.permissions.has('leave.approve')) throw Errors.forbidden();
        if (reason.length < 3) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { reason: 'errors.reason_required' } });
        if (dayText(l.startDate) <= todayIso()) throw Errors.conflict('LEAVE_STARTED');
      } else if (l.status !== 'REQUESTED') throw Errors.conflict('LEAVE_NOT_PENDING');
      const { count } = await tx.leaveRequest.updateMany({ where: { id, status: l.status }, data: { status: 'CANCELLED', cancelledById: auth.userId, cancelledAt: new Date(), cancelReason: reason, version: { increment: 1 } } });
      if (!count) throw Errors.conflict('LEAVE_NOT_PENDING');
      if (l.status === 'APPROVED' && l.type === 'ANNUAL')
        await tx.leaveLedger.create({ data: { tenantId: auth.tenantId, userId: l.userId, kind: 'REVERSAL', days: l.days, effectiveOn: l.startDate, leaveRequestId: l.id, reason, createdById: auth.userId } });
      if (l.userId !== auth.userId) await notifyUsers(tx, auth.tenantId, [l.userId], 'leave.cancelled', { leaveId: l.id, number: l.number, startDate: dayText(l.startDate), endDate: dayText(l.endDate) });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'leave.cancel', entityType: 'leave_request', entityId: id, before: { status: l.status }, after: { status: 'CANCELLED', reason }, ip });
    });
    return this.get(auth, id);
  }

  /** Başlamış (onaylı) izni kısaltma: kullanılmayan günler bakiyeye geri döner (leave.approve, gerekçeli). */
  async shorten(auth: AuthContext, id: string, input: z.output<typeof leaveShortenSchema>, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const l = await tx.leaveRequest.findUnique({ where: { id } });
      if (!l) throw Errors.notFound();
      if (l.status !== 'APPROVED') throw Errors.conflict('LEAVE_NOT_APPROVED');
      if (input.endDate < dayText(l.startDate) || input.endDate > dayText(l.endDate)) throw Errors.badRequest('LEAVE_INVALID_END');
      const wh = await this.settings.workHours(auth.tenantId);
      const s = await this.settings.staffSettings(auth.tenantId);
      const days = D(countLeaveDays({ startDate: dayText(l.startDate), endDate: input.endDate, startHalf: l.startHalf, endHalf: input.endHalf }, wh, s.leave.saturday));
      const diff = l.days.minus(days);
      if (diff.lte(ZERO)) throw Errors.badRequest('LEAVE_INVALID_END');
      await tx.leaveRequest.update({ where: { id }, data: { endDate: toDay(input.endDate), endHalf: input.endHalf, days, version: { increment: 1 } } });
      if (l.type === 'ANNUAL') await tx.leaveLedger.create({ data: { tenantId: auth.tenantId, userId: l.userId, kind: 'REVERSAL', days: diff, effectiveOn: toDay(input.endDate), leaveRequestId: l.id, reason: input.reason, createdById: auth.userId } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'leave.shorten', entityType: 'leave_request', entityId: id, before: { endDate: dayText(l.endDate), days: days1(l.days) }, after: { endDate: input.endDate, days: days1(days), returned: days1(diff), reason: input.reason }, ip });
    });
    return this.get(auth, id);
  }

  /** Teknisyenin "İzin iste + kalan günüm" ekranı. */
  async mine(auth: AuthContext) {
    const b = await this.balance(auth, auth.userId);
    const rows = await this.list(auth, { userId: auth.userId, limit: 50 });
    return { balance: b.balance, pendingDays: b.pendingDays, requests: rows };
  }

  /** Aylık izin listesi: her gün kim izinli, nöbetçi kim (tek liste; takvim ekranı yok). */
  async calendar(auth: AuthContext, month: string) {
    const r = monthRange(month);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const leaves = await tx.leaveRequest.findMany({ where: { status: { in: ['APPROVED', 'REQUESTED'] }, startDate: { lte: toDay(r.to) }, endDate: { gte: toDay(r.from) } } });
      const weeks = await tx.onCallWeek.findMany({ where: { weekStart: { gte: toDay(weekStartOf(r.from)), lte: toDay(r.to) } } });
      const users = await this.users(tx, [...leaves.map((l) => l.userId), ...weeks.map((w) => w.userId)]);
      const byWeek = new Map(weeks.map((w) => [dayText(w.weekStart), w.userId]));
      const days: { date: string; onLeave: { leaveId: string; user: User | null; type: string; status: string; half: boolean }[]; onCall: User | null }[] = [];
      for (let d = r.from; d <= r.to; d = addDays(d, 1)) {
        const onCallId = byWeek.get(weekStartOf(d)) ?? null;
        days.push({
          date: d,
          onLeave: leaves
            .filter((l) => dayText(l.startDate) <= d && dayText(l.endDate) >= d)
            .map((l) => ({ leaveId: l.id, user: users.get(l.userId) ?? null, type: l.type, status: l.status, half: (l.startHalf && dayText(l.startDate) === d) || (l.endHalf && dayText(l.endDate) === d) })),
          onCall: onCallId ? (users.get(onCallId) ?? null) : null,
        });
      }
      return { month, days };
    });
  }

  // ---------- Tarama ----------

  /**
   * Yıl dönümü hakları (günlük tarama). Kıdem başlangıcından itibaren her yıl dönümünde bir kez yazılır (tekil indeks):
   * açılış bakiyesi girildiyse açılış tarihinden sonraki, girilmediyse personel kartının açıldığı günden itibaren olan
   * yıl dönümleri. Dönen: yazılan hak sayısı.
   */
  async accrue(tenantId: string, now = new Date()) {
    const today = istanbulDate(now);
    const s = await this.settings.staffSettings(tenantId);
    let written = 0;
    await this.prisma.tx(tenantId, async (tx) => {
      const profiles = await tx.staffProfile.findMany({ where: { terminatedOn: null }, select: { userId: true, seniorityStart: true, birthDate: true, extraLeaveDays: true, createdAt: true } });
      const active = new Set((await tx.user.findMany({ where: { ...staffWhere, id: { in: profiles.map((p) => p.userId) } }, select: { id: true } })).map((u) => u.id));
      const openings = new Map((await tx.leaveLedger.findMany({ where: { kind: 'OPENING' }, select: { userId: true, effectiveOn: true } })).map((o) => [o.userId, dayText(o.effectiveOn)]));
      for (const p of profiles) {
        if (!active.has(p.userId)) continue;
        const opening = openings.get(p.userId);
        const created = istanbulDate(p.createdAt);
        for (const a of anniversaries(dayText(p.seniorityStart), today)) {
          if (opening ? a.date <= opening : a.date < created) continue;
          const age = p.birthDate ? fullYears(dayText(p.birthDate), a.date) : null;
          const days = leaveEntitlement(a.years, age, s.leave, p.extraLeaveDays.toFixed(1));
          if (D(days).lte(ZERO)) continue;
          const n = await tx.$executeRaw`
            INSERT INTO leave_ledger (id, tenant_id, user_id, kind, days, effective_on, reason)
            VALUES (${uuidv7()}::uuid, ${tenantId}::uuid, ${p.userId}::uuid, 'ACCRUAL'::"LeaveLedgerKind", ${days}::numeric, ${a.date}::date, ${`${a.years}`})
            ON CONFLICT (tenant_id, user_id, effective_on) WHERE kind = 'ACCRUAL' DO NOTHING`;
          if (n) {
            written++;
            await notifyUsers(tx, tenantId, [p.userId], 'leave.accrued', { days, date: a.date, years: a.years });
            await this.audit.log(tx, { tenantId, action: 'leave.accrual', entityType: 'leave_ledger', entityId: p.userId, after: { userId: p.userId, days, date: a.date, years: a.years, age } });
          }
        }
      }
    });
    return written;
  }

  /** Belirli gün izinli personel (bildirim süzgeci için). */
  async onLeave(tenantId: string, date: string) {
    return this.prisma.tx(tenantId, async (tx) => {
      const rows = await tx.leaveRequest.findMany({ where: { status: 'APPROVED', startDate: { lte: toDay(date) }, endDate: { gte: toDay(date) } }, select: { userId: true } });
      return new Set(rows.map((r) => r.userId));
    });
  }
}

