import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import {
  cancelQuoteSchema,
  deleteRecordSchema,
  convertQuoteSchema,
  createQuoteSchema,
  extendQuoteSchema,
  fromFaultQuoteSchema,
  portalQuoteRejectSchema,
  quoteDecisionSchema,
  quoteListSchema,
  quoteTrackingSchema,
  markQuoteSentSchema,
  quoteScheduleFaultSchema,
  quoteDeliverSchema,
  quoteOrderedSchema,
  quoteStatsSchema,
  sendQuoteSchema,
  updateQuoteSchema,
} from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import type { UploadedFile as Upload } from '../common/images.js';
import { ENV, type Env } from '../config/env.js';
import { Errors } from '../common/errors.js';
import { limit } from '../common/throttle.js';
import { CurrentAuth, CurrentTenant, Public, RequirePermission, requestMeta, type AppRequest, type AuthContext, type TenantContext } from '../common/request.js';
import { parseData, sendPdf } from '../faults/fault.controller.js';
import { QuoteService } from './quote.service.js';
import { QuotePdfService } from './quote-pdf.service.js';
import { signQuotePdfPath, verifyQuotePdfLink } from './quote-pdf-link.js';
import { pipeFile } from '../common/send-file.js';

const documentUpload = FileInterceptor('document', { limits: { fileSize: 10 * 1024 * 1024 + 1, files: 1 } });

/** Ofis teklif ekranları. Teknisyen ve müşteri tarafı rollerde bu izinler yoktur (403). */
@Controller('quotes')
export class QuoteController {
  constructor(
    private readonly quotes: QuoteService,
    private readonly pdf: QuotePdfService,
  ) {}

  @Get()
  @RequirePermission('quote.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(quoteListSchema)) q: z.output<typeof quoteListSchema>) {
    return this.quotes.list(auth, q);
  }

