import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { sendFile } from '../common/send-file.js';
import { z } from 'zod';
import {
  addDefectsSchema,
  appointmentListSchema,
  appointmentSmsPreviewSchema,
  approveInspectionSchema,
  cancelAppointmentSchema,
  correctInspectionSchema,
  createAppointmentSchema,
  createInspectionSchema,
  defectQuoteSchema,
  INSPECTION_FILE_MAX,
  INSPECTION_FILE_MAX_BYTES,
  inspectionListSchema,
  labelOverviewSchema,
  postponeAppointmentSchema,
  recordInspectionSchema,
  updateAppointmentSchema,
  updateDefectSchema,
  updateInspectionSchema,
  deleteRecordSchema,
} from '@artlift/shared';
import type { UploadedFile } from '../common/images.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext, AllowOutdatedApp } from '../common/request.js';
import { parseData } from '../faults/fault.controller.js';
import { InspectionService } from './inspection.service.js';

type Files = { files?: UploadedFile[]; photo?: UploadedFile[] };
const filesUpload = FileFieldsInterceptor([{ name: 'files', maxCount: INSPECTION_FILE_MAX }], { limits: { fileSize: INSPECTION_FILE_MAX_BYTES + 1, files: INSPECTION_FILE_MAX } });
const photoUpload = FileFieldsInterceptor([{ name: 'photo', maxCount: 1 }], { limits: { fileSize: INSPECTION_FILE_MAX_BYTES + 1, files: 1 } });
const list = (f: Files | undefined) => (f?.files ?? []).map((p) => ({ ...p, fieldname: 'files' }));

const elevatorQuery = z.object({ elevatorId: z.uuid().optional() });

/**
 * Yıllık denetim (Aşama 9). Okuma: inspection.read / manage / record (teknisyen yalnızca kendi kapsamı — serviste).
 * Yönetim uçları inspection.manage; sahadan kayıt inspection.record; kusurdan teklif ayrıca quote.create.
 */
