import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  QR_PERMISSION_APPROVED_NOTIFICATION,
  QR_PERMISSION_REJECTED_NOTIFICATION,
  QR_PERMISSION_REQUESTED_NOTIFICATION,
  QR_PERMISSION_VALID_HOURS,
  qrPermissionListSchema,
  qrPermissionUsable,
  type QrPermissionCreateInput,
  type QrPermissionKind,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { notifyUsers } from '../messaging/outbox.js';
import { usersWithPermission } from '../contracts/common.js';
import type { Prisma } from '../generated/prisma/client.js';

type ListQuery = z.output<typeof qrPermissionListSchema>;

/** İzni onaylayan/reddeden: bakım yönetimi yetkisi olan ofis (docs/01 "Ar-Ge tur 6 kalanları" 2). */
export const QR_PERMISSION_APPROVER = 'maintenance.manage' as const;
const KIND_PERMISSION: Record<QrPermissionKind, string> = { MAINTENANCE: 'maintenance.perform', FAULT: 'fault.claim' };

const select = {
  id: true,
  userId: true,
  elevatorId: true,
  kind: true,
  faultId: true,
  reason: true,
  note: true,
  status: true,
  decidedById: true,
  decidedAt: true,
  decisionNote: true,
  usedAt: true,
  usedRefId: true,
  createdAt: true,
} as const satisfies Prisma.QrPermissionRequestSelect;
type Row = Prisma.QrPermissionRequestGetPayload<{ select: typeof select }>;

/** Ayrıntı ekranları için kısa özet: neden, onaylayan, ne zaman (bakım/arıza "QR'sız · ofis izniyle"). */
export async function qrPermissionInfo(tx: Tx, id: string) {
  const r = await tx.qrPermissionRequest.findUnique({ where: { id }, select: { id: true, reason: true, note: true, decidedAt: true, decidedById: true } });
  if (!r) return null;
  const by = r.decidedById ? await tx.user.findUnique({ where: { id: r.decidedById }, select: { id: true, firstName: true, lastName: true } }) : null;
  return { id: r.id, reason: r.reason, note: r.note, decidedAt: r.decidedAt, decidedBy: by };
}

/**
 * Başlatmada izni kullanır (aynı işlem içinde): kişi + asansör + tür (+ arıza) eşleşmeli, onaylı, kullanılmamış ve
 * onaydan sonra 12 saat içinde olmalı. Koşullu güncellemeyle bir kez kullanılır; olmazsa 400 QR_PERMISSION_INVALID.
 */
export async function useQrPermission(tx: Tx, auth: AuthContext, id: string, m: { kind: QrPermissionKind; elevatorId: string; faultId?: string | null; refId: string }) {
  const now = new Date();
  const r = await tx.qrPermissionRequest.findUnique({ where: { id }, select: { userId: true, elevatorId: true, kind: true, faultId: true, status: true, decidedAt: true, usedAt: true } });
  const fits = r && r.userId === auth.userId && r.elevatorId === m.elevatorId && r.kind === m.kind && (m.kind !== 'FAULT' || !r.faultId || r.faultId === m.faultId);
  if (!r || !fits || !qrPermissionUsable(r, now)) throw Errors.badRequest('QR_PERMISSION_INVALID');
  const { count } = await tx.qrPermissionRequest.updateMany({ where: { id, status: 'APPROVED', usedAt: null }, data: { status: 'USED', usedAt: now, usedRefId: m.refId } });
  if (!count) throw Errors.badRequest('QR_PERMISSION_INVALID');
}

/**
 * Ar-Ge tur 6 kalanları (23.12.2026): QR okunmuyorsa teknisyen ofisten izin ister; ofis Onaylar'dan tek dokunuşla
 * onaylar/reddeder. İzin tek seferliktir (kişi + asansör + iş), onaydan sonra 12 saat geçerlidir.
 */
