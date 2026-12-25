import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, Req, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { z } from 'zod';
import {
  addCustomerTaskSchema,
  addendumSchema,
  addStepSchema,
  arrivalSchema,
  cancelWorkOrderSchema,
  completeWorkOrderSchema,
  createFromQuoteSchema,
  createWorkOrderSchema,
  customerTaskMarkSchema,
  deliverSchema,
  dispatchSchema,
  extraQuoteSchema,
  extraWorkSchema,
  holdSchema,
  inspectionAnswersSchema,
  inspectionOverrideSchema,
  markStepSchema,
  notifiedBodySchema,
  noteSchema,
  planWorkOrderSchema,
  postponeWorkOrderSchema,
  startInspectionSchema,
  STEP_PHOTO_MAX,
  workOrderListSchema,
  workOrderUsageSchema,
  deleteRecordSchema,
} from '@artlift/shared';
import type { UploadedFile } from '../common/images.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext, AllowOutdatedApp } from '../common/request.js';
import { parseData, sendPdf } from '../faults/fault.controller.js';
import { FILE_MAX_BYTES } from '../field/uploads.js';
import { WorkOrderService } from './work-order.service.js';
import { WorkOrderPdfService } from './work-order-pdf.service.js';
import { pipeFile } from '../common/send-file.js';

type Files = { photos?: UploadedFile[]; signature?: UploadedFile[]; document?: UploadedFile[] };

const photosUpload = FileFieldsInterceptor([{ name: 'photos', maxCount: STEP_PHOTO_MAX }], { limits: { fileSize: FILE_MAX_BYTES + 1, files: STEP_PHOTO_MAX } });
const signatureUpload = FileFieldsInterceptor([{ name: 'signature', maxCount: 1 }], { limits: { fileSize: FILE_MAX_BYTES + 1, files: 1 } });
const documentUpload = FileFieldsInterceptor([{ name: 'document', maxCount: 1 }], { limits: { fileSize: FILE_MAX_BYTES + 1, files: 1 } });

const photos = (f: Files | undefined) => (f?.photos ?? []).map((p) => ({ ...p, fieldname: 'photos' }));

/**
 * Revizyon/montaj iş emirleri. Okuma ve saha işlemlerinde yetki + kapsam serviste denetlenir:
 * ofis (workorder.read/manage) tüm işleri, teknisyen (workorder.perform) yalnızca ekibinde olduğu işleri görür;
 * ekipte olmayana kayıt 404 döner. Yönetim işlemleri ek olarak burada workorder.manage ister.
 */
