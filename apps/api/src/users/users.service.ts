import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { createUserSchema, listQuerySchema, updateUserSchema } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import { temporaryPassword } from '../common/crypto.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { PermissionService } from '../auth/permission.service.js';
import { hashPassword } from '../auth/password.js';
import type { Prisma } from '../generated/prisma/client.js';
import { handOverWork, offboardingChecklist } from '../staff/offboarding.js';

type CreateInput = z.output<typeof createUserSchema>;
type UpdateInput = z.output<typeof updateUserSchema>;

const userSelect = {
  id: true,
  firstName: true,
  lastName: true,
  phone: true,
  email: true,
  locale: true,
  photoFileId: true,
  status: true,
  totpEnabled: true,
  mustChangePassword: true,
  lastLoginAt: true,
  archivedAt: true,
  version: true,
  createdAt: true,
  roleAssignments: {
    select: { id: true, scopeType: true, scopeId: true, role: { select: { id: true, name: true, side: true, systemKey: true } } },
  },
  permissionOverrides: { select: { permission: true, effect: true } },
} satisfies Prisma.UserSelect;

export type UserView = Prisma.UserGetPayload<{ select: typeof userSelect }>;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly perms: PermissionService,
  ) {}

  list(auth: AuthContext, q: z.output<typeof listQuerySchema>) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.UserWhereInput = {};
      if (q.status === 'ACTIVE') Object.assign(where, { status: 'ACTIVE', archivedAt: null });
      else if (q.status === 'PENDING') where.status = 'PENDING';
      else if (q.status === 'INACTIVE') where.OR = [{ status: 'INACTIVE' }, { archivedAt: { not: null } }];
      if (q.q) {
        const term = q.q;
        const digits = term.replace(/\D/g, '');
        where.AND = [
          {
            OR: [
              { firstName: { contains: term, mode: 'insensitive' } },
              { lastName: { contains: term, mode: 'insensitive' } },
              { email: { contains: term, mode: 'insensitive' } },
              ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : []),
            ],
          },
        ];
      }
      const rows = await tx.user.findMany({
        where,
        select: userSelect,
        orderBy: { id: 'desc' },
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      return toPage(rows, q.limit);
    });
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const user = await tx.user.findUnique({ where: { id }, select: userSelect });
      if (!user) throw Errors.notFound();
      return user;
    });
  }

  async create(auth: AuthContext, input: CreateInput, ip: string) {
    const tempPassword = temporaryPassword();
    const passwordHash = await hashPassword(tempPassword);
    const user = await this.prisma.tx(auth.tenantId, async (tx) => {
      await this.assertPhoneFree(tx, input.phone);
      const assignments = await this.validateAssignments(tx, auth, input.roleAssignments);
      const created = await tx.user.create({
        data: {
          tenantId: auth.tenantId,
          firstName: input.firstName,
          lastName: input.lastName,
          phone: input.phone,
          email: input.email,
          locale: input.locale,
          passwordHash,
          mustChangePassword: true,
          roleAssignments: {
            create: assignments.map((a) => ({ tenantId: auth.tenantId, ...a })),
          },
          permissionOverrides: {
            create: input.permissionOverrides.map((o) => ({ tenantId: auth.tenantId, ...o })),
          },
        },
        select: userSelect,
      });
      assertCanGrant(auth, (await this.perms.effective(tx, created.id)).permissions);
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'user.create',
        entityType: 'user',
        entityId: created.id,
        after: created,
        ip,
      });
      return created;
    });
    // Geçici şifre yalnızca bu cevapta bir kez gösterilir; veritabanında yalnızca özeti vardır.
    return { user, tempPassword };
  }

  update(auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.user.findUnique({ where: { id }, select: userSelect });
      if (!before) throw Errors.notFound();
      if (before.version !== input.version) throw Errors.versionConflict();
      assertNotOwnerTarget(auth, before);
      const permsBefore = (await this.perms.effective(tx, id)).permissions;
      if (input.phone && input.phone !== before.phone) await this.assertPhoneFree(tx, input.phone);
      if (input.roleAssignments) {
        const assignments = await this.validateAssignments(tx, auth, input.roleAssignments);
        await tx.roleAssignment.deleteMany({ where: { userId: id } });
        await tx.roleAssignment.createMany({
          data: assignments.map((a) => ({ tenantId: auth.tenantId, userId: id, ...a })),
        });
      }
      if (input.permissionOverrides) {
        await tx.userPermissionOverride.deleteMany({ where: { userId: id } });
        await tx.userPermissionOverride.createMany({
          data: input.permissionOverrides.map((o) => ({ tenantId: auth.tenantId, userId: id, ...o })),
        });
      }
      const after = await tx.user.update({
        where: { id },
        data: {
          firstName: input.firstName,
          lastName: input.lastName,
          phone: input.phone,
          email: input.email === undefined ? undefined : input.email,
          locale: input.locale,
          version: { increment: 1 },
        },
        select: userSelect,
      });
      await this.ensureOwnerRemains(tx);
      // Kişinin bu değişiklikle yeni kazandığı her izin, değiştirende de olmalı (rol, kişisel ekleme, çıkarmanın kaldırılması).
      const gained = [...(await this.perms.effective(tx, id)).permissions].filter((p) => !permsBefore.has(p));
      assertCanGrant(auth, gained);
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'user.update',
        entityType: 'user',
        entityId: id,
        before,
        after,
        ip,
      });
      return after;
    });
  }

  /** Pasife alma: giriş yapamaz, açık oturumları kapanır, geçmiş kayıtları korunur. */
  /**
   * Aşama 12: işten ayrılış kontrol listesinde açık madde (zimmet, avans borcu, kasa...) varsa gerekçe zorunludur
   * (409 OFFBOARDING_REASON_REQUIRED, meta.items); liste ve gerekçe audit'e yazılır. Engel değil, bilinçli onay.
   */
  archive(auth: AuthContext, id: string, ip: string, reason = '', successorId: string | null = null) {
    if (id === auth.userId) throw Errors.badRequest('CANNOT_ARCHIVE_SELF');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const user = await tx.user.findUnique({ where: { id }, select: userSelect });
      if (!user) throw Errors.notFound();
      assertNotOwnerTarget(auth, user);
      const checklist = await offboardingChecklist(tx, id);
      const open = checklist.filter((c) => c.key !== 'REMAINING_LEAVE'); // kalan izin bilgi amaçlıdır
      if (open.length && reason.trim().length < 3) throw new AppError(HttpStatus.CONFLICT, 'OFFBOARDING_REASON_REQUIRED', { meta: { items: open.map((c) => c.key) } });
      const after = await tx.user.update({
        where: { id },
        data: { status: 'INACTIVE', archivedAt: new Date(), version: { increment: 1 } },
        select: userSelect,
      });
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: 'USER_ARCHIVED' } });
      await this.ensureOwnerRemains(tx);
      // Denetim 24.12.2026: açık arıza / iş emri / asansör sorumluluğu / nöbet devralana geçer ya da boşalır.
      const handover = await handOverWork(tx, this.audit, { tenantId: auth.tenantId, actorId: auth.userId, ip }, id, successorId);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'user.archive', entityType: 'user', entityId: id, before: user, after: { ...after, reason: reason.trim(), checklist, handover }, ip });
      return after;
    });
  }

  restore(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const user = await tx.user.findUnique({ where: { id }, select: userSelect });
      if (!user) throw Errors.notFound();
      assertNotOwnerTarget(auth, user);
      const after = await tx.user.update({
        where: { id },
        data: { status: 'ACTIVE', archivedAt: null, version: { increment: 1 } },
        select: userSelect,
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'user.restore', entityType: 'user', entityId: id, before: user, after, ip });
      return after;
    });
  }

  async resetPassword(auth: AuthContext, id: string, ip: string) {
    const tempPassword = temporaryPassword();
    const passwordHash = await hashPassword(tempPassword);
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const user = await tx.user.findUnique({ where: { id }, select: { id: true, roleAssignments: userSelect.roleAssignments } });
      if (!user) throw Errors.notFound();
      assertNotOwnerTarget(auth, user);
      await tx.user.update({
        where: { id },
        data: { passwordHash, mustChangePassword: true, failedLoginCount: 0, lockedUntil: null, version: { increment: 1 } },
      });
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: 'PASSWORD_CHANGE' } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'user.reset_password', entityType: 'user', entityId: id, ip });
    });
    return { tempPassword };
  }

  sessions(auth: AuthContext, userId: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      if (!(await tx.user.count({ where: { id: userId } }))) throw Errors.notFound();
      return tx.session.findMany({
        where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true, userAgent: true, ip: true, client: true, lastUsedAt: true, createdAt: true },
        orderBy: { lastUsedAt: 'desc' },
      });
    });
  }

  revokeSessions(auth: AuthContext, userId: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, roleAssignments: userSelect.roleAssignments } });
      if (!user) throw Errors.notFound();
      assertNotOwnerTarget(auth, user);
      const { count } = await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: 'ADMIN' } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'user.revoke_sessions', entityType: 'user', entityId: userId, after: { count }, ip });
      return { count };
    });
  }

  private async assertPhoneFree(tx: Tx, phone: string) {
    if (await tx.user.count({ where: { phone } })) throw Errors.conflict('PHONE_TAKEN');
  }

  /**
   * Şirket rolleri firma geneli (TENANT) veya atanan kayıtlar (ASSIGNED) kapsamında verilir.
   * Müşteri rolleri bir cari/binaya bağlanmalıdır; bu kayıtlar Aşama 1'de geldiği için şimdilik reddedilir.
   * "owner" rolünü yalnızca bir yetkili verebilir. Aşama 14: kapsam verilmezse hazır Teknisyen rolü ASSIGNED
   * (kişinin işleriyle sınırlı), diğer roller TENANT olur.
   */
  private async validateAssignments(tx: Tx, auth: AuthContext, list: CreateInput['roleAssignments']) {
    const roles = await tx.role.findMany({ where: { id: { in: list.map((a) => a.roleId) }, archivedAt: null } });
    return list.map((a) => {
      const role = roles.find((r) => r.id === a.roleId);
      if (!role) throw Errors.badRequest('ROLE_NOT_FOUND');
      if (role.systemKey === 'owner' && !auth.isOwner) throw Errors.forbidden();
      const scopeType = a.scopeType ?? (role.systemKey === 'technician' ? 'ASSIGNED' : 'TENANT');
      if (role.side === 'COMPANY' && !['TENANT', 'ASSIGNED'].includes(scopeType))
        throw Errors.badRequest('INVALID_SCOPE');
      if (role.side === 'CUSTOMER') throw Errors.badRequest('SCOPE_NOT_AVAILABLE');
      return { roleId: a.roleId, scopeType, scopeId: a.scopeId };
    });
  }

  private async ensureOwnerRemains(tx: Tx) {
    if ((await this.perms.activeOwnerCount(tx)) < 1) throw Errors.conflict('LAST_OWNER');
  }
}

