import { Body, Controller, Get, HttpStatus, Param, ParseUUIDPipe, Post, Query, Req, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { sendPdf, pipeFile } from '../common/send-file.js';
import { z } from 'zod';
import { completeMaintenanceSchema, deleteRecordSchema, maintenanceListSchema, maintenancePlanSchema,
  maintenanceSkipSchema, maintenanceReassignSchema, startMaintenanceSchema } from '@artlift/shared';
import { AppError } from '../common/errors.js';
import type { UploadedFile } from '../common/images.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext, AllowOutdatedApp } from '../common/request.js';
import { FILE_MAX_BYTES, PHOTO_MAX, MaintenanceService } from './maintenance.service.js';
import { MaintenancePdfService } from './maintenance-pdf.service.js';

const listQuery = maintenanceListSchema.extend({ elevatorId: z.uuid().optional(), includeSkipped: z.stringbool().optional() });
const upload = FileFieldsInterceptor(
  [
    { name: 'photos', maxCount: PHOTO_MAX },
    { name: 'signature', maxCount: 1 },
  ],
  { limits: { fileSize: FILE_MAX_BYTES + 1, files: PHOTO_MAX + 1 } },
);

@Controller('maintenance')
export class MaintenanceController {
  constructor(
    private readonly maintenance: MaintenanceService,
    private readonly pdf: MaintenancePdfService,
  ) {}

  @Get()
  @RequirePermission('maintenance.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(listQuery)) q: z.output<typeof listQuery>) {
    return this.maintenance.list(auth, q);
  }

  /** Bakım planlama: ayın teknisyen yükü (ofis). */
  @Get('workload')
  @RequirePermission('maintenance.read')
  workload(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(maintenanceListSchema.pick({ period: true, region: true }))) q: { period?: string; region?: string }) {
    return this.maintenance.workload(auth, q);
  }

  /** Bakım planlama: seçili bekleyen bakımlara gün ve/veya teknisyen verme. */
  @Post('plan')
  @RequirePermission('maintenance.manage')
  plan(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(maintenancePlanSchema)) body: z.output<typeof maintenancePlanSchema>, @Req() req: AppRequest) {
    return this.maintenance.plan(auth, body, requestMeta(req).ip);
  }

  /** Denetim 24.12.2026 (backend-saha-14): yapılmayan eski ay bakımlarını toplu "yapılmadı olarak kapat" (borç yazılmaz). */
  @Post('skip')
  @RequirePermission('maintenance.manage')
  skip(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(maintenanceSkipSchema)) body: z.output<typeof maintenanceSkipSchema>, @Req() req: AppRequest) {
    return this.maintenance.skip(auth, body, requestMeta(req).ip);
  }

  /** Teknisyenin bu ayki listesi. */
  @Get('mine')
  @RequirePermission('maintenance.perform')
  mine(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(z.object({ region: z.string().max(80).optional(), q: z.string().max(100).optional() }))) q: { region?: string; q?: string }) {
    return this.maintenance.mine(auth, q);
  }

  /**
   * QR okutulunca yapılacak iş önerisi (bakım mı, kişiye atanmış arızaya varış mı). İzin serviste: maintenance.perform
   * veya fault.claim. Telefon/web QR ekranı bakımı başlatmadan önce bunu sormalı.
   */
  @Get('scan/:code')
  scan(@CurrentAuth() auth: AuthContext, @Param('code', new ZodPipe(z.string().trim().min(1).max(40))) code: string) {
    return this.maintenance.scanContext(auth, code);
  }

  @Post('start')
  @RequirePermission('maintenance.perform')
  start(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(startMaintenanceSchema)) body: z.output<typeof startMaintenanceSchema>, @Req() req: AppRequest) {
    return this.maintenance.start(auth, body, requestMeta(req).ip);
  }

  /** Aşama 12: izindeki teknisyenin o ayki bekleyen bakımlarını başka teknisyene devretme. */
  @Post('reassign')
  @RequirePermission('maintenance.manage')
  reassign(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(maintenanceReassignSchema)) body: z.output<typeof maintenanceReassignSchema>, @Req() req: AppRequest) {
    return this.maintenance.reassign(auth, body, requestMeta(req).ip);
  }

  /** Erişim kontrolü serviste: ofis (maintenance.read) veya ilgili teknisyen. */
  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.maintenance.get(auth, id);
  }

  @Post(':id/cancel')
  cancel(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.maintenance.cancel(auth, id, requestMeta(req).ip);
  }

  /** "Sil": izin serviste (iptal ile aynı: kendi başlattığı ya da maintenance.manage). */
  @Post(':id/delete')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(deleteRecordSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.maintenance.delete(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post(':id/restore')
  @RequirePermission('maintenance.manage')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.maintenance.restore(auth, id, requestMeta(req).ip);
  }

  /** Çok parçalı gövde: "data" (JSON), "photos" (en fazla 3), "signature" (PNG). */
@AllowOutdatedApp()
  @Post(':id/complete')
  @RequirePermission('maintenance.perform')
  @UseInterceptors(upload)
  complete(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { data?: string },
    @UploadedFiles() files: { photos?: UploadedFile[]; signature?: UploadedFile[] } | undefined,
    @Req() req: AppRequest,
  ) {
    let raw: unknown;
    try {
      raw = JSON.parse(body?.data ?? '');
    } catch {
      throw new AppError(HttpStatus.BAD_REQUEST, 'BAD_REQUEST');
    }
    const input = new ZodPipe(completeMaintenanceSchema).transform(raw);
    const list = [...(files?.photos ?? []).map((f) => ({ ...f, fieldname: 'photos' })), ...(files?.signature ?? []).map((f) => ({ ...f, fieldname: 'signature' }))];
    return this.maintenance.complete(auth, id, input, list, requestMeta(req).ip);
  }

  @Get(':id/files/:fileId')
  async file(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Res() res: Response) {
    const f = await this.maintenance.file(auth, id, fileId);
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
