import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  changePasswordSchema,
  isWipeReason,
  loginSchema,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
  TOTP_RECOVERY_CODE_COUNT,
  TOTP_RECOVERY_CODE_LENGTH,
} from '@artlift/shared';
import { ENV, type Env } from '../config/env.js';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import { FieldCipher, randomDigits, safeEqualHex, sha256 } from '../common/crypto.js';
import type { TenantContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { PermissionService } from './permission.service.js';
import { REFRESH_TTL_SEC, TokenService } from './token.service.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from './password.js';
import { newTotpSecret, totpUri, verifyTotp } from './totp.js';
import { randomBytes } from 'node:crypto';
import { enqueue, notifyUsers } from '../messaging/outbox.js';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
/** guvenlik-19: aynı hesap 24 saatte bu kadar kilitlenirse firma sahibine bildirim. */
const LOCK_REPEAT_ALERT = 3;
const RESET_CODE_TTL_MIN = 5;
const RESET_CODE_MAX_ATTEMPTS = 5;
const RESET_MAX_PER_WINDOW = 3;
const RESET_WINDOW_MIN = 15;
/**
 * Güvenlik incelemesi (22.12.2026): bir numaraya 24 saatte en fazla 6 sıfırlama kodu. 15 dakikalık sınır tek başına
 * günde ~288 SMS ve ~1440 kod tahminine izin veriyordu (SMS bombardımanı, maliyet, kaba kuvvet). Şimdi en çok 30 tahmin.
 */
const RESET_MAX_PER_DAY = 6;
/** E-postayla sıfırlama bağlantısı: tek kullanımlık, 30 dakika geçerli. */
const RESET_LINK_TTL_MIN = 30;
/** Aynı anda açık sekmeler eski yenileme token'ını kısa süre kullanabilir; sonrası çalınma sayılır. */
const REFRESH_REUSE_GRACE_MS = 30_000;

export interface Meta {
  ip: string;
  userAgent: string;
  client: 'web' | 'mobile';
}

export interface IssuedTokens {
  access: string;
  refresh: string;
  mustChangePassword: boolean;
}

@Injectable()
export class AuthService {
  private readonly cipher: FieldCipher;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly perms: PermissionService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.cipher = new FieldCipher(env.ENCRYPTION_KEY);
  }

  async login(tenant: TenantContext, input: z.output<typeof loginSchema>, meta: Meta): Promise<IssuedTokens> {
    // Hatalı deneme sayacı, giriş başarısız olsa da kalıcı olmalı; bu yüzden ayrı işlemde yazılır.
    const outcome = await this.prisma.tx(tenant.id, async (tx) => {
      const user = await tx.user.findUnique({ where: { tenantId_phone: { tenantId: tenant.id, phone: input.phone } } });
      if (!user) {
        await burnPasswordCheck(input.password);
        return { error: 'INVALID_CREDENTIALS' as const };
      }
      if (user.lockedUntil && user.lockedUntil > new Date()) {
        return { error: 'ACCOUNT_LOCKED' as const, meta: { until: user.lockedUntil.toISOString() } };
      }
      const passwordOk = await verifyPassword(user.passwordHash, input.password);
      if (!passwordOk) return this.registerFailure(tx, tenant.id, user, 'INVALID_CREDENTIALS', meta.ip);
      if (user.status === 'PENDING' && !user.archivedAt) return { error: 'ACCOUNT_PENDING' as const };
      if (user.status !== 'ACTIVE' || user.archivedAt) return { error: 'ACCOUNT_INACTIVE' as const };
      if (user.totpEnabled) {
        if (!input.totp) return { error: 'TOTP_REQUIRED' as const };
        if (input.totp.length === TOTP_RECOVERY_CODE_LENGTH) {
          // guvenlik-18: tek kullanımlık yedek kod (telefon kaybolduğunda). Kullanılan kod listeden düşer.
          const hash = recoveryHash(user.id, input.totp);
          if (!user.totpRecoveryHashes.some((h) => safeEqualHex(h, hash))) return this.registerFailure(tx, tenant.id, user, 'INVALID_TOTP', meta.ip);
          const left = user.totpRecoveryHashes.filter((h) => h !== hash);
          await tx.user.update({ where: { id: user.id }, data: { totpRecoveryHashes: left } });
          await this.audit.log(tx, { tenantId: tenant.id, userId: user.id, action: 'auth.2fa_recovery_used', entityType: 'user', entityId: user.id, after: { left: left.length }, ip: meta.ip });
        } else if (!user.totpSecretEnc || !verifyTotp(this.cipher.decrypt(user.totpSecretEnc), input.totp))
          return this.registerFailure(tx, tenant.id, user, 'INVALID_TOTP', meta.ip);
      }
      const access = await this.perms.effective(tx, user.id);
      if (meta.client === 'web' ? !access.webAccess : !access.mobileAccess) {
        return { error: 'NO_CLIENT_ACCESS' as const };
      }
      await tx.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
      });
      const issued = await this.createSession(tx, tenant.id, user.id, meta);
      await this.audit.log(tx, {
        tenantId: tenant.id,
        userId: user.id,
        action: 'auth.login',
        entityType: 'user',
        entityId: user.id,
        ip: meta.ip,
      });
      return { ok: { ...issued, mustChangePassword: user.mustChangePassword } };
    });

    if ('ok' in outcome && outcome.ok) return outcome.ok;
    const status = outcome.error === 'TOTP_REQUIRED' ? HttpStatus.UNAUTHORIZED : outcome.error === 'NO_CLIENT_ACCESS' || outcome.error === 'ACCOUNT_INACTIVE' || outcome.error === 'ACCOUNT_PENDING' ? HttpStatus.FORBIDDEN : HttpStatus.UNAUTHORIZED;
    throw new AppError(outcome.error === 'ACCOUNT_LOCKED' ? HttpStatus.LOCKED : status, outcome.error, {
      meta: 'meta' in outcome ? outcome.meta : undefined,
    });
  }

  private async registerFailure(
    tx: Tx,
    tenantId: string,
    user: { id: string; failedLoginCount: number; firstName: string; lastName: string },
    error: 'INVALID_CREDENTIALS' | 'INVALID_TOTP',
    ip: string,
  ) {
    const userId = user.id;
    const count = user.failedLoginCount + 1;
    const lock = count >= MAX_FAILED_LOGINS;
    const lockedUntil = lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null;
    await tx.user.update({
      where: { id: userId },
      data: { failedLoginCount: lock ? 0 : count, lockedUntil },
    });
    if (lock) {
      // Denetim guvenlik-19: kilitlenme iz bırakır (kim, hangi adresten), kişi kendisi haberdar olur; aynı hesap
      // 24 saatte LOCK_REPEAT_ALERT kez kilitlenirse (birinin bilerek uğraştığı işaret) firma sahibine bildirim gider.
      await this.audit.log(tx, { tenantId, userId, action: 'auth.account_locked', entityType: 'user', entityId: userId, after: { attempts: MAX_FAILED_LOGINS, minutes: LOCK_MINUTES, reason: error }, ip });
      await notifyUsers(tx, tenantId, [userId], 'security.account_locked', { minutes: LOCK_MINUTES });
      const recent = await tx.auditLog.count({ where: { action: 'auth.account_locked', entityId: userId, createdAt: { gte: new Date(Date.now() - 24 * 3600_000) } } });
      if (recent === LOCK_REPEAT_ALERT) {
        const owners = await tx.user.findMany({
          where: { status: 'ACTIVE', archivedAt: null, id: { not: userId }, roleAssignments: { some: { role: { systemKey: 'owner' } } } },
          select: { id: true },
        });
        await notifyUsers(tx, tenantId, owners.map((o) => o.id), 'security.account_locked_repeat', { name: `${user.firstName} ${user.lastName}`, count: recent, link: `/users/${userId}` });
      }
    }
    if (lock) return { error: 'ACCOUNT_LOCKED' as const, meta: { until: lockedUntil!.toISOString() } };
    // Kalan deneme sayısı bilerek dönülmez: kayıtlı olmayan numarayla aynı cevap verilmeli.
    return { error };
  }

  private async createSession(tx: Tx, tenantId: string, userId: string, meta: Meta) {
    const session = await tx.session.create({
      data: {
        tenantId,
        userId,
        refreshHash: 'pending',
        userAgent: meta.userAgent,
        ip: meta.ip,
        client: meta.client,
        expiresAt: new Date(Date.now() + REFRESH_TTL_SEC * 1000),
      },
    });
    const refresh = this.tokens.newRefresh(session.id);
    await tx.session.update({ where: { id: session.id }, data: { refreshHash: refresh.hash } });
    const access = await this.tokens.signAccess({ sub: userId, tid: tenantId, sid: session.id });
    return { access, refresh: refresh.raw };
  }

  async refresh(tenant: TenantContext, raw: string | undefined, meta: Meta): Promise<IssuedTokens> {
    const parsed = raw ? this.tokens.parseRefresh(raw) : null;
    if (!parsed) throw Errors.unauthorized();
    const result = await this.prisma.tx(tenant.id, async (tx) => {
      const s = await tx.session.findUnique({ where: { id: parsed.sessionId } });
      if (!s) return null;
      // Aşama 14: yönetici kapattı / kişi arşivlendi / hesap silindi → telefon yerel veriyi siler (401 SESSION_WIPE).
      if (s.revokedAt) return isWipeReason(s.revokeReason) ? ('wipe' as const) : null;
      if (s.expiresAt < new Date()) return null;
      const current = safeEqualHex(parsed.hash, s.refreshHash);
      const previous =
        !current &&
        s.prevRefreshHash !== null &&
        safeEqualHex(parsed.hash, s.prevRefreshHash) &&
        Date.now() - s.lastUsedAt.getTime() < REFRESH_REUSE_GRACE_MS;
      if (!current && !previous) {
        // Eski token tekrar kullanıldı: token çalınmış olabilir, oturumu kapat.
        await tx.session.update({ where: { id: s.id }, data: { revokedAt: new Date(), revokeReason: 'REUSE_DETECTED' } });
        await this.audit.log(tx, {
          tenantId: tenant.id,
          userId: s.userId,
          action: 'auth.refresh_reuse_detected',
          entityType: 'session',
          entityId: s.id,
          ip: meta.ip,
        });
        return 'revoked' as const;
      }
      const user = await tx.user.findUnique({ where: { id: s.userId } });
      if (!user) return null;
      if (user.status !== 'ACTIVE' || user.archivedAt) return 'wipe' as const;
      // Aşama 14: rolün "mobil erişim" işareti sonradan kapatıldıysa mobil oturum düşer.
      if (meta.client === 'mobile' && !(await this.perms.effective(tx, s.userId)).mobileAccess) {
        await tx.session.update({ where: { id: s.id }, data: { revokedAt: new Date(), revokeReason: 'MOBILE_ACCESS_OFF' } });
        return 'no_access' as const;
      }
      const next = this.tokens.newRefresh(s.id);
      await tx.session.update({
        where: { id: s.id },
        data: {
          prevRefreshHash: s.refreshHash,
          refreshHash: next.hash,
          lastUsedAt: new Date(),
          ip: meta.ip,
          // mobil-15 (ayar açıkken): telefon oturumu kullanıldıkça uzar; kapalıyken bitiş girişteki gibi kalır.
          ...(this.env.MOBILE_SESSION_SLIDING && meta.client === 'mobile' && s.client === 'mobile' ? { expiresAt: new Date(Date.now() + REFRESH_TTL_SEC * 1000) } : {}),
        },
      });
      const access = await this.tokens.signAccess({ sub: s.userId, tid: tenant.id, sid: s.id });
      return { access, refresh: next.raw, mustChangePassword: user.mustChangePassword };
    });
    if (result === 'wipe') throw new AppError(HttpStatus.UNAUTHORIZED, 'SESSION_WIPE');
    if (result === 'no_access') throw new AppError(HttpStatus.FORBIDDEN, 'NO_CLIENT_ACCESS');
    if (!result || result === 'revoked') throw Errors.unauthorized();
    return result;
  }

  async logout(tenant: TenantContext, raw: string | undefined) {
    const parsed = raw ? this.tokens.parseRefresh(raw) : null;
    if (!parsed) return;
    await this.prisma.tx(tenant.id, async (tx) => {
      // Güvenlik incelemesi (22.12.2026): yalnız oturum kimliğini bilen biri başkasının oturumunu kapatamasın;
      // token'ın gizli kısmı da (güncel ya da bir önceki) eşleşmeli.
      const s = await tx.session.findUnique({ where: { id: parsed.sessionId }, select: { refreshHash: true, prevRefreshHash: true, revokedAt: true } });
      if (!s || s.revokedAt) return;
      if (!safeEqualHex(parsed.hash, s.refreshHash) && !(s.prevRefreshHash && safeEqualHex(parsed.hash, s.prevRefreshHash))) return;
      await tx.session.updateMany({ where: { id: parsed.sessionId, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: 'LOGOUT' } });
    });
  }

  async logoutSession(tenantId: string, sessionId: string) {
    await this.prisma.tx(tenantId, (tx) =>
      tx.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: 'LOGOUT' } }),
    );
  }

  /** Son 24 saatte bu numaraya günlük sınır kadar kod/bağlantı gitti mi? */
  private async resetCodesToday(tx: Tx, phone: string, purpose: 'PASSWORD_RESET' | 'PASSWORD_RESET_EMAIL') {
    const n = await tx.verificationCode.count({ where: { phone, purpose, createdAt: { gt: new Date(Date.now() - 24 * 3_600_000) } } });
    return n >= RESET_MAX_PER_DAY;
  }

  /** Hesap var mı yok mu belli etmemek için her durumda aynı cevap döner. */
  async requestPasswordReset(tenant: TenantContext, input: z.output<typeof passwordResetRequestSchema>) {
    await this.prisma.tx(tenant.id, async (tx) => {
      const user = await tx.user.findUnique({ where: { tenantId_phone: { tenantId: tenant.id, phone: input.phone } } });
      if (!user || user.status !== 'ACTIVE' || user.archivedAt) return null;
      const recent = await tx.verificationCode.count({
        where: {
          phone: input.phone,
          purpose: 'PASSWORD_RESET',
          createdAt: { gt: new Date(Date.now() - RESET_WINDOW_MIN * 60_000) },
        },
      });
      if (recent >= RESET_MAX_PER_WINDOW) return null;
      if (await this.resetCodesToday(tx, input.phone, 'PASSWORD_RESET')) return null;
      const code = randomDigits(6);
      const expiresAt = new Date(Date.now() + RESET_CODE_TTL_MIN * 60_000);
      await tx.verificationCode.create({
        data: {
          tenantId: tenant.id,
          phone: input.phone,
          purpose: 'PASSWORD_RESET',
          codeHash: sha256(`${input.phone}:${code}`),
          expiresAt,
        },
      });
      // Acil SMS, aynı işlemde giden kutusuna; 5 dakikadan sonra (kod geçersizken) gönderilmez.
      await enqueue(tx, tenant.id, { kind: 'PASSWORD_RESET', channels: ['SMS'], target: { type: 'USER', userId: user.id }, params: { code }, urgent: true, expiresAt, ref: { type: 'user', id: user.id } });
      return true;
    });
  }

  /**
   * Aşama 11: e-postası kayıtlı kişi şifresini e-postadaki bağlantıyla da sıfırlayabilir. Bağlantı tek kullanımlık ve
   * 30 dakika geçerlidir. Hesap/e-posta var mı yok mu belli olmasın diye cevap her durumda aynıdır.
   */
  async requestPasswordResetEmail(tenant: TenantContext, input: { phone: string }) {
    await this.prisma.tx(tenant.id, async (tx) => {
      const user = await tx.user.findUnique({ where: { tenantId_phone: { tenantId: tenant.id, phone: input.phone } } });
      if (!user || user.status !== 'ACTIVE' || user.archivedAt || !user.email) return;
      const recent = await tx.verificationCode.count({
        where: { phone: input.phone, purpose: 'PASSWORD_RESET_EMAIL', createdAt: { gt: new Date(Date.now() - RESET_WINDOW_MIN * 60_000) } },
      });
      if (recent >= RESET_MAX_PER_WINDOW) return;
      if (await this.resetCodesToday(tx, input.phone, 'PASSWORD_RESET_EMAIL')) return;
      const token = randomBytes(32).toString('base64url');
      const expiresAt = new Date(Date.now() + RESET_LINK_TTL_MIN * 60_000);
      await tx.verificationCode.create({ data: { tenantId: tenant.id, phone: input.phone, purpose: 'PASSWORD_RESET_EMAIL', codeHash: sha256(`email-reset:${token}`), expiresAt } });
      const t = await tx.tenant.findUniqueOrThrow({ where: { id: tenant.id }, select: { domains: true } });
      const origin = t.domains[0] ? `https://${t.domains[0]}` : this.env.WEB_ORIGINS.split(',')[0]!.trim();
      await enqueue(tx, tenant.id, {
        kind: 'PASSWORD_RESET_EMAIL',
        channels: ['EMAIL'],
        target: { type: 'USER', userId: user.id },
        params: { link: `${origin}/reset-password?token=${token}`, minutes: String(RESET_LINK_TTL_MIN) },
        urgent: true,
        expiresAt,
        ref: { type: 'user', id: user.id },
      });
    });
  }

  async confirmPasswordResetEmail(tenant: TenantContext, input: { token: string; newPassword: string }, ip: string) {
    const ok = await this.prisma.tx(tenant.id, async (tx) => {
      const vc = await tx.verificationCode.findFirst({ where: { purpose: 'PASSWORD_RESET_EMAIL', codeHash: sha256(`email-reset:${input.token}`), usedAt: null, expiresAt: { gt: new Date() } } });
      if (!vc) return false;
      const { count } = await tx.verificationCode.updateMany({ where: { id: vc.id, usedAt: null }, data: { usedAt: new Date() } });
      if (!count) return false;
      const user = await tx.user.findUnique({ where: { tenantId_phone: { tenantId: tenant.id, phone: vc.phone } } });
      if (!user || user.status !== 'ACTIVE' || user.archivedAt) return false;
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash: await hashPassword(input.newPassword), mustChangePassword: false, failedLoginCount: 0, lockedUntil: null, version: { increment: 1 } },
      });
      await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: 'PASSWORD_CHANGE' } });
      await this.audit.log(tx, { tenantId: tenant.id, userId: user.id, action: 'auth.password_reset_email', entityType: 'user', entityId: user.id, ip });
      return true;
    });
    if (!ok) throw Errors.badRequest('INVALID_LINK');
  }

  async confirmPasswordReset(tenant: TenantContext, input: z.output<typeof passwordResetConfirmSchema>, ip: string) {
    const ok = await this.prisma.tx(tenant.id, async (tx) => {
      const vc = await tx.verificationCode.findFirst({
        where: { phone: input.phone, purpose: 'PASSWORD_RESET', usedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
      });
      if (!vc || vc.attempts >= RESET_CODE_MAX_ATTEMPTS) return false;
      if (!safeEqualHex(sha256(`${input.phone}:${input.code}`), vc.codeHash)) {
        await tx.verificationCode.update({ where: { id: vc.id }, data: { attempts: { increment: 1 } } });
        return false;
      }
      const user = await tx.user.findUnique({ where: { tenantId_phone: { tenantId: tenant.id, phone: input.phone } } });
      if (!user || user.status !== 'ACTIVE' || user.archivedAt) return false;
      await tx.verificationCode.update({ where: { id: vc.id }, data: { usedAt: new Date() } });
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash: await hashPassword(input.newPassword),
          mustChangePassword: false,
          failedLoginCount: 0,
          lockedUntil: null,
          version: { increment: 1 },
        },
      });
      await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: 'PASSWORD_CHANGE' } });
      await this.audit.log(tx, {
        tenantId: tenant.id,
        userId: user.id,
        action: 'auth.password_reset',
        entityType: 'user',
        entityId: user.id,
        ip,
      });
      return true;
    });
    if (!ok) throw Errors.badRequest('INVALID_CODE');
  }

  /** Şifre değişince bu oturum dışındaki tüm oturumlar kapanır. */
  async changePassword(tenantId: string, userId: string, sessionId: string, input: z.output<typeof changePasswordSchema>, ip: string) {
    await this.prisma.tx(tenantId, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (!(await verifyPassword(user.passwordHash, input.currentPassword)))
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', {
          fields: { currentPassword: 'errors.wrong_password' },
        });
      if (await verifyPassword(user.passwordHash, input.newPassword))
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', {
          fields: { newPassword: 'errors.password_same' },
        });
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash: await hashPassword(input.newPassword), mustChangePassword: false, version: { increment: 1 } },
      });
      await tx.session.updateMany({
        where: { userId, revokedAt: null, id: { not: sessionId } },
        data: { revokedAt: new Date(), revokeReason: 'PASSWORD_CHANGE' },
      });
      await this.audit.log(tx, { tenantId, userId, action: 'auth.password_change', entityType: 'user', entityId: userId, ip });
    });
  }

  async totpSetup(tenantId: string, userId: string, issuer: string) {
    return this.prisma.tx(tenantId, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (user.totpEnabled) throw Errors.conflict('TOTP_ALREADY_ENABLED');
      const secret = newTotpSecret();
      await tx.user.update({ where: { id: userId }, data: { totpSecretEnc: this.cipher.encrypt(secret) } });
      return { secret, uri: totpUri(secret, user.phone, issuer) };
    });
  }

  async totpEnable(tenantId: string, userId: string, code: string, ip: string) {
    await this.prisma.tx(tenantId, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (!user.totpSecretEnc || !verifyTotp(this.cipher.decrypt(user.totpSecretEnc), code))
        throw Errors.badRequest('INVALID_CODE');
      await tx.user.update({ where: { id: userId }, data: { totpEnabled: true } });
      await this.audit.log(tx, { tenantId, userId, action: 'auth.2fa_enabled', entityType: 'user', entityId: userId, ip });
    });
  }

  /**
   * Güvenlik incelemesi madde 15: kapatmak için mevcut şifre + doğrulama uygulamasındaki geçerli kod. Başarısız deneme
   * de işlem geçmişine yazılır (ayrı işlemde; asıl işlem geri alınsa da kayıt kalır). Başarılı kapatmada kişiye zil
   * bildirimi ve SMS gider: "siz yapmadıysanız şifrenizi değiştirin".
   */
  async totpDisable(tenantId: string, userId: string, input: { password: string; code: string }, ip: string) {
    const failure = await this.prisma.tx(tenantId, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (!user.totpEnabled || !user.totpSecretEnc) throw Errors.conflict('TOTP_NOT_ENABLED');
      if (!(await verifyPassword(user.passwordHash, input.password))) return 'password' as const;
      if (!verifyTotp(this.cipher.decrypt(user.totpSecretEnc), input.code)) return 'code' as const;
      await tx.user.update({ where: { id: userId }, data: { totpEnabled: false, totpSecretEnc: null, totpRecoveryHashes: [] } });
      await this.audit.log(tx, { tenantId, userId, action: 'auth.2fa_disabled', entityType: 'user', entityId: userId, ip });
      await notifyUsers(tx, tenantId, [userId], 'security.two_factor_disabled', {});
      await enqueue(tx, tenantId, {
        kind: 'SECURITY_2FA_DISABLED',
        channels: ['SMS'],
        target: { type: 'USER', userId },
        urgent: true,
        ref: { type: 'user', id: userId },
      });
      return null;
    });
    if (failure) {
      await this.prisma.tx(tenantId, (tx) =>
        this.audit.log(tx, { tenantId, userId, action: 'auth.2fa_disable_failed', entityType: 'user', entityId: userId, ip, after: { reason: failure } }),
      );
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', {
        fields: failure === 'password' ? { password: 'errors.wrong_password' } : { code: 'errors.invalid_totp' },
      });
    }
  }

  /**
   * guvenlik-18 (24.12.2026 denetimi): yedek kodlar. Kişi şifresiyle 10 adet tek kullanımlık kod üretir; kodlar yalnız
   * bir kez gösterilir, veritabanında özetleri durur. Yeniden üretmek eskileri geçersiz kılar.
   */
  async totpRecoveryGenerate(tenantId: string, userId: string, password: string, ip: string) {
    return this.prisma.tx(tenantId, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (!user.totpEnabled) throw Errors.conflict('TOTP_NOT_ENABLED');
      if (!(await verifyPassword(user.passwordHash, password)))
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { password: 'errors.wrong_password' } });
      const codes = Array.from({ length: TOTP_RECOVERY_CODE_COUNT }, () => randomDigits(TOTP_RECOVERY_CODE_LENGTH));
      await tx.user.update({ where: { id: userId }, data: { totpRecoveryHashes: codes.map((c) => recoveryHash(userId, c)) } });
      await this.audit.log(tx, { tenantId, userId, action: 'auth.2fa_recovery_generated', entityType: 'user', entityId: userId, after: { count: codes.length }, ip });
      return { codes };
    });
  }

  /**
   * guvenlik-18: yetkili, telefonunu kaybeden kişinin iki adımlı doğrulamasını sıfırlar (kendi şifresi + açıksa kendi
   * koduyla). Kişinin açık oturumları kapanır; kişiye zil bildirimi ve SMS gider; işlem geçmişine yazılır. Kişi bir
   * sonraki girişte yalnız şifresiyle girer ve iki adımlı doğrulamayı yeniden kurar.
   */
  async totpAdminReset(auth: { tenantId: string; userId: string; isOwner: boolean }, targetId: string, input: { password: string; totp?: string }, ip: string) {
    if (!auth.isOwner) throw Errors.forbidden();
    if (targetId === auth.userId) throw Errors.conflict('TOTP_RESET_SELF');
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const me = await tx.user.findUniqueOrThrow({ where: { id: auth.userId } });
      if (!(await verifyPassword(me.passwordHash, input.password)))
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { password: 'errors.wrong_password' } });
      if (me.totpEnabled) {
        if (!input.totp) throw new AppError(HttpStatus.UNAUTHORIZED, 'TOTP_REQUIRED');
        if (!me.totpSecretEnc || !verifyTotp(this.cipher.decrypt(me.totpSecretEnc), input.totp))
          throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { totp: 'errors.invalid_code' } });
      }
      const target = await tx.user.findUnique({ where: { id: targetId } });
      if (!target) throw Errors.notFound();
      if (!target.totpEnabled) throw Errors.conflict('TOTP_NOT_ENABLED');
      await tx.user.update({ where: { id: targetId }, data: { totpEnabled: false, totpSecretEnc: null, totpRecoveryHashes: [], version: { increment: 1 } } });
      await tx.session.updateMany({ where: { userId: targetId, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: 'ADMIN' } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'user.2fa_reset', entityType: 'user', entityId: targetId, ip });
      await notifyUsers(tx, auth.tenantId, [targetId], 'security.two_factor_disabled', {});
      await enqueue(tx, auth.tenantId, { kind: 'SECURITY_2FA_DISABLED', channels: ['SMS'], target: { type: 'USER', userId: targetId }, urgent: true, ref: { type: 'user', id: targetId } });
    });
  }
}

/** Yedek kod özeti (kişiye bağlı; aynı kod başka kişide aynı özeti vermez). */
const recoveryHash = (userId: string, code: string) => sha256(`2fa-recovery:${userId}:${code}`);