  @Get('stats')
  @RequirePermission('quote.read')
  stats(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(quoteStatsSchema)) q: z.output<typeof quoteStatsSchema>) {
    return this.quotes.stats(auth, q);
  }

  /** Teklif takip (24.12.2026): bütün türler tek tabloda, durum sekmeleriyle; maliyetsiz satırlar. */
  @Get('tracking')
  @RequirePermission('quote.read')
  tracking(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(quoteTrackingSchema)) q: z.output<typeof quoteTrackingSchema>) {
    return this.quotes.tracking(auth, q);
  }

  /** Kırmızı etiket takibi (26.12.2026): kırmızı etiketli asansörler ve revizyon işinin aşaması; tutarsız. */
  @Get('red-labels')
  @RequirePermission('quote.read')
  redLabels(@CurrentAuth() auth: AuthContext) {
    return this.quotes.redLabels(auth);
  }

  /** İşe dönüşmemiş onaylı teklifler: sayı + en eski 5 (ana sayfa ve Onaylar). */
  @Get('not-started')
  @RequirePermission('quote.read')
  notStarted(@CurrentAuth() auth: AuthContext) {
    return this.quotes.notStarted(auth);
  }

  @Get(':id')
  @RequirePermission('quote.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.quotes.get(auth, id);
  }

  @Post()
  @RequirePermission('quote.create')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createQuoteSchema)) body: z.output<typeof createQuoteSchema>, @Req() req: AppRequest) {
    return this.quotes.create(auth, body, requestMeta(req).ip);
  }

  /** Arızadan "Parça teklifi hazırla": asansör, cari ve arızadaki parçalar dolu taslak. */
  @Post('from-fault/:faultId')
  @RequirePermission('quote.create')
  fromFault(
    @CurrentAuth() auth: AuthContext,
    @Param('faultId', ParseUUIDPipe) faultId: string,
    @Body(new ZodPipe(fromFaultQuoteSchema)) body: z.output<typeof fromFaultQuoteSchema>,
    @Req() req: AppRequest,
  ) {
    return this.quotes.fromFault(auth, faultId, body.type, requestMeta(req).ip);
  }

  @Patch(':id')
  @RequirePermission('quote.create')
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateQuoteSchema)) body: z.output<typeof updateQuoteSchema>, @Req() req: AppRequest) {
    return this.quotes.update(auth, id, body, requestMeta(req).ip);
  }

  @Get(':id/send-preview')
  @RequirePermission('quote.send')
  sendPreview(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.quotes.sendPreview(auth, id);
  }

  @Post(':id/send')
  @RequirePermission('quote.send')
  send(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(sendQuoteSchema)) body: z.output<typeof sendQuoteSchema>, @Req() req: AppRequest) {
    return this.quotes.send(auth, id, body.validityDays, requestMeta(req).ip);
  }

  /** Teklif takip: "Elle gönderildi olarak işaretle" — gönderimle aynı izin ve kurallar, müşteriye mesaj gitmez. */
  @Post(':id/mark-sent')
  @RequirePermission('quote.send')
  markSent(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(markQuoteSentSchema)) body: z.output<typeof markQuoteSentSchema>, @Req() req: AppRequest) {
    return this.quotes.markSent(auth, id, body.validityDays, requestMeta(req).ip);
  }

  @Post(':id/extend')
  @RequirePermission('quote.send')
  extend(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(extendQuoteSchema)) body: z.output<typeof extendQuoteSchema>, @Req() req: AppRequest) {
    return this.quotes.extend(auth, id, body.validityDays, requestMeta(req).ip, body.version);
  }

  @Post(':id/revise')
  @RequirePermission('quote.create')
  revise(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.quotes.revise(auth, id, requestMeta(req).ip);
  }

  /** Ar-Ge tur 7: teklifin kopyası yeni taslak olarak açılır (yeni numara sunucuda). */
  @Post(':id/copy')
  @RequirePermission('quote.read', 'quote.create')
  copy(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.quotes.copy(auth, id, requestMeta(req).ip);
  }

  /** JSON veya çok parçalı ("data" JSON + isteğe bağlı "document": fotoğraf/PDF). */
  @Post(':id/decision')
  @RequirePermission('quote.record_decision')
  @UseInterceptors(documentUpload)
  decision(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown> | undefined,
    @UploadedFile() file: Upload | undefined,
    @Req() req: AppRequest,
  ) {
    const input = typeof body?.data === 'string' ? parseData(quoteDecisionSchema, body.data) : new ZodPipe(quoteDecisionSchema).transform(body ?? {});
    return this.quotes.recordDecision(auth, id, input, file, requestMeta(req).ip);
  }

  @Get(':id/decision-file')
  @RequirePermission('quote.read')
  async decisionFile(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.quotes.decisionFile(auth, id);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    pipeFile(res, f.stream);
  }

  @Post(':id/cancel')
  @RequirePermission('quote.create')
  cancel(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(cancelQuoteSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.quotes.cancel(auth, id, body.reason, requestMeta(req).ip);
  }

  /** "Sil": taslak tamamen silinir, diğerleri iptal edilip gizlenir (docs/01 §3). */
  @Post(':id/delete')
  @RequirePermission('quote.create')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(deleteRecordSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.quotes.delete(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post(':id/restore')
  @RequirePermission('quote.create')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.quotes.restore(auth, id, requestMeta(req).ip);
  }

  /** Onaylı bakım teklifi → sözleşme (bir kez). */
  @Post(':id/convert')
  @RequirePermission('quote.read', 'contract.manage')
  convert(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(convertQuoteSchema)) body: z.output<typeof convertQuoteSchema>, @Req() req: AppRequest) {
    return this.quotes.convert(auth, id, body.startDate, requestMeta(req).ip, body.lineElevators);
  }

  /**
   * Onaylı tamirat/yedek parça teklifi → teklife bağlı arıza kaydı (işi teknisyene verme). Arıza açma izni gerekir;
   * teknisyen seçilirse arıza atama izni de (sunucu arıza modülünde denetler).
   */
  @Post(':id/schedule-fault')
  @RequirePermission('quote.read', 'fault.open')
  scheduleFault(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(quoteScheduleFaultSchema)) body: z.output<typeof quoteScheduleFaultSchema>, @Req() req: AppRequest) {
    return this.quotes.scheduleFault(auth, id, body, requestMeta(req).ip);
  }

  /** Onaylı yedek parça teklifi teslim edildi: stoktan çıkış + cariye borç. Stok çıkışı ve borç yazma izni gerekir. */
  @Post(':id/deliver')
  @RequirePermission('quote.read', 'stock.move', 'account.manage')
  deliver(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(quoteDeliverSchema)) body: z.output<typeof quoteDeliverSchema>, @Req() req: AppRequest) {
    return this.quotes.deliver(auth, id, body, requestMeta(req).ip);
  }

  /** Yedek parça teklifinde "Sipariş verildi" işareti. */
  @Post(':id/ordered')
  @RequirePermission('quote.create')
  ordered(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(quoteOrderedSchema)) body: z.output<typeof quoteOrderedSchema>, @Req() req: AppRequest) {
    return this.quotes.markOrdered(auth, id, body, requestMeta(req).ip);
  }

  @Get(':id/pdf')
  @RequirePermission('quote.read')
  async pdfFile(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    await this.quotes.get(auth, id);
    const { buffer, filename } = await this.pdf.render(auth.tenantId, id);
    sendPdf(res, buffer, filename);
  }
}

