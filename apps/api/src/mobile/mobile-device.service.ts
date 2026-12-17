import { Inject, Injectable } from '@nestjs/common';
import { isOutdatedApp, type MobileDeviceInput } from '@artlift/shared';
import { ENV, type Env } from '../config/env.js';
import { PrismaService } from '../db/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, TenantContext } from '../common/request.js';
import { storeUrlFor } from './app-version.guard.js';

/** Cihaz yanıtı: token'lar (push_token, native_token) hiçbir yanıtta dönmez (mimari M.8). */
const deviceSelect = {
  id: true,
  installationId: true,
  platform: true,
  appVersion: true,
  osVersion: true,
  model: true,
  pushStatus: true,
  criticalAlerts: true,
  dndOverride: true,
  pendingCount: true,
  oldestPendingAt: true,
  lastSeenAt: true,
  revokedAt: true,
} as const;

/**
 * Aşama 14 (M.5): uygulama kurulumu kaydı. `PUT` hem kayıt hem "nabız"dır (açılışta, bildirim izni değişince, her
 * bağlantıda). Aynı kurulum başka kişiyle girilirse satır yeni kişiye geçer (eski kişinin bildirimi kesilir). Bildirim
 * yalnız kaydı yapan oturum açıkken gider.
 */
@Injectable()
export class MobileDeviceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Oturumsuz: uygulamanın açılışta baktığı sürüm ve bağlantı bilgisi. */
  async config(tenant: TenantContext) {
    const t = await this.prisma.client.tenant.findUnique({
      where: { id: tenant.id },
      select: { domains: true },
    });
    const webUrl = t?.domains[0] ? `https://${t.domains[0]}` : this.env.WEB_ORIGINS.split(',')[0]!.trim();
    return {
      minVersion: this.env.MOBILE_MIN_VERSION,
      latestVersion: this.env.MOBILE_LATEST_VERSION,
      storeUrls: {
        ios: this.env.MOBILE_IOS_STORE_URL || null,
        android: this.env.MOBILE_ANDROID_STORE_URL || null,
      },
      webUrl,
    };
  }

  upsert(auth: AuthContext, installationId: string, input: MobileDeviceInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const existing = await tx.mobileDevice.findUnique({
        where: { tenantId_installationId: { tenantId: auth.tenantId, installationId } },
      });
      const granted = input.pushStatus === 'GRANTED' && !!input.pushToken;
      const data = {
        userId: auth.userId,
        sessionId: auth.sessionId,
        platform: input.platform,
        appVersion: input.appVersion,
        osVersion: input.osVersion,
        model: input.model,
        pushProvider: 'EXPO',
        // İzin yoksa token tutulmaz; Google servisi olmayan telefonda token alınamaz (UNSUPPORTED).
        pushToken: granted ? input.pushToken! : null,
        nativeToken: input.nativeToken ?? null,
        pushStatus: input.pushStatus === 'GRANTED' && !input.pushToken ? 'NOT_ASKED' : input.pushStatus,
        criticalAlerts: input.criticalAlerts,
        dndOverride: input.dndOverride,
        pendingCount: input.pendingCount,
        oldestPendingAt:
          input.pendingCount > 0 && input.oldestPendingAt ? new Date(input.oldestPendingAt) : null,
        lastSeenAt: new Date(),
        revokedAt: null,
        revokeReason: null,
      };
      const device = existing
        ? await tx.mobileDevice.update({ where: { id: existing.id }, data, select: deviceSelect })
        : await tx.mobileDevice.create({
            data: { tenantId: auth.tenantId, installationId, ...data },
            select: deviceSelect,
          });
      // Aynı token başka kurulum satırında kaldıysa (uygulama yeniden kuruldu) o satır kapanır: bildirim iki kez gitmez.
      if (data.pushToken) {
        await tx.mobileDevice.updateMany({
          where: { pushToken: data.pushToken, id: { not: device.id }, revokedAt: null },
          data: { revokedAt: new Date(), revokeReason: 'REPLACED', pushToken: null },
        });
      }
      const transferred = !!existing && existing.userId !== auth.userId;
      if (!existing || transferred || existing.pushStatus !== device.pushStatus || existing.revokedAt) {
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: !existing
            ? 'mobile.device_register'
            : transferred
              ? 'mobile.device_transfer'
              : 'mobile.device_update',
          entityType: 'mobile_device',
          entityId: device.id,
          before: existing
            ? { userId: transferred ? existing.userId : undefined, pushStatus: existing.pushStatus }
            : undefined,
          after: { platform: device.platform, appVersion: device.appVersion, pushStatus: device.pushStatus },
          ip,
        });
      }
      return {
        ...device,
        updateRequired: isOutdatedApp(device.appVersion, this.env.MOBILE_MIN_VERSION),
        minVersion: this.env.MOBILE_MIN_VERSION,
        latestVersion: this.env.MOBILE_LATEST_VERSION,
        storeUrl: storeUrlFor(this.env, device.platform),
      };
    });
  }

  /** Çıkışta: cihazın bildirim kaydı kapanır (yalnız kendi cihazı; başkasınınki sessizce yok sayılır). */
  unregister(auth: AuthContext, installationId: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const d = await tx.mobileDevice.findUnique({
        where: { tenantId_installationId: { tenantId: auth.tenantId, installationId } },
      });
      if (!d || d.userId !== auth.userId || d.revokedAt) return;
      await tx.mobileDevice.update({
        where: { id: d.id },
        data: { revokedAt: new Date(), revokeReason: 'LOGOUT', pushToken: null },
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'mobile.device_unregister',
        entityType: 'mobile_device',
        entityId: d.id,
        ip,
      });
    });
  }
}
