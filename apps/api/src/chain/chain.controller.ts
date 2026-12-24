import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { CHAIN_ROOT_TYPES, chainRunSchema, cleanupBackupSchema, cleanupRunSchema, cleanupSelectionSchema, type ChainRootType, type ChainRunInput, type CleanupBackupInput, type CleanupRunInput, type CleanupSelection } from '@artlift/shared';
import { limit } from '../common/throttle.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, CurrentTenant, RequirePermission, requestMeta, type AppRequest, type AuthContext, type TenantContext } from '../common/request.js';
import { BackupService } from '../system/backup.service.js';
import { ChainService } from './chain.service.js';

const rootType = z.enum(CHAIN_ROOT_TYPES, 'errors.invalid');

/**
 * Bağlı kayıtlar bandı ve "Zincirle iptal et / sil" (docs/02 "Bağlı kayıtlar"). Bandı görmek kök türün okuma izniyle;
 * çalıştırmak için her halkanın kendi silme izni gerekir (eksikse 403 CHAIN_PERMISSION_MISSING, eksik izinler meta'da).
 */
@Controller('chain')
export class ChainController {
  constructor(private readonly chain: ChainService) {}

  @Get(':type/:id')
  view(@CurrentAuth() auth: AuthContext, @Param('type', new ZodPipe(rootType)) type: ChainRootType, @Param('id', ParseUUIDPipe) id: string) {
    return this.chain.view(auth, type, id);
  }

  @Post(':type/:id/run')
  run(
    @CurrentAuth() auth: AuthContext,
    @Param('type', new ZodPipe(rootType)) type: ChainRootType,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(chainRunSchema)) body: ChainRunInput,
    @Req() req: AppRequest,
  ) {
    return this.chain.run(auth, type, id, body, requestMeta(req).ip);
  }
}

/**
 * Test verisi toplu temizliği (docs/01 B.5 "Toplu temizlik", docs/02 15.9a): önce önizleme (yalnız okur), sonra aynı
 * imzayla tek işlemde zincirleme iptal + gizle. Yalnız "Yedekleri yönetme" (system.backup, ana firmada) yetkisi.
 */
@Controller('system/data-cleanup')
@RequirePermission('system.backup')
export class DataCleanupRunController {
  constructor(
    private readonly chain: ChainService,
    private readonly backups: BackupService,
  ) {}

  @Post('preview')
  @Throttle({ default: { limit: limit(20), ttl: 60_000 } })
  preview(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(z.object({ selection: cleanupSelectionSchema }))) body: { selection: CleanupSelection }) {
    return this.chain.cleanupPreview(auth, body.selection);
  }

  /** guvenlik-24: temizlikten hemen önce yeni yedek iste; `requestId` boşsa yedek sistemi yoktur (doğrudan `run`). */
  @Post('backup')
  @HttpCode(202)
  @Throttle({ default: { limit: limit(5), ttl: 60_000 } })
  backup(@CurrentAuth() auth: AuthContext, @CurrentTenant() tenant: TenantContext, @Body(new ZodPipe(cleanupBackupSchema)) body: CleanupBackupInput, @Req() req: AppRequest) {
    return this.backups.requestPreBackup(auth, tenant.slug, body, requestMeta(req).ip);
  }

  /** Yedeğin durumu (ekran birkaç saniyede bir sorar). */
  @Get('backup/:id')
  backupState(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.backups.preBackupState(auth, id);
  }

  @Post('run')
  @Throttle({ default: { limit: limit(5), ttl: 60_000 } })
  run(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(cleanupRunSchema)) body: CleanupRunInput, @Req() req: AppRequest) {
    return this.chain.cleanupRun(auth, body.selection, body, requestMeta(req).ip);
  }
}
