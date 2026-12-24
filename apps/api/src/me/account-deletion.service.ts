import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  accountDeletionListSchema,
  accountDeletionResolveSchema,
  deletedPhone,
  deleteAccountSchema,
  type AccountDeletionWarning,
} from '@artlift/shared';
import { ENV, type Env } from '../config/env.js';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import { FieldCipher } from '../common/crypto.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { verifyTotp } from '../auth/totp.js';
import { notifyUsers } from '../messaging/outbox.js';
import { usersWithPermission } from '../contracts/common.js';
import { releasePhotoFiles, UserPhotoService } from '../users/user-photo.service.js';

/** Anonimleştirilen kişinin görünen adı ve arızalardaki bildiren adı (iş kaydı silinmez). */
const DELETED_FIRST = 'Silinmiş';
const DELETED_LAST = 'kullanıcı';
const DELETED_REPORTER = 'Silinmiş kullanıcı';

/**
 * Aşama 14 (M.6): hesap silme (Apple ve Google şartı). Müşteri tarafı kişi tek işlemde anonimleştirilir; şirket rolü
 * olan kişi (personel) yalnız silme talebi açar — çalışan kaydı yasal saklama süreleri nedeniyle hemen silinmez.
 */
@Injectable()
export class AccountDeletionService {
  private readonly cipher: FieldCipher;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly photos: UserPhotoService,
    @Inject(ENV) env: Env,
  ) {
    this.cipher = new FieldCipher(env.ENCRYPTION_KEY);
  }

  private async isStaff(tx: Tx, userId: string) {
    return (await tx.roleAssignment.count({ where: { userId, role: { side: 'COMPANY' } } })) > 0;
  }

  /** Kişinin tek onaylı yönetici olduğu binalar (silinirse bina yöneticisiz kalır). */
  private async soleManagerBuildings(tx: Tx, userId: string): Promise<{ id: string; name: string }[]> {
    const mine = await tx.roleAssignment.findMany({
      where: { userId, role: { systemKey: 'building_manager' } },
      select: { scopeType: true, scopeId: true },
    });
    const direct = mine.filter((a) => a.scopeType === 'BUILDING' && a.scopeId).map((a) => a.scopeId!);
    const customers = mine.filter((a) => a.scopeType === 'CUSTOMER' && a.scopeId).map((a) => a.scopeId!);
    const buildings = await tx.building.findMany({
      where: { archivedAt: null, OR: [{ id: { in: direct } }, { customerId: { in: customers } }] },
      select: { id: true, name: true, customerId: true },
    });
    const out: { id: string; name: string }[] = [];
    for (const b of buildings) {
      const others = await tx.user.count({
        where: {
          id: { not: userId },
          status: 'ACTIVE',
          archivedAt: null,
          roleAssignments: {
            some: {
              role: { systemKey: 'building_manager' },
              OR: [
                { scopeType: 'BUILDING', scopeId: b.id },
                { scopeType: 'CUSTOMER', scopeId: b.customerId },
              ],
            },
          },
        },
      });
      if (!others) out.push({ id: b.id, name: b.name });
    }
    return out;
  }

  /**
   * guvenlik-06: anonimleştirilen kişinin izleri. İşlem geçmişi satırları SİLİNMEZ (kim, ne zaman, hangi işlem kalır);
   * yalnız içerikteki (önce/sonra) ad, telefon ve e-posta "***" olur. Kişinin kendi satırlarındaki ve oturum
   * kayıtlarındaki internet adresi/cihaz bilgisi boşaltılır; ofise giden bildirimlerdeki adı "Silinmiş kullanıcı" olur.
   * audit_log tetikleyicisi (guvenlik-23) içerik maskelemesine yalnız `app.audit_redact` açıkken izin verir.
   */
  private async scrubTraces(tx: Tx, userId: string, old: { firstName: string; lastName: string; phone: string; email: string | null }) {
    const json = (v: string) => JSON.stringify(v).slice(1, -1);
    const like = (v: string) => `%${v.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const fullName = `${old.firstName} ${old.lastName}`.trim();
    // Uzun değer önce: tam ad, sonra telefon / e-posta. Tek başına ad ya da soyad yalnız kişinin kendi satırlarında aranır.
    const everywhere = [fullName, old.phone, old.phone.replace(/^\+/, ''), ...(old.email ? [old.email, old.email.toLowerCase()] : [])].filter((v) => v.length >= 5).map(json);
    const own = [old.firstName, old.lastName].filter((v) => v.trim().length >= 2).map(json);
    await tx.$executeRaw`SELECT set_config('app.audit_redact', 'on', true)`;
    for (const v of everywhere) {
      await tx.$executeRaw`
        UPDATE audit_log SET before = replace(before::text, ${v}, '***')::jsonb, after = replace(after::text, ${v}, '***')::jsonb
        WHERE before::text LIKE ${like(v)} OR after::text LIKE ${like(v)}`;
    }
    for (const v of own) {
      const quoted = `"${v}"`;
      await tx.$executeRaw`
        UPDATE audit_log SET before = replace(before::text, ${quoted}, '"***"')::jsonb, after = replace(after::text, ${quoted}, '"***"')::jsonb
        WHERE (user_id = ${userId}::uuid OR entity_id = ${userId}) AND (before::text LIKE ${like(quoted)} OR after::text LIKE ${like(quoted)})`;
    }
    await tx.$executeRaw`UPDATE audit_log SET ip = '' WHERE user_id = ${userId}::uuid AND ip <> ''`;
    await tx.$executeRaw`SELECT set_config('app.audit_redact', 'off', true)`;
    await tx.$executeRaw`UPDATE session SET ip = '', user_agent = '' WHERE user_id = ${userId}::uuid`;
    await tx.$executeRaw`
      UPDATE notification SET data = jsonb_set(data, '{name}', to_jsonb(${DELETED_REPORTER}::text))
      WHERE data ? 'name' AND (data->>'userId' = ${userId} OR data->>'name' = ${fullName})`;
  }

  /** Ön bilgi: silme mi talep mi, ve uyarılar (tek onaylı yönetici). */
  preview(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const staff = await this.isStaff(tx, auth.userId);
      const warnings: AccountDeletionWarning[] = [];
      if (staff) {
        if (await tx.accountDeletionRequest.count({ where: { userId: auth.userId, status: 'OPEN' } }))
          warnings.push('REQUEST_OPEN');
        return { mode: 'REQUEST' as const, warnings, buildingCount: 0 };
      }
      const sole = await this.soleManagerBuildings(tx, auth.userId);
      if (sole.length) warnings.push('LAST_MANAGER');
      return { mode: 'ANONYMIZE' as const, warnings, buildingCount: sole.length };
    });
  }

  async delete(auth: AuthContext, input: z.output<typeof deleteAccountSchema>, ip: string) {
    // Silinen hesabın profil fotoğrafı işlem kesinleşince diskten de silinir (docs/01 "Profil fotoğrafı").
    let photoKeys: string[] = [];
    const result = await this.prisma.tx(auth.tenantId, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth.userId } });
      if (!(await verifyPassword(user.passwordHash, input.password)))
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', {
          fields: { password: 'errors.wrong_password' },
        });
      if (user.totpEnabled) {
        if (!input.totp) throw new AppError(HttpStatus.UNAUTHORIZED, 'TOTP_REQUIRED');
        if (!user.totpSecretEnc || !verifyTotp(this.cipher.decrypt(user.totpSecretEnc), input.totp))
          throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', {
            fields: { totp: 'errors.invalid_code' },
          });
      }

      // Personel: veri değişmez; talep açılır, user.archive sahiplerine bildirim.
      if (await this.isStaff(tx, auth.userId)) {
        const open = await tx.accountDeletionRequest.findFirst({
          where: { userId: auth.userId, status: 'OPEN' },
          select: { id: true },
        });
        if (open) return { mode: 'REQUEST' as const, requestId: open.id, alreadyOpen: true };
        const r = await tx.accountDeletionRequest.create({
          data: { tenantId: auth.tenantId, userId: auth.userId, source: input.source },
        });
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: 'user.deletion_requested',
          entityType: 'account_deletion_request',
          entityId: r.id,
          after: { source: input.source },
          ip,
        });
        const office = (await usersWithPermission(tx, 'user.archive')).filter((id) => id !== auth.userId);
        await notifyUsers(tx, auth.tenantId, office, 'user.deletion_requested', {
          requestId: r.id,
          userId: auth.userId,
          name: `${user.firstName} ${user.lastName}`,
          url: '/account-deletion-requests',
        });
        return { mode: 'REQUEST' as const, requestId: r.id, alreadyOpen: false };
      }

      // Müşteri tarafı kişi: tek işlemde anonimleştirme. İş kayıtları silinmez.
      const sole = await this.soleManagerBuildings(tx, auth.userId);
      const now = new Date();
      const phone = user.phone;
      const email = user.email;
      await tx.user.update({
        where: { id: auth.userId },
        data: {
          firstName: DELETED_FIRST,
          lastName: DELETED_LAST,
          phone: deletedPhone(auth.userId),
          email: null,
          passwordHash: await hashPassword(randomBytes(24).toString('base64url')),
          totpEnabled: false,
          totpSecretEnc: null,
          failedLoginCount: 0,
          lockedUntil: null,
          status: 'INACTIVE',
          archivedAt: now,
          photoFileId: null,
          version: { increment: 1 },
        },
      });
      photoKeys = await releasePhotoFiles(tx, [user.photoFileId], now);
      await tx.session.updateMany({
        where: { userId: auth.userId, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'ACCOUNT_DELETED' },
      });
      await tx.mobileDevice.updateMany({
        where: { userId: auth.userId, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'ACCOUNT_DELETED', pushToken: null, nativeToken: null },
      });
      await tx.mobileDevice.updateMany({
        where: { userId: auth.userId },
        data: { pushToken: null, nativeToken: null },
      });
      await tx.pushSubscription.updateMany({
        where: { userId: auth.userId, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'ACCOUNT_DELETED' },
      });
      // Bildirdiği arızalar "silinmiş kullanıcı" adıyla kalır.
      await tx.fault.updateMany({
        where: { openedById: auth.userId },
        data: { reporterName: DELETED_REPORTER, reporterPhone: null },
      });
      // Mesaj geçmişinde numara/adres maskelenir (Aşama 11 KVKK notu); tekrar önleme anahtarındaki adres de.
      const masked = deletedPhone(auth.userId);
      const addresses = [phone, ...(email ? [email.toLowerCase()] : [])];
      await tx.$executeRaw`
        UPDATE message SET recipient = '***', dedupe_key = CASE WHEN dedupe_key IS NULL THEN NULL ELSE replace(replace(dedupe_key, ${phone}, ${masked}), ${email?.toLowerCase() ?? phone}, ${masked}) END
        WHERE recipient_user_id = ${auth.userId}::uuid OR recipient = ANY(${addresses}::text[])`;
      // guvenlik-06 (24.12.2026 denetimi): eski ad/telefon/e-posta işlem geçmişinde, ofise giden bildirimlerde ve
      // oturum kayıtlarında da kalmaz.
      await this.scrubTraces(tx, auth.userId, { firstName: user.firstName, lastName: user.lastName, phone, email });
      // Önce/sonra kişisel alan içermez.
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'user.self_deleted',
        entityType: 'user',
        entityId: auth.userId,
        after: { mode: 'ANONYMIZE', source: input.source, lastManager: sole.length > 0 },
        ip,
      });
      if (sole.length) {
        const office = await usersWithPermission(tx, 'portal.manage');
        await notifyUsers(tx, auth.tenantId, office, 'portal.manager_left', {
          building: sole[0]!.name,
          buildingId: sole[0]!.id,
          count: sole.length,
          url: `/buildings/${sole[0]!.id}`,
        });
      }
      return { mode: 'ANONYMIZE' as const, lastManager: sole.length > 0 };
    });
    return this.photos.discard({ result, discard: photoKeys });
  }

  // ---------- Ofis: personel silme talepleri ----------

  list(auth: AuthContext, q: z.output<typeof accountDeletionListSchema>) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.accountDeletionRequest.findMany({
        where: q.status === 'ALL' ? {} : { status: q.status },
        orderBy: [{ createdAt: 'desc' }],
        take: 200,
        select: {
          id: true,
          userId: true,
          source: true,
          status: true,
          handledById: true,
          handledAt: true,
          note: true,
          createdAt: true,
        },
      });
      const users = new Map(
        (
          await tx.user.findMany({
            where: {
              id: {
                in: [...new Set(rows.flatMap((r) => [r.userId, ...(r.handledById ? [r.handledById] : [])]))],
              },
            },
            select: { id: true, firstName: true, lastName: true, archivedAt: true },
          })
        ).map((u) => [u.id, u]),
      );
      return rows.map(({ handledById, ...r }) => ({
        ...r,
        user: users.get(r.userId) ?? null,
        handledBy: handledById ? (users.get(handledById) ?? null) : null,
      }));
    });
  }

  resolve(auth: AuthContext, id: string, input: z.output<typeof accountDeletionResolveSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const r = await tx.accountDeletionRequest.findUnique({ where: { id } });
      if (!r) throw Errors.notFound();
      if (r.status !== 'OPEN') throw Errors.conflict('DELETION_REQUEST_CLOSED');
      await tx.accountDeletionRequest.update({
        where: { id },
        data: { status: input.status, handledById: auth.userId, handledAt: new Date(), note: input.note },
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'user.deletion_request_resolve',
        entityType: 'account_deletion_request',
        entityId: id,
        before: { status: r.status },
        after: { status: input.status, note: input.note, userId: r.userId },
        ip,
      });
      return { ok: true, status: input.status };
    });
  }
}