@Injectable()
export class QrPermissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  private async view(tx: Tx, rows: Row[]) {
    const elevatorIds = [...new Set(rows.map((r) => r.elevatorId))];
    const faultIds = [...new Set(rows.map((r) => r.faultId).filter((v): v is string => !!v))];
    const userIds = [...new Set(rows.flatMap((r) => [r.userId, r.decidedById]).filter((v): v is string => !!v))];
    const [elevators, faults, users] = await Promise.all([
      tx.elevator.findMany({ where: { id: { in: elevatorIds } }, select: { id: true, code: true, name: true, building: { select: { id: true, name: true } } } }),
      tx.fault.findMany({ where: { id: { in: faultIds } }, select: { id: true, number: true, trapped: true } }),
      tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } }),
    ]);
    const e = new Map(elevators.map((x) => [x.id, x]));
    const f = new Map(faults.map((x) => [x.id, x]));
    const u = new Map(users.map((x) => [x.id, x]));
    const now = new Date();
    return rows.map((r) => ({
      ...r,
      elevator: e.get(r.elevatorId) ?? null,
      fault: r.faultId ? (f.get(r.faultId) ?? null) : null,
      user: u.get(r.userId) ?? null,
      decidedBy: r.decidedById ? (u.get(r.decidedById) ?? null) : null,
      usable: qrPermissionUsable(r, now),
      expiresAt: r.decidedAt && r.status === 'APPROVED' ? new Date(r.decidedAt.getTime() + QR_PERMISSION_VALID_HOURS * 3_600_000) : null,
    }));
  }

  async create(auth: AuthContext, input: QrPermissionCreateInput, ip: string) {
    if (!auth.permissions.has(KIND_PERMISSION[input.kind])) throw Errors.forbidden();
    const cfg = await this.settings.maintenanceSettings(auth.tenantId);
    // İzin yalnız QR zorunluyken ve kişi kendisi atlayamıyorsa anlamlıdır.
    if (!cfg.qrRequired || auth.permissions.has('maintenance.skip_qr')) throw Errors.conflict('QR_PERMISSION_NOT_NEEDED');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      let elevatorId: string;
      let faultId: string | null = null;
      if (input.kind === 'FAULT') {
        const f = await tx.fault.findUnique({ where: { id: input.faultId! }, select: { id: true, elevatorId: true, status: true, assigneeId: true, deletedAt: true, elevator: { select: { code: true } } } });
        // Teknisyen yalnız kendisine atanmış ya da havuzdaki arıza için ister (başkasınınki görünmez).
        if (!f || f.deletedAt || (f.assigneeId && f.assigneeId !== auth.userId)) throw Errors.notFound();
        if (f.status === 'RESOLVED' || f.status === 'CANCELLED') throw Errors.conflict('FAULT_CLOSED');
        if (input.code && input.code.toUpperCase() !== f.elevator.code.toUpperCase()) throw Errors.badRequest('FAULT_ELEVATOR_MISMATCH');
        elevatorId = f.elevatorId;
        faultId = f.id;
      } else {
        const e = await tx.elevator.findFirst({ where: { code: { equals: input.code.toUpperCase(), mode: 'insensitive' } }, select: { id: true, archivedAt: true, labelColor: true } });
        if (!e) throw Errors.badRequest('ELEVATOR_CODE_NOT_FOUND');
        if (e.archivedAt) throw Errors.conflict('ELEVATOR_ARCHIVED');
        // Kırmızı etiketli asansörde bakım zaten başlatılamaz: ofise boşuna izin sorulmaz.
        if (cfg.redLabelBlocked && e.labelColor === 'RED') throw Errors.conflict('ELEVATOR_RED_LABEL');
        elevatorId = e.id;
      }
      // Aynı iş için bekleyen (ya da kullanılabilir onaylı) istek varsa yenisi açılmaz: aynısı döner.
      const open = await tx.qrPermissionRequest.findMany({ where: { userId: auth.userId, elevatorId, kind: input.kind, faultId, status: { in: ['PENDING', 'APPROVED'] } }, select, orderBy: { createdAt: 'desc' } });
      const live = open.find((r) => r.status === 'PENDING' || qrPermissionUsable(r, new Date()));
      if (live) return { ...(await this.view(tx, [live]))[0]!, duplicate: true };
      const row = await tx.qrPermissionRequest.create({
        data: { tenantId: auth.tenantId, userId: auth.userId, elevatorId, kind: input.kind, faultId, reason: input.reason, note: input.note },
        select,
      });
      const [v] = await this.view(tx, [row]);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'field.qr_permission_request', entityType: 'qr_permission_request', entityId: row.id, after: { kind: row.kind, elevator: v!.elevator?.code, fault: v!.fault?.number ?? null, reason: row.reason }, ip });
      const office = (await usersWithPermission(tx, QR_PERMISSION_APPROVER)).filter((id) => id !== auth.userId);
      await notifyUsers(tx, auth.tenantId, office, QR_PERMISSION_REQUESTED_NOTIFICATION, {
        qrPermissionId: row.id,
        elevator: v!.elevator?.code ?? '',
        building: v!.elevator?.building.name ?? '',
        ...(v!.fault ? { number: v!.fault.number } : {}),
        url: '/staff/approvals',
      });
      return { ...v!, duplicate: false };
    });
  }

  list(auth: AuthContext, q: ListQuery) {
    const mine = q.mine === '1' || q.mine === 'true';
    if (!mine && !auth.permissions.has(QR_PERMISSION_APPROVER)) throw Errors.forbidden();
    if (mine && !auth.permissions.has('maintenance.perform') && !auth.permissions.has('fault.claim')) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where = { ...(mine ? { userId: auth.userId } : {}), ...(q.status === 'ALL' ? {} : { status: q.status }) };
      const rows = await tx.qrPermissionRequest.findMany({ where, select, orderBy: { createdAt: 'desc' }, take: q.limit });
      const count = await tx.qrPermissionRequest.count({ where });
      return { items: await this.view(tx, rows), count };
    });
  }

  async decide(auth: AuthContext, id: string, approve: boolean, note: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await tx.qrPermissionRequest.findUnique({ where: { id }, select });
      if (!r) throw Errors.notFound();
      if (r.status !== 'PENDING') throw new AppError(HttpStatus.CONFLICT, 'QR_PERMISSION_DECIDED', { meta: { status: r.status } });
      const status = approve ? 'APPROVED' : 'REJECTED';
      const now = new Date();
      const { count } = await tx.qrPermissionRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status, decidedById: auth.userId, decidedAt: now, decisionNote: note } });
      if (!count) throw Errors.conflict('QR_PERMISSION_DECIDED');
      const updated = await tx.qrPermissionRequest.findUniqueOrThrow({ where: { id }, select });
      const [v] = await this.view(tx, [updated]);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: approve ? 'field.qr_permission_approve' : 'field.qr_permission_reject', entityType: 'qr_permission_request', entityId: id, after: { kind: r.kind, elevator: v!.elevator?.code, fault: v!.fault?.number ?? null, note }, ip });
      await notifyUsers(tx, auth.tenantId, [r.userId], approve ? QR_PERMISSION_APPROVED_NOTIFICATION : QR_PERMISSION_REJECTED_NOTIFICATION, {
        qrPermissionId: id,
        approved: approve,
        elevator: v!.elevator?.code ?? '',
        ...(v!.fault ? { number: v!.fault.number, faultId: v!.fault.id, url: `/field/faults/${v!.fault.id}` } : { url: '/field/scan' }),
      });
      return v!;
    });
  }
}
