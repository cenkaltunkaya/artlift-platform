import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { diagnosticFixPreviewSchema, diagnosticFixSchema, diagnosticScanRequestSchema } from '@artlift/shared';
import { limit } from '../common/throttle.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { DiagnosticsService } from './diagnostics.service.js';

/**
 * Sorunları tara (21.12.2026; mimari 15.10). İzin `system.diagnose` (hazır rollerden yalnız yetkili): ofis, teknisyen
 * ve müşteri tarafı 403 alır. Sunucu bölümü ayrıca `system.backup` ister (yalnız ana firmada etkin). Tarama POST'tur:
 * aynı anda tek tarama kilidi alır ve sunucuyu meşgul eder (dakikada en çok 6).
 */
@Controller('system/diagnostics')
@RequirePermission('system.diagnose')
export class DiagnosticsController {
  constructor(private readonly diagnostics: DiagnosticsService) {}

  @Post('scan')
  @HttpCode(200)
  @Throttle({ default: { limit: limit(6), ttl: 60_000 } })
  scan(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(diagnosticScanRequestSchema)) body: z.output<typeof diagnosticScanRequestSchema>) {
    return this.diagnostics.scan(auth, body.sections);
  }

  @Post('fix/preview')
  @HttpCode(200)
  @Throttle({ default: { limit: limit(20), ttl: 60_000 } })
  preview(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(diagnosticFixPreviewSchema)) body: z.output<typeof diagnosticFixPreviewSchema>) {
    return this.diagnostics.preview(auth, body.check);
  }

  @Post('fix')
  @HttpCode(200)
  @Throttle({ default: { limit: limit(10), ttl: 60_000 } })
  fix(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(diagnosticFixSchema)) body: z.output<typeof diagnosticFixSchema>, @Req() req: AppRequest) {
    return this.diagnostics.fix(auth, body.check, body.ids, requestMeta(req).ip);
  }
}
