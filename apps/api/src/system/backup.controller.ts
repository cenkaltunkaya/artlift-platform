import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { backupPrepareSchema, backupRestoreSchema } from '@artlift/shared';
import { limit } from '../common/throttle.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, CurrentTenant, RequirePermission, requestMeta, type AppRequest, type AuthContext, type TenantContext } from '../common/request.js';
import { BackupService } from './backup.service.js';

/**
 * Aşama 15: "Yedekler" sayfası ve tek tuşla geri dönüş (mimari 15.3). İzin `system.backup` yalnız ana firmada etkilidir
 * (AuthGuard başka firmada çıkarır): teknisyen, ofis, müşteri ve başka firmanın sahibi 403 alır.
 */
@Controller('system/backups')
@RequirePermission('system.backup')
export class BackupController {
  constructor(private readonly backups: BackupService) {}

  @Get()
  overview() {
    return this.backups.overview();
  }

  /** İlerleme (ekran birkaç saniyede bir sorar). */
  @Get('restore/status')
  status() {
    return { restore: this.backups.restoreState() };
  }

  @Post('restore/prepare')
  @HttpCode(200)
  @Throttle({ default: { limit: limit(10), ttl: 60_000 } })
  prepare(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(backupPrepareSchema)) body: z.output<typeof backupPrepareSchema>) {
    return this.backups.prepare(auth, body.backupId);
  }

  @Post('restore')
  @HttpCode(202)
  @Throttle({ default: { limit: limit(5), ttl: 60_000 } })
  restore(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(backupRestoreSchema)) body: z.output<typeof backupRestoreSchema>,
    @Req() req: AppRequest,
  ) {
    return this.backups.restore(auth, tenant.slug, body, requestMeta(req).ip);
  }
}
