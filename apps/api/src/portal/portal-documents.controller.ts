import { Controller, Get, Param, ParseUUIDPipe, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { istanbulDate, portalDocumentsQuerySchema } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { limit } from '../common/throttle.js';
import { sendDownload, sendPdf } from '../common/send-file.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { PortalDocumentsService } from './portal-documents.service.js';

type Q = z.output<typeof portalDocumentsQuerySchema>;
const yearOf = (q: Q) => q.year ?? Number(istanbulDate().slice(0, 4));

/** Ar-Ge tur 11: portal "Belgelerim". Tür bazında görünürlük serviste (mevcut ekranların kuralları). */
@Controller('portal/documents')
export class PortalDocumentsController {
  constructor(private readonly svc: PortalDocumentsService) {}

  @Get()
  @RequirePermission('portal.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(portalDocumentsQuerySchema)) q: Q) {
    return this.svc.view(auth, yearOf(q));
  }

  /** Yılın tüm belgeleri tek ZIP'te (sunucuda üretilir; indirme geçmişine tek satır). */
  @Get('archive')
  @RequirePermission('portal.read')
  @Throttle({ default: { limit: limit(3), ttl: 60_000 } })
  async archive(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(portalDocumentsQuerySchema)) q: Q, @Req() req: AppRequest, @Res() res: Response) {
    const r = await this.svc.archive(auth, yearOf(q), requestMeta(req).ip);
    sendDownload(res, r.buffer, r.filename, 'application/zip');
  }

  /** Sözleşme PDF'i: ticari belge, yalnız bina yöneticisi (teklif izniyle aynı kitle) ve yalnız kendi carisinin aktif/son sözleşmesi. */
  @Get('contracts/:id/pdf')
  @RequirePermission('portal.quote')
  async contract(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest, @Res() res: Response) {
    const r = await this.svc.contractFile(auth, id, requestMeta(req).ip);
    sendPdf(res, r.buffer, r.filename);
  }
}