@Controller('work-orders')
export class WorkOrderController {
  constructor(
    private readonly wo: WorkOrderService,
    private readonly pdf: WorkOrderPdfService,
  ) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(workOrderListSchema)) q: z.output<typeof workOrderListSchema>) {
    return this.wo.list(auth, q);
  }

  @Post()
  @RequirePermission('workorder.manage')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createWorkOrderSchema)) body: z.output<typeof createWorkOrderSchema>, @Req() req: AppRequest) {
    return this.wo.create(auth, body, requestMeta(req).ip);
  }

  @Post('from-quote/:quoteId')
  @RequirePermission('workorder.manage')
  fromQuote(
    @CurrentAuth() auth: AuthContext,
    @Param('quoteId', ParseUUIDPipe) quoteId: string,
    @Body(new ZodPipe(createFromQuoteSchema)) body: z.output<typeof createFromQuoteSchema>,
    @Req() req: AppRequest,
  ) {
    return this.wo.createFromQuote(auth, quoteId, body, requestMeta(req).ip);
  }

  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.wo.get(auth, id);
  }

  @Put(':id/plan')
  @RequirePermission('workorder.manage')
  plan(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(planWorkOrderSchema)) body: z.output<typeof planWorkOrderSchema>, @Req() req: AppRequest) {
    return this.wo.plan(auth, id, body, requestMeta(req).ip);
  }

  /** Şantiyeyi ertele (24.12.2026): yeni başlangıç günü; bitiş aynı gün sayısı kadar kayar. */
  @Post(':id/postpone')
  @RequirePermission('workorder.manage')
  postpone(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(postponeWorkOrderSchema)) body: z.output<typeof postponeWorkOrderSchema>, @Req() req: AppRequest) {
    return this.wo.postpone(auth, id, body, requestMeta(req).ip);
  }

  /** Çok parçalı: "data" (JSON, markStepSchema) + "photos" (en fazla 5). */
  @AllowOutdatedApp()
  @Post(':id/steps/:stepId/mark')
  @UseInterceptors(photosUpload)
  markStep(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @Body() body: { data?: string },
    @UploadedFiles() files: Files | undefined,
    @Req() req: AppRequest,
  ) {
    return this.wo.markStep(auth, id, stepId, parseData(markStepSchema, body?.data), photos(files), requestMeta(req).ip);
  }

  @Post(':id/steps')
  @RequirePermission('workorder.manage')
  addStep(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(addStepSchema)) body: z.output<typeof addStepSchema>, @Req() req: AppRequest) {
    return this.wo.addStep(auth, id, body, requestMeta(req).ip);
  }

  @AllowOutdatedApp()
  @Post(':id/arrive')
  arrive(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(arrivalSchema)) body: z.output<typeof arrivalSchema>, @Req() req: AppRequest) {
    return this.wo.arrive(auth, id, body, requestMeta(req).ip);
  }

  @AllowOutdatedApp()
  @Post(':id/notes')
  note(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(noteSchema)) body: z.output<typeof noteSchema>, @Req() req: AppRequest) {
    return this.wo.note(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/addenda')
  addendum(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(addendumSchema)) body: z.output<typeof addendumSchema>, @Req() req: AppRequest) {
    return this.wo.addendum(auth, id, body, requestMeta(req).ip);
  }

  /** Çok parçalı: "data" (JSON, extraWorkSchema) + "photos" (en fazla 5). */
  @AllowOutdatedApp()
  @Post(':id/extra-work')
  @UseInterceptors(photosUpload)
  extraWork(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { data?: string },
    @UploadedFiles() files: Files | undefined,
    @Req() req: AppRequest,
  ) {
    return this.wo.extraWork(auth, id, parseData(extraWorkSchema, body?.data), photos(files), requestMeta(req).ip);
  }

  @Post(':id/extra-quote')
  @RequirePermission('workorder.manage', 'quote.create')
  extraQuote(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(extraQuoteSchema)) body: z.output<typeof extraQuoteSchema>, @Req() req: AppRequest) {
    return this.wo.extraQuote(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/hold')
  hold(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(holdSchema)) body: z.output<typeof holdSchema>, @Req() req: AppRequest) {
    return this.wo.hold(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/resume')
  resume(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.wo.resume(auth, id, requestMeta(req).ip);
  }

  @AllowOutdatedApp()
  @Post(':id/customer-tasks/:taskId/mark')
  markCustomerTask(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body(new ZodPipe(customerTaskMarkSchema)) body: z.output<typeof customerTaskMarkSchema>,
    @Req() req: AppRequest,
  ) {
    return this.wo.markCustomerTask(auth, id, taskId, body, requestMeta(req).ip);
  }

  @Post(':id/customer-tasks')
  @RequirePermission('workorder.manage')
  addCustomerTask(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(addCustomerTaskSchema)) body: z.output<typeof addCustomerTaskSchema>, @Req() req: AppRequest) {
    return this.wo.addCustomerTask(auth, id, body.title, requestMeta(req).ip, body.clientId);
  }

  /** Sevk ve iade: workorder.manage ya da (workorder.read + workorder.dispatch, depo görevlisi); serviste denetlenir. */
  @Post(':id/dispatch')
  dispatch(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(dispatchSchema)) body: z.output<typeof dispatchSchema>, @Req() req: AppRequest) {
    return this.wo.dispatch(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/return')
  returnMaterials(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(dispatchSchema)) body: z.output<typeof dispatchSchema>, @Req() req: AppRequest) {
    return this.wo.returnMaterials(auth, id, body, requestMeta(req).ip);
  }

  @AllowOutdatedApp()
  @Post(':id/usage')
  usage(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(workOrderUsageSchema)) body: z.output<typeof workOrderUsageSchema>, @Req() req: AppRequest) {
    return this.wo.usage(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/inspection/start')
  startInspection(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(startInspectionSchema)) body: z.output<typeof startInspectionSchema>, @Req() req: AppRequest) {
    return this.wo.startInspection(auth, id, body, requestMeta(req).ip);
  }

  @AllowOutdatedApp()
  @Put(':id/inspection')
  answerInspection(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(inspectionAnswersSchema)) body: z.output<typeof inspectionAnswersSchema>, @Req() req: AppRequest) {
    return this.wo.answerInspection(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/inspection/override')
  @RequirePermission('workorder.manage')
  overrideInspection(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(inspectionOverrideSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.wo.overrideInspection(auth, id, body.reason, requestMeta(req).ip);
  }

  /** Çok parçalı: "data" (JSON, notifiedBodySchema) + isteğe bağlı "document" (belge fotoğrafı). */
  @Post(':id/inspection/notified-body')
  @UseInterceptors(documentUpload)
  notifiedBody(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { data?: string },
    @UploadedFiles() files: Files | undefined,
    @Req() req: AppRequest,
  ) {
    const doc = files?.document?.[0];
    return this.wo.notifiedBody(auth, id, parseData(notifiedBodySchema, body?.data), doc ? { ...doc, fieldname: 'document' } : undefined, requestMeta(req).ip);
  }

  @Post(':id/complete')
  complete(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(completeWorkOrderSchema)) body: z.output<typeof completeWorkOrderSchema>, @Req() req: AppRequest) {
    return this.wo.complete(auth, id, requestMeta(req).ip, body);
  }

  /** Çok parçalı: "data" (JSON, deliverSchema) + isteğe bağlı "signature" (PNG/JPEG). */
  @Post(':id/deliver')
  @UseInterceptors(signatureUpload)
  deliver(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { data?: string },
    @UploadedFiles() files: Files | undefined,
    @Req() req: AppRequest,
  ) {
    const sig = files?.signature?.[0];
    return this.wo.deliver(auth, id, parseData(deliverSchema, body?.data), sig ? { ...sig, fieldname: 'signature' } : undefined, requestMeta(req).ip);
  }

  @Post(':id/cancel')
  @RequirePermission('workorder.manage')
  cancel(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(cancelWorkOrderSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.wo.cancel(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post(':id/delete')
  @RequirePermission('workorder.manage')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(deleteRecordSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.wo.delete(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post(':id/restore')
  @RequirePermission('workorder.manage')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.wo.restore(auth, id, requestMeta(req).ip);
  }

  @Get(':id/files/:fileId')
  async file(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Res() res: Response) {
    const f = await this.wo.file(auth, id, fileId);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    pipeFile(res, f.stream);
  }

  @Get(':id/delivery-pdf')
  async deliveryPdf(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { buffer, filename } = await this.pdf.render(auth, id);
    sendPdf(res, buffer, filename);
  }
}

/** Bina yöneticisi portalı: kendi binalarının iş emirleri (salt okuma + "Teslim aldım"). Fiyat/maliyet/malzeme/iç not yoktur. */
@Controller('portal/work-orders')
export class PortalWorkOrderController {
  constructor(
    private readonly wo: WorkOrderService,
    private readonly pdf: WorkOrderPdfService,
  ) {}

  @Get()
  @RequirePermission('portal.workorder')
  list(@CurrentAuth() auth: AuthContext) {
    return this.wo.portalList(auth);
  }

  @Get(':id')
  @RequirePermission('portal.workorder')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.wo.portalGet(auth, id);
  }

  @Post(':id/ack-delivery')
  @RequirePermission('portal.workorder')
  ack(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.wo.portalAck(auth, id, requestMeta(req));
  }

  @Get(':id/delivery-pdf')
  @RequirePermission('portal.workorder')
  async deliveryPdf(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { buffer, filename } = await this.pdf.renderPortal(auth, id);
    sendPdf(res, buffer, filename);
  }
}
