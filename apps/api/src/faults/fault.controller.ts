import { Body, Controller, Get, HttpStatus, Param, ParseUUIDPipe, Post, Query, Req, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import {
  arriveFaultSchema,
  assignFaultSchema,
  faultInternalNoteSchema,
  type FaultInternalNoteInput,
  faultPrioritySchema,
  postponeFaultSchema,
  rescueFaultSchema,
  leaveSiteFaultSchema,
  type LeaveSiteFaultInput,
  type RescueFaultInput,
  type PostponeFaultInput,
  faultSmsSchema,
  type FaultSmsInput,
  officeResolveFaultSchema,
  type OfficeResolveFaultInput,
  cancelFaultSchema,
  completeFaultSchema,
  createFaultSchema,
  createPartRequestSchema,
  faultListSchema,
  faultStatsSchema,
  faultTopSchema,
  PART_REQUEST_PHOTO_MAX,
  deleteRecordSchema,
} from '@artlift/shared';
import { AppError } from '../common/errors.js';
import { sendPdf, pipeFile } from '../common/send-file.js';
import type { UploadedFile } from '../common/images.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, CurrentTenant, Public, RequirePermission, requestMeta, type AppRequest, type AuthContext, type TenantContext, AllowOutdatedApp } from '../common/request.js';
import { FILE_MAX_BYTES, PHOTO_MAX } from '../field/uploads.js';
import { FaultService } from './fault.service.js';
import { FaultPdfService } from './fault-pdf.service.js';
import { FaultStatsService } from './fault-stats.service.js';
import { PartRequestService } from './part-request.service.js';

const upload = FileFieldsInterceptor(
  [
    { name: 'photos', maxCount: PHOTO_MAX },
    { name: 'signature', maxCount: 1 },
  ],
  { limits: { fileSize: FILE_MAX_BYTES + 1, files: PHOTO_MAX + 1 } },
);

/** Çok parçalı gövdedeki "data" alanını şemaya göre doğrular. */
export function parseData<T extends z.ZodType>(schema: T, data: string | undefined): z.output<T> {
  let raw: unknown;
  try {
    raw = JSON.parse(data ?? '');
  } catch {
    throw new AppError(HttpStatus.BAD_REQUEST, 'BAD_REQUEST');
  }
  return new ZodPipe(schema).transform(raw);
}

export const uploadedList = (files: { photos?: UploadedFile[]; signature?: UploadedFile[] } | undefined) => [
  ...(files?.photos ?? []).map((f) => ({ ...f, fieldname: 'photos' })),
  ...(files?.signature ?? []).map((f) => ({ ...f, fieldname: 'signature' })),
];

const photoUpload = FileFieldsInterceptor([{ name: 'photos', maxCount: PART_REQUEST_PHOTO_MAX }], { limits: { fileSize: FILE_MAX_BYTES + 1, files: PART_REQUEST_PHOTO_MAX } });

@Controller('faults')
export class FaultController {
  constructor(
    private readonly faults: FaultService,
    private readonly pdf: FaultPdfService,
    private readonly stats: FaultStatsService,
    private readonly partRequests: PartRequestService,
  ) {}

  /** Ek istekler 1 — ana sayfa kartı "En çok arıza yapan asansörler" (ilk 5; varsayılan son 3 ay). */
  @Get('stats/top')
  @RequirePermission('fault.read')
  top(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(faultTopSchema)) q: z.output<typeof faultTopSchema>) {
    return this.stats.top(auth, q);
  }

  /** Ek istekler 1 — "Tümünü göster": süzgeç, sıralama, binaya göre toplama, sayfalama. */
  @Get('stats/elevators')
  @RequirePermission('fault.read')
  elevatorStats(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(faultStatsSchema)) q: z.output<typeof faultStatsSchema>) {
    return this.stats.list(auth, q);
  }

  @Get()
  @RequirePermission('fault.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(faultListSchema)) q: z.output<typeof faultListSchema>) {
    return this.faults.list(auth, q);
  }

  @Get('mine')
  @RequirePermission('fault.claim')
  mine(@CurrentAuth() auth: AuthContext) {
    return this.faults.mine(auth);
  }

  @Post()
  @RequirePermission('fault.open')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createFaultSchema)) body: z.output<typeof createFaultSchema>, @Req() req: AppRequest) {
    return this.faults.create(auth, body, requestMeta(req).ip);
  }

  @Post('arrive')
  @RequirePermission('fault.claim')
  arrive(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(arriveFaultSchema)) body: z.output<typeof arriveFaultSchema>, @Req() req: AppRequest) {
    return this.faults.arrive(auth, body, requestMeta(req).ip);
  }

  /** Erişim serviste: ofis, ilgili teknisyen veya açan kişi. */
  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.faults.get(auth, id);
  }

  @Post(':id/claim')
  @RequirePermission('fault.claim')
  claim(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.faults.claim(auth, id, requestMeta(req).ip);
  }

  @Post(':id/assign')
  @RequirePermission('fault.assign')
  assign(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(assignFaultSchema)) body: { userId: string }, @Req() req: AppRequest) {
    return this.faults.assign(auth, id, body.userId, requestMeta(req).ip);
  }

  /** Tasarım 34. tur: öncelik Normal / Acil (atama yetkisiyle). */
  @Post(':id/priority')
  @RequirePermission('fault.assign')
  priority(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(faultPrioritySchema)) body: { urgent: boolean }, @Req() req: AppRequest) {
    return this.faults.setPriority(auth, id, body.urgent, requestMeta(req).ip);
  }

  /** 23.12.2026 (Cenk): arızayı bir güne ertele / ertelemeyi kaldır (atama yetkisiyle; docs/01 "Arıza erteleme"). */
  @Post(':id/postpone')
  @RequirePermission('fault.assign')
  postpone(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(postponeFaultSchema)) body: PostponeFaultInput, @Req() req: AppRequest) {
    return this.faults.postpone(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/unpostpone')
  @RequirePermission('fault.assign')
  unpostpone(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.faults.unpostpone(auth, id, requestMeta(req).ip);
  }

  /** Arızadan müşteriye elle SMS (20.12.2026): hazır metin ya da yazılan metin; ofis (arıza yönetimi) gönderir. */
  @Post(':id/sms')
  @RequirePermission('fault.manage')
  sms(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(faultSmsSchema)) body: FaultSmsInput, @Req() req: AppRequest) {
    return this.faults.sendSms(auth, id, body, requestMeta(req).ip);
  }

  /** Gizlilik turu: ofisin iç notu (müşteri görmez). Ofis (atama yetkisi) yazar. */
  @Post(':id/internal-note')
  @RequirePermission('fault.assign')
  internalNote(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(faultInternalNoteSchema)) body: FaultInternalNoteInput, @Req() req: AppRequest) {
    return this.faults.setInternalNote(auth, id, body.internalNote, requestMeta(req).ip);
  }

  /** 18.12 (Cenk): ofisten "Arızayı gider" — asansör çalışıyor / servis dışı / parça bekleniyor. */
  @Post(':id/office-resolve')
  @RequirePermission('fault.manage')
  officeResolve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(officeResolveFaultSchema)) body: OfficeResolveFaultInput, @Req() req: AppRequest) {
    return this.faults.officeResolve(auth, id, body, requestMeta(req).ip);
  }

  /** 19.12.2026: teknisyen "Gördüm" (yalnız atanan kişi; ofis ayrıntıda görür). */
  @Post(':id/seen')
  @RequirePermission('fault.claim')
  seen(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.faults.seen(auth, id, requestMeta(req).ip);
  }

  /**
   * Ar-Ge tur 6 kalanları: mahsur arızada "Yolcular kurtarıldı". İzin serviste denetlenir: atanan teknisyen (fault.claim,
   * yalnız kendi arızası) ya da ofis (fault.assign). Müşteri tarafı kişi guard'da 403 alır.
   */
  @AllowOutdatedApp()
  @Post(':id/rescued')
  rescued(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(rescueFaultSchema)) body: RescueFaultInput, @Req() req: AppRequest) {
    return this.faults.rescue(auth, id, body, requestMeta(req).ip);
  }

  /** "Yola çıktım" (Aşama 12): nöbet çağrısının süresi buradan başlar. */
  @Post(':id/depart')
  @RequirePermission('fault.claim')
  depart(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.faults.depart(auth, id, requestMeta(req).ip);
  }

  @Post(':id/cancel')
  @RequirePermission('fault.manage')
  cancel(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(cancelFaultSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.faults.cancel(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post(':id/delete')
  @RequirePermission('fault.manage')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(deleteRecordSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.faults.delete(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post(':id/restore')
  @RequirePermission('fault.manage')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.faults.restore(auth, id, requestMeta(req).ip);
  }

  /** Ek istekler 1 — "Sonra döneceğim": parça onayı beklerken sahadan ayrıl; arıza açık kalır. */
  @Post(':id/leave-site')
  @RequirePermission('fault.claim')
  leaveSite(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(leaveSiteFaultSchema)) body: LeaveSiteFaultInput, @Req() req: AppRequest) {
    return this.faults.leaveSite(auth, id, requestMeta(req).ip, body);
  }

  /** Ek istekler 1 — "Onaya gönder" (çok parçalı: "data" JSON + en fazla 3 "photos"). Yanıt fiyatsızdır. */
@AllowOutdatedApp()
  @Post(':id/part-requests')
  @RequirePermission('fault.request_parts')
  @UseInterceptors(photoUpload)
  requestParts(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { data?: string } | undefined,
    @UploadedFiles() files: { photos?: UploadedFile[] } | undefined,
    @Req() req: AppRequest,
  ) {
    return this.partRequests.create(auth, id, parseData(createPartRequestSchema, body?.data), uploadedList(files), requestMeta(req).ip);
  }

  /** Arızanın parça talepleri (fiyatsız). Erişim serviste: ofis, arızanın teknisyeni veya açan. */
  @Get(':id/part-requests')
  partRequestList(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.partRequests.forFault(auth, id);
  }

  @Post(':id/undo-arrive')
  @RequirePermission('fault.claim')
  undo(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.faults.undoArrive(auth, id, requestMeta(req).ip);
  }

  /** Çok parçalı: "data" (JSON), "photos" (en fazla 3), "signature" (isteğe bağlı PNG). */
@AllowOutdatedApp()
  @Post(':id/complete')
  @RequirePermission('fault.claim')
  @UseInterceptors(upload)
  complete(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { data?: string },
    @UploadedFiles() files: { photos?: UploadedFile[]; signature?: UploadedFile[] } | undefined,
    @Req() req: AppRequest,
  ) {
    return this.faults.complete(auth, id, parseData(completeFaultSchema, body?.data), uploadedList(files), requestMeta(req).ip);
  }

  @Get(':id/files/:fileId')
  async file(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Res() res: Response) {
    const f = await this.faults.file(auth, id, fileId);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    pipeFile(res, f.stream);
  }

  @Get(':id/pdf')
  async pdfFile(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { buffer, filename } = await this.pdf.render(auth, id);
    sendPdf(res, buffer, filename);
  }
}

/** PDF gönderimi ortak yardımcıdadır (ASCII dışı dosya adı 500 vermesin); eski içe aktarmalar için yeniden dışa açılır. */
export { sendPdf } from '../common/send-file.js';
