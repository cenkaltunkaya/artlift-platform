import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
  cancelPartRequestSchema,
  claimPartRequestSchema,
  partRequestListSchema,
  sendPartRequestSchema,
  withdrawPartRequestSchema,
  deleteRecordSchema,
} from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import {
  CurrentAuth,
  RequirePermission,
  requestMeta,
  type AppRequest,
  type AuthContext,
} from '../common/request.js';
import { PartRequestService } from './part-request.service.js';
import { pipeFile } from '../common/send-file.js';

/**
 * Ek istekler 1 — acil parça talepleri (ofis talep ekranı). Görme/fiyatlama `quote.create`, gönderim ayrıca
 * `quote.send` ister (mimari C.3: yeni izin gerekmiyor). Teknisyen yalnızca kendi talebini geri çeker
 * (`fault.request_parts`); talep açma ve fiyatsız görünüm arıza uçlarındadır.
 */
@Controller('fault-part-requests')
export class PartRequestController {
  constructor(private readonly requests: PartRequestService) {}

  @Get()
  @RequirePermission('quote.create')
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(partRequestListSchema)) q: z.output<typeof partRequestListSchema>,
  ) {
    return this.requests.list(auth, q);
  }

  /** Ana sayfa kırmızı şeridi "Sahadan acil parça talebi". */
  @Get('strip')
  @RequirePermission('quote.create')
  strip(@CurrentAuth() auth: AuthContext) {
    return this.requests.strip(auth);
  }

  /**
   * 24.12.2026 denetim (urun-15): depo görevlisinin "Hazırlanacak parçalar" listesi. Müşterinin onayladığı, henüz
   * takılmamış talepler; fiyat, tutar ve teklif bilgisi yok (ayrı DTO). Stok hareketi yapabilen görür.
   */
  @Get('to-prepare')
  @RequirePermission('stock.move')
  toPrepare(@CurrentAuth() auth: AuthContext) {
    return this.requests.toPrepare(auth);
  }

  @Get(':id')
  @RequirePermission('quote.create')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.requests.get(auth, id);
  }

  /** "Ben bakıyorum" */
  @Post(':id/claim')
  @RequirePermission('quote.create')
  claim(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(claimPartRequestSchema)) body: z.output<typeof claimPartRequestSchema>,
    @Req() req: AppRequest,
  ) {
    return this.requests.claim(auth, id, body.force, requestMeta(req).ip);
  }

  /** Talepten taslak teklif (varsa olanı döner). Düzenleme mevcut PATCH /quotes/:id ile. */
  @Post(':id/quote')
  @RequirePermission('quote.create')
  quote(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.requests.createQuote(auth, id, requestMeta(req).ip);
  }

  /** Tek düğme "Teklifi gönder". */
  @Post(':id/send')
  @RequirePermission('quote.create', 'quote.send')
  send(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(sendPartRequestSchema)) body: z.output<typeof sendPartRequestSchema>,
    @Req() req: AppRequest,
  ) {
    return this.requests.send(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/cancel')
  @RequirePermission('quote.create')
  cancel(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(cancelPartRequestSchema)) body: { reason: string },
    @Req() req: AppRequest,
  ) {
    return this.requests.cancel(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post(':id/delete')
  @RequirePermission('quote.create')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(deleteRecordSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.requests.delete(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post(':id/restore')
  @RequirePermission('quote.create')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.requests.restore(auth, id, requestMeta(req).ip);
  }

  /** Teknisyen: "Yanlış parça seçtim" (fiyatlanmadan önce). */
  @Post(':id/withdraw')
  @RequirePermission('fault.request_parts')
  withdraw(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(withdrawPartRequestSchema)) body: { reason: string },
    @Req() req: AppRequest,
  ) {
    return this.requests.withdraw(auth, id, body.reason, requestMeta(req).ip);
  }

  /** Erişim serviste: ofis veya arızanın teknisyeni/açanı. */
  @Get(':id/photos/:fileId')
  async photo(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Res() res: Response,
  ) {
    const f = await this.requests.photo(auth, id, fileId);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    pipeFile(res, f.stream);
  }
}