@Controller('inspections')
export class InspectionController {
  constructor(private readonly svc: InspectionService) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(inspectionListSchema)) q: z.output<typeof inspectionListSchema>) {
    return this.svc.list(auth, q);
  }

  @Get('overview')
  overview(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(labelOverviewSchema)) q: z.output<typeof labelOverviewSchema>) {
    return this.svc.overview(auth, q);
  }

  // ----- Randevular (":id" yollarından önce) -----

  @Get('appointments')
  appointments(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(appointmentListSchema)) q: z.output<typeof appointmentListSchema>) {
    return this.svc.listAppointments(auth, q);
  }

  @Get('appointments/sms-preview')
  @RequirePermission('inspection.manage')
  smsPreview(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(appointmentSmsPreviewSchema)) q: z.output<typeof appointmentSmsPreviewSchema>) {
    return this.svc.smsPreview(auth, q.elevatorId);
  }

  @Get('appointments/:id')
  appointment(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getAppointment(auth, id);
  }

  @Post('appointments')
  @RequirePermission('inspection.manage')
  createAppointment(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createAppointmentSchema)) body: z.output<typeof createAppointmentSchema>, @Req() req: AppRequest) {
    return this.svc.createAppointment(auth, body, requestMeta(req).ip);
  }

  @Patch('appointments/:id')
  @RequirePermission('inspection.manage')
  updateAppointment(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateAppointmentSchema)) body: z.output<typeof updateAppointmentSchema>,
    @Req() req: AppRequest,
  ) {
    return this.svc.updateAppointment(auth, id, body, requestMeta(req).ip);
  }

  @Post('appointments/:id/postpone')
  @RequirePermission('inspection.manage')
  postpone(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(postponeAppointmentSchema)) body: z.output<typeof postponeAppointmentSchema>,
    @Req() req: AppRequest,
  ) {
    return this.svc.postponeAppointment(auth, id, body, requestMeta(req).ip);
  }

  @Post('appointments/:id/cancel')
  @RequirePermission('inspection.manage')
  cancelAppointment(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(cancelAppointmentSchema)) body: z.output<typeof cancelAppointmentSchema>,
    @Req() req: AppRequest,
  ) {
    return this.svc.cancelAppointment(auth, id, body, requestMeta(req).ip);
  }

  @Post('appointments/:id/delete')
  @RequirePermission('inspection.manage')
  deleteAppointment(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(deleteRecordSchema)) body: z.output<typeof deleteRecordSchema>, @Req() req: AppRequest) {
    return this.svc.deleteAppointment(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post('appointments/:id/restore')
  @RequirePermission('inspection.manage')
  restoreAppointment(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.svc.restoreAppointment(auth, id, requestMeta(req).ip);
  }

  // ----- Kayıtlar -----

  /** Ofis kaydı (doğrudan onaylı). Çok parçalı: "data" (JSON) + en fazla 5 "files" (fotoğraf/PDF). */
  @Post()
  @RequirePermission('inspection.manage')
  @UseInterceptors(filesUpload)
  create(@CurrentAuth() auth: AuthContext, @Body() body: { data?: string }, @UploadedFiles() files: Files | undefined, @Req() req: AppRequest) {
    return this.svc.create(auth, parseData(createInspectionSchema, body?.data), list(files), requestMeta(req).ip);
  }

  /** Sahadan kayıt (onay bekler). Çok parçalı: "data" (JSON, clientId zorunlu) + 1–5 "files". */
@AllowOutdatedApp()
  @Post('record')
  @RequirePermission('inspection.record')
  @UseInterceptors(filesUpload)
  record(@CurrentAuth() auth: AuthContext, @Body() body: { data?: string }, @UploadedFiles() files: Files | undefined, @Req() req: AppRequest) {
    return this.svc.record(auth, parseData(recordInspectionSchema, body?.data), list(files), requestMeta(req).ip);
  }

  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(auth, id);
  }

  @Patch(':id')
  @RequirePermission('inspection.manage')
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateInspectionSchema)) body: z.output<typeof updateInspectionSchema>, @Req() req: AppRequest) {
    return this.svc.update(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/approve')
  @RequirePermission('inspection.manage')
  approve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(approveInspectionSchema)) body: z.output<typeof approveInspectionSchema>, @Req() req: AppRequest) {
    return this.svc.approve(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/correct')
  @RequirePermission('inspection.manage')
  correct(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(correctInspectionSchema)) body: z.output<typeof correctInspectionSchema>, @Req() req: AppRequest) {
    return this.svc.correct(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/out-of-service')
  @RequirePermission('inspection.manage')
  outOfService(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.svc.outOfService(auth, id, requestMeta(req).ip);
  }

  /** Dosya ekleme (çok parçalı "files"): ofis veya onay bekleyen kendi kaydında teknisyen. */
  @Post(':id/files')
  @UseInterceptors(filesUpload)
  addFiles(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @UploadedFiles() files: Files | undefined, @Req() req: AppRequest) {
    return this.svc.addFiles(auth, id, list(files), requestMeta(req).ip);
  }

  @Get(':id/files/:fileId')
  async file(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Res() res: Response) {
    sendFile(res, await this.svc.file(auth, id, fileId));
  }

  @Post(':id/defects')
  @RequirePermission('inspection.manage')
  addDefects(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(addDefectsSchema)) body: z.output<typeof addDefectsSchema>, @Req() req: AppRequest) {
    return this.svc.addDefects(auth, id, body, requestMeta(req).ip);
  }

  @Patch(':id/defects/:defectId')
  @RequirePermission('inspection.manage')
  updateDefect(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('defectId', ParseUUIDPipe) defectId: string,
    @Body(new ZodPipe(updateDefectSchema)) body: z.output<typeof updateDefectSchema>,
    @Req() req: AppRequest,
  ) {
    return this.svc.updateDefect(auth, id, defectId, body, requestMeta(req).ip);
  }

  /** Kusur fotoğrafı (çok parçalı: "photo"). */
  @Post(':id/defects/:defectId/photo')
  @RequirePermission('inspection.manage')
  @UseInterceptors(photoUpload)
  defectPhoto(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('defectId', ParseUUIDPipe) defectId: string,
    @UploadedFiles() files: Files | undefined,
    @Req() req: AppRequest,
  ) {
    return this.svc.defectPhoto(auth, id, defectId, files?.photo?.[0], requestMeta(req).ip);
  }

  /** "Revizyon teklifi hazırla": seçilen kusurlardan taslak revizyon teklifi. */
  @Post(':id/revision-quote')
  @RequirePermission('inspection.manage', 'quote.create')
  revisionQuote(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(defectQuoteSchema)) body: z.output<typeof defectQuoteSchema>, @Req() req: AppRequest) {
    return this.svc.revisionQuote(auth, id, body, requestMeta(req).ip);
  }
}

/** Portal: yalnızca bina yöneticisi (portal.inspection) — onaylı kayıtlar, raporlar ve kusurlar; iç bilgiler yok. */
@Controller('portal/inspections')
export class PortalInspectionController {
  constructor(private readonly svc: InspectionService) {}

  @Get()
  @RequirePermission('portal.inspection')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(elevatorQuery)) q: z.output<typeof elevatorQuery>) {
    return this.svc.portalList(auth, q.elevatorId);
  }

  @Get(':id')
  @RequirePermission('portal.inspection')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.portalGet(auth, id);
  }

  @Get(':id/files/:fileId')
  @RequirePermission('portal.inspection')
  async file(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Res() res: Response) {
    sendFile(res, await this.svc.portalFile(auth, id, fileId));
  }
}
