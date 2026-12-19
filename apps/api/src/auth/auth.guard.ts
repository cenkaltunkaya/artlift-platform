import { CanActivate, ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { isCustomerSidePermission, isWipeReason, normalizePhone, PLATFORM_PERMISSIONS } from '@artlift/shared';
import { ENV, type Env } from '../config/env.js';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import {
  ALLOW_PENDING_PASSWORD,
  CUSTOMER_ACCESS,
  IS_PUBLIC,
  PERMISSIONS,
  VIEW_AS_WRITE,
  type AppRequest,
} from '../common/request.js';
import { ACCESS_COOKIE, TokenService } from './token.service.js';
import { PermissionService } from './permission.service.js';

/**
 * Global koruma: oturumu doğrular, firmayı eşleştirir, izinleri yükler ve
 * uç noktanın istediği izinleri kontrol eder. Oturum iptali/pasife alma anında etkilidir.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
    private readonly perms: PermissionService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const tenant = req.tenant;
    if (!tenant) throw Errors.unauthorized();

    const header = String(req.headers.authorization ?? '');
    const token = header.startsWith('Bearer ') ? header.slice(7) : (req.cookies?.[ACCESS_COOKIE] as string | undefined);
    if (!token) throw Errors.unauthorized();
    const payload = await this.tokens.verifyAccess(token);
    if (!payload || payload.tid !== tenant.id) throw Errors.unauthorized();

    const auth = await this.prisma.tx(tenant.id, async (tx) => {
      const session = await tx.session.findUnique({
        where: { id: payload.sid },
        select: { userId: true, revokedAt: true, revokeReason: true, expiresAt: true, viewAsUserId: true },
      });
      if (!session || session.userId !== payload.sub) return null;
      // Aşama 14: yönetici "tüm oturumları kapat", arşiv ve hesap silme telefona "verini sil" sinyalidir.
      if (session.revokedAt) return isWipeReason(session.revokeReason) ? ('wipe' as const) : null;
      if (session.expiresAt < new Date()) return null;
      const user = await tx.user.findUnique({
        where: { id: payload.sub },
        select: { status: true, archivedAt: true, mustChangePassword: true, totpEnabled: true, phone: true },
      });
      if (!user) return null;
      if (user.status !== 'ACTIVE' || user.archivedAt) return 'wipe' as const;
      let access = await this.perms.effective(tx, payload.sub);
      const founder = this.isFounder(tenant.slug, access.isOwner, user.phone);
      // 20.12.2026: kurucu "kullanıcı gözüyle bak" kipinde ise izin, kapsam ve kimlik bakılan kişiden gelir (salt okunur).
      // Kurucu artık kurucu değilse ya da bakılan kişi pasif/arşivdeyse kip yok sayılır.
      if (session.viewAsUserId && founder && session.viewAsUserId !== payload.sub) {
        const target = await tx.user.findUnique({ where: { id: session.viewAsUserId }, select: { status: true, archivedAt: true } });
        if (target && target.status === 'ACTIVE' && !target.archivedAt) {
          access = await this.perms.effective(tx, session.viewAsUserId);
          for (const p of PLATFORM_PERMISSIONS) access.permissions.delete(p);
          return {
            userId: session.viewAsUserId,
            tenantId: tenant.id,
            sessionId: payload.sid,
            permissions: access.permissions,
            isOwner: access.isOwner,
            mustChangePassword: false,
            twoFactorSetupRequired: false,
            dataScope: access.dataScope,
            customer: access.customer,
            viewAs: { realUserId: payload.sub },
          };
        }
      }
      // Aşama 15: platform izinleri (yedeğe dönüş tüm sunucuyu etkiler) yalnız ana firmada geçerlidir.
      if (tenant.slug !== (this.env.BACKUP_TENANT_SLUG ?? this.env.DEFAULT_TENANT_SLUG)) {
        for (const p of PLATFORM_PERMISSIONS) access.permissions.delete(p);
      }
      let twoFactorSetupRequired = false;
      if (!user.totpEnabled) {
        const t = await tx.tenant.findUnique({ where: { id: tenant.id }, select: { settings: true } });
        const requiredRoles = ((t?.settings as { twoFactorRequiredRoleIds?: string[] } | null)?.twoFactorRequiredRoleIds ?? []);
        if (requiredRoles.length) {
          twoFactorSetupRequired =
            (await tx.roleAssignment.count({ where: { userId: payload.sub, roleId: { in: requiredRoles } } })) > 0;
        }
      }
      return {
        userId: payload.sub,
        tenantId: tenant.id,
        sessionId: payload.sid,
        permissions: access.permissions,
        isOwner: access.isOwner,
        mustChangePassword: user.mustChangePassword,
        twoFactorSetupRequired,
        dataScope: access.dataScope,
        customer: access.customer,
        founder,
      };
    });
    if (auth === 'wipe') throw new AppError(HttpStatus.UNAUTHORIZED, 'SESSION_WIPE');
    if (!auth) throw Errors.unauthorized();
    req.auth = auth;

    if (!this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_PASSWORD, targets)) {
      if (auth.mustChangePassword) throw new AppError(HttpStatus.FORBIDDEN, 'PASSWORD_CHANGE_REQUIRED');
      if (auth.twoFactorSetupRequired) throw new AppError(HttpStatus.FORBIDDEN, 'TWO_FACTOR_SETUP_REQUIRED');
    }

    // Kullanıcı gözüyle bakarken yalnız okuma: hiçbir kayıt, bildirim, SMS ya da onay o kişi adına oluşmaz.
    if (auth.viewAs && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !this.reflector.getAllAndOverride<boolean>(VIEW_AS_WRITE, targets)) {
      throw new AppError(HttpStatus.FORBIDDEN, 'VIEW_AS_READ_ONLY');
    }

    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS, targets) ?? [];
    if (!required.every((p) => auth.permissions.has(p))) throw Errors.forbidden();
    // Müşteri tarafı kişi yalnız portal uçlarını ve açıkça işaretlenmiş ortak uçları (profil, bildirim) kullanır.
    // Denetim doğrulamadan önce yapılır: kapalı uç gövde hatası (422) yerine her zaman 403 döner.
    if (auth.customer) {
      const portalRoute = required.length > 0 && required.every(isCustomerSidePermission);
      if (!portalRoute && !this.reflector.getAllAndOverride<boolean>(CUSTOMER_ACCESS, targets)) throw Errors.forbidden();
    }
    return true;
  }

  /** Kurucu: ana firmada yetkili (owner) ve telefonu FOUNDER_PHONE (boşsa SEED_OWNER_PHONE) ile aynı. */
  private isFounder(slug: string, isOwner: boolean, phone: string) {
    if (!isOwner || slug !== (this.env.BACKUP_TENANT_SLUG ?? this.env.DEFAULT_TENANT_SLUG)) return false;
    const founder = normalizePhone(this.env.FOUNDER_PHONE ?? this.env.SEED_OWNER_PHONE ?? '');
    return Boolean(founder) && founder === normalizePhone(phone);
  }
}