/** Bina yöneticisinin teklifleri (portal.quote). Görevli/sakinde izin yok (403); kapsam dışı teklif 404. */
@Controller('portal/quotes')
export class PortalQuoteController {
  constructor(
    private readonly quotes: QuoteService,
    private readonly pdf: QuotePdfService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get()
  @RequirePermission('portal.quote')
  list(@CurrentAuth() auth: AuthContext) {
    return this.quotes.portalList(auth);
  }

  @Get(':id')
  @RequirePermission('portal.quote')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.quotes.portalGet(auth, id);
  }

  @Post(':id/approve')
  @RequirePermission('portal.quote')
  approve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.quotes.portalDecide(auth, id, true, '', requestMeta(req));
  }

  @Post(':id/reject')
  @RequirePermission('portal.quote')
  reject(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(portalQuoteRejectSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.quotes.portalDecide(auth, id, false, body.reason, requestMeta(req));
  }

  @Get(':id/pdf')
  @RequirePermission('portal.quote')
  async pdfFile(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    await this.quotes.portalGet(auth, id);
    const { buffer, filename } = await this.pdf.render(auth.tenantId, id);
    sendPdf(res, buffer, filename);
  }

  /** mobil-18: uygulama PDF'i telefonun görüntüleyicisinde açsın diye 5 dakikalık imzalı adres (yalnız bu teklif). */
  @Post(':id/pdf-link')
  @RequirePermission('portal.quote')
  async pdfLink(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.quotes.portalGet(auth, id);
    return signQuotePdfPath(this.env.ENCRYPTION_KEY, { tenantId: auth.tenantId, userId: auth.userId, quoteId: id });
  }
}

/** İmzalı adresle teklif PDF'i (oturumsuz). İmza yanlış ya da süresi dolmuşsa 404: teklifin varlığı söylenmez. */
@Controller('public/quote-pdf')
export class PublicQuotePdfController {
  constructor(
    private readonly pdf: QuotePdfService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @Throttle({ default: { limit: limit(20), ttl: 60_000 } })
  @Get(':id')
  async open(@CurrentTenant() tenant: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Query('u') u: unknown, @Query('e') e: unknown, @Query('s') s: unknown, @Res() res: Response) {
    if (typeof u !== 'string' || !verifyQuotePdfLink(this.env.ENCRYPTION_KEY, { tenantId: tenant.id, userId: u, quoteId: id }, e, s)) throw Errors.notFound();
    const { buffer, filename } = await this.pdf.render(tenant.id, id);
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'no-referrer');
    sendPdf(res, buffer, filename);
  }
}