/**
 * Yetki yükseltme koruması (docs/02 §6 "Yetki yükseltme koruması", güvenlik incelemesi 22.12.2026): yetkili (owner)
 * olmayan kişi kendisinde olmayan bir izni bir role ya da kişiye (kişisel ekleme) veremez. Yetkili sınırsızdır.
 */
export function assertCanGrant(auth: AuthContext, permissions: Iterable<string>) {
  if (auth.isOwner) return;
  for (const p of permissions) {
    if (!auth.permissions.has(p)) throw new AppError(HttpStatus.FORBIDDEN, 'CANNOT_GRANT_PERMISSION', { meta: { permission: p } });
  }
}

/**
 * Yetkili hesabını (telefon, e-posta, rol, kişisel izin, şifre sıfırlama, pasife alma/geri alma, oturum kapatma) yalnız
 * bir yetkili değiştirebilir. Aksi halde kullanıcı yönetme izni olan biri yetkilinin telefonunu kendi numarasına çevirip
 * "Şifremi unuttum" ile hesabı ele geçirebilirdi.
 */
function assertNotOwnerTarget(auth: AuthContext, target: { roleAssignments: { role: { systemKey: string | null } }[] }) {
  if (!auth.isOwner && target.roleAssignments.some((a) => a.role.systemKey === 'owner')) {
    throw new AppError(HttpStatus.FORBIDDEN, 'OWNER_PROTECTED');
  }
}
