import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { limit } from '../common/throttle.js';
import { changePasswordSchema, isWorkingTime, quickMenuSchema, readMenuFavorites, toLocale, totpDisableSchema, reauthSchema, totpEnableSchema, updateProfileSchema } from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import { verifyPassword } from '../auth/password.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { AllowPendingPassword, CurrentAuth, requestMeta, type AppRequest, type AuthContext, CustomerAccess } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthService } from '../auth/auth.service.js';
import { SettingsService } from '../settings/settings.service.js';

/** Oturum açmış kullanıcının kendi bilgileri ve güvenlik ayarları. */
@Controller('me')
@CustomerAccess()
export class MeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  @Get()
  @AllowPendingPassword()
  async me(@CurrentAuth() a: AuthContext) {
    const user = await this.prisma.tx(a.tenantId, (tx) =>
      tx.user.findUniqueOrThrow({
        where: { id: a.userId },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          phone: true,
          email: true,
          locale: true,
          photoFileId: true,
          quickMenu: true,
          menuFavorites: true,
          totpEnabled: true,
          totpRecoveryHashes: true,
          mustChangePassword: true,
          version: true,
          roleAssignments: { select: { role: { select: { id: true, name: true, side: true } } } },
        },
      }),
    );
    const s = await this.settings.get(a.tenantId);
    // Ar-Ge tur 7: mesai dışında (Ayarlar > Mesai saatleri) nöbet hattı girilmişse "Firmayı ara" onu arar.
    const outOfHours = !isWorkingTime(new Date(), await this.settings.workHours(a.tenantId));
    const callPhone = (outOfHours && s.nightPhone) || s.phone || s.nightPhone || null;
    // guvenlik-18: yedek kodların özetleri yanıtta dönmez; yalnız kaç tane kaldığı.
    const { roleAssignments, totpRecoveryHashes, ...rest } = user;
    // 20.12: kurucu başka kişinin gözüyle bakıyorsa bant için gerçek kişinin adı.
    const real = a.viewAs
      ? await this.prisma.tx(a.tenantId, (tx) => tx.user.findUnique({ where: { id: a.viewAs!.realUserId }, select: { id: true, firstName: true, lastName: true } }))
      : null;
    return {
      // Gözüyle bakarken kişinin "şifreni değiştir" zorunluluğu kurucuyu o sayfaya kilitlemesin (salt okunur zaten).
      // Bozuk/eski biçimli kayıt varsayılan düzene düşer.
      user: { ...rest, locale: toLocale(rest.locale), quickMenu: quickMenuSchema.safeParse(rest.quickMenu).data ?? null, menuFavorites: readMenuFavorites(rest.menuFavorites), ...(a.viewAs ? { mustChangePassword: false } : {}) },
      roles: roleAssignments.map((r) => r.role),
      permissions: [...a.permissions].sort(),
      isOwner: a.isOwner,
      twoFactorSetupRequired: a.twoFactorSetupRequired,
      twoFactorRecoveryCodesLeft: rest.totpEnabled ? totpRecoveryHashes.length : 0,
      // Ar-Ge tur 8: arayüz teknisyene (ASSIGNED) cari/asansör liste sayfasını yetki uyarısıyla gösterir (asıl kontrol sunucuda).
      dataScope: a.dataScope ?? 'TENANT',
      canViewAs: Boolean(a.founder),
      viewAs: real ? { realUser: real } : null,
      tenant: {
        name: s.companyName,
        primaryColor: s.primaryColor,
        // Müşteri tarafındaki "Firmayı ara" düğmesi için ofis iletişim bilgisi (herkese açık firma bilgisi).
        phone: s.phone || null,
        /** Şu an aranacak numara: mesai dışında nöbet hattı (varsa), yoksa firma telefonu. */
        callPhone,
        outOfHours,
        email: s.email || null,
        logoUrl: s.logoFileId ? `/api/v1/public/logo?v=${s.logoFileId}` : null,
      },
    };
  }

  @Patch()
  async update(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodPipe(updateProfileSchema)) body: z.output<typeof updateProfileSchema>,
    @Req() req: AppRequest,
  ) {
    return this.prisma.tx(a.tenantId, async (tx) => {
      const before = await tx.user.findUniqueOrThrow({ where: { id: a.userId } });
      // E-posta yeni bir adrese değişiyorsa mevcut şifre şart (silmek için gerekmez). Kurucu "gözüyle bak"ta yazamaz.
      if (body.email && body.email !== before.email) {
        if (!body.currentPassword) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { currentPassword: 'errors.required' } });
        if (!(await verifyPassword(before.passwordHash, body.currentPassword)))
          throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { currentPassword: 'errors.wrong_password' } });
      }
      const after = await tx.user.update({
        where: { id: a.userId },
        data: {
          firstName: body.firstName,
          lastName: body.lastName,
          email: body.email === undefined ? undefined : body.email,
          locale: body.locale,
          version: { increment: 1 },
        },
        select: { id: true, firstName: true, lastName: true, email: true, locale: true, version: true },
      });
      await this.audit.log(tx, { tenantId: a.tenantId, userId: a.userId, action: 'me.update', entityType: 'user', entityId: a.userId, before, after, ip: requestMeta(req).ip });
      return after;
    });
  }

  @Post('password')
  @AllowPendingPassword()
  @HttpCode(204)
  async changePassword(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodPipe(changePasswordSchema)) body: z.output<typeof changePasswordSchema>,
    @Req() req: AppRequest,
  ) {
    await this.auth.changePassword(a.tenantId, a.userId, a.sessionId, body, requestMeta(req).ip);
  }

  @Get('sessions')
  async sessions(@CurrentAuth() a: AuthContext) {
    const rows = await this.prisma.tx(a.tenantId, (tx) =>
      tx.session.findMany({
        where: { userId: a.userId, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true, userAgent: true, ip: true, client: true, lastUsedAt: true, createdAt: true },
        orderBy: { lastUsedAt: 'desc' },
      }),
    );
    return rows.map((s) => ({ ...s, current: s.id === a.sessionId }));
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  async revokeSession(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    const owned = await this.prisma.tx(a.tenantId, (tx) => tx.session.count({ where: { id, userId: a.userId } }));
    if (!owned) throw Errors.notFound();
    await this.auth.logoutSession(a.tenantId, id);
  }

  @Post('2fa/setup')
  @AllowPendingPassword()
  async totpSetup(@CurrentAuth() a: AuthContext) {
    const s = await this.settings.get(a.tenantId);
    return this.auth.totpSetup(a.tenantId, a.userId, s.companyName);
  }

  @Post('2fa/enable')
  @AllowPendingPassword()
  @HttpCode(204)
  async totpEnable(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodPipe(totpEnableSchema)) body: z.output<typeof totpEnableSchema>,
    @Req() req: AppRequest,
  ) {
    await this.auth.totpEnable(a.tenantId, a.userId, body.code, requestMeta(req).ip);
  }

  /** Şifre + geçerli doğrulama kodu; dakikada 5 deneme (kod tahminine karşı). */
  @Post('2fa/disable')
  @Throttle({ default: { limit: limit(5), ttl: 60_000 } })
  @HttpCode(204)
  async totpDisable(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodPipe(totpDisableSchema)) body: z.output<typeof totpDisableSchema>,
    @Req() req: AppRequest,
  ) {
    await this.auth.totpDisable(a.tenantId, a.userId, body, requestMeta(req).ip);
  }

  /** guvenlik-18: tek kullanımlık yedek kodları (yeniden) üretir; şifre ister, kodlar yalnız bu yanıtta görünür. */
  @Post('2fa/recovery-codes')
  @Throttle({ default: { limit: limit(5), ttl: 60_000 } })
  totpRecoveryCodes(@CurrentAuth() a: AuthContext, @Body(new ZodPipe(reauthSchema)) body: z.output<typeof reauthSchema>, @Req() req: AppRequest) {
    return this.auth.totpRecoveryGenerate(a.tenantId, a.userId, body.password, requestMeta(req).ip);
  }
}
