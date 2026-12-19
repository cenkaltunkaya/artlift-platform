import { Controller, Get } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { limit } from '../common/throttle.js';
import { CurrentAuth, RequirePermission, type AuthContext } from '../common/request.js';
import { DataCleanupService } from './data-cleanup.service.js';

/**
 * Aşama 15 (mimari 15.9): test verisi tarama listesi. Yalnız okur. İzin `system.backup` yalnız ana firmada etkilidir
 * (AuthGuard başka firmada çıkarır): teknisyen, ofis, müşteri ve başka firmanın sahibi 403 alır.
 */
@Controller('system/data-cleanup')
@RequirePermission('system.backup')
export class DataCleanupController {
  constructor(private readonly cleanup: DataCleanupService) {}

  @Get('scan')
  @Throttle({ default: { limit: limit(10), ttl: 60_000 } })
  scan(@CurrentAuth() auth: AuthContext) {
    return this.cleanup.scan(auth);
  }
}
