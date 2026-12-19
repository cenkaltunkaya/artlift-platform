import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { mobileDeviceSchema } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import {
  AllowOutdatedApp,
  AllowPendingPassword,
  CurrentAuth,
  CurrentTenant,
  CustomerAccess,
  Public,
  requestMeta,
  type AppRequest,
  type AuthContext,
  type TenantContext,
} from '../common/request.js';
import { MobileDeviceService } from './mobile-device.service.js';

/** Aşama 14: oturumsuz uygulama ayarı (en düşük sürüm, mağaza bağlantıları, web adresi). */
@Controller('public/mobile')
export class PublicMobileController {
  constructor(private readonly devices: MobileDeviceService) {}

  @Public()
  @AllowOutdatedApp()
  @Get('config')
  config(@CurrentTenant() tenant: TenantContext) {
    return this.devices.config(tenant);
  }
}

/**
 * Aşama 14: uygulama cihaz kaydı. Giriş yapmış herkes (personel ve müşteri) yalnız kendi cihazını kaydeder; izin
 * anahtarı gerekmez. Eski sürüm de kullanabilir (bekleyen kayıt sayısını bildirebilsin).
 */
@Controller('mobile/devices')
@AllowOutdatedApp()
@CustomerAccess()
export class MobileDevicesController {
  constructor(private readonly devices: MobileDeviceService) {}

  @Put(':installationId')
  @AllowPendingPassword()
  upsert(
    @CurrentAuth() auth: AuthContext,
    @Param('installationId', ParseUUIDPipe) installationId: string,
    @Body(new ZodPipe(mobileDeviceSchema)) body: z.output<typeof mobileDeviceSchema>,
    @Req() req: AppRequest,
  ) {
    return this.devices.upsert(auth, installationId, body, requestMeta(req).ip);
  }

  @Post(':installationId/unregister')
  @AllowPendingPassword()
  @HttpCode(204)
  async unregister(
    @CurrentAuth() auth: AuthContext,
    @Param('installationId', ParseUUIDPipe) installationId: string,
    @Req() req: AppRequest,
  ) {
    await this.devices.unregister(auth, installationId, requestMeta(req).ip);
  }
}
