import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { CHAIN_ROOT_TYPES, chainRunSchema, cleanupRunSchema, cleanupSelectionSchema, type ChainRootType, type ChainRunInput, type CleanupRunInput, type CleanupSelection } from '@artlift/shared';
import { limit } from '../common/throttle.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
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
  constructor(private readonly chain: ChainService) {}

  @Post('preview')
  @Throttle({ default: { limit: limit(20), ttl: 60_000 } })
  preview(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(z.object({ selection: cleanupSelectionSchema }))) body: { selection: CleanupSelection }) {
    return this.chain.cleanupPreview(auth, body.selection);
  }

  @Post('run')
  @Throttle({ default: { limit: limit(5), ttl: 60_000 } })
  run(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(cleanupRunSchema)) body: CleanupRunInput, @Req() req: AppRequest) {
    return this.chain.cleanupRun(auth, body.selection, body, requestMeta(req).ip);
  }
}
