import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import {
  createDepotSchema,
  createMaterialSchema,
  closePurchaseOrderSchema,
  createMovementSchema,
  createPurchaseOrderSchema,
  createSupplierSchema,
  partnerLookupSchema,
  quickPartnerSchema,
  supplierContactSchema,
  updateSupplierContactSchema,
  depotListSchema,
  depotTargetsSchema,
  materialLabelsSchema,
  materialListSchema,
  movementListSchema,
  partPickerSchema,
  purchaseOrderListSchema,
  supplierListSchema,
  restockRequestSchema,
  reverseMovementSchema,
  stockCountSchema,
  updateDepotSchema,
  updateMaterialSchema,
  updateSupplierSchema,
  deleteRecordSchema,
} from '@artlift/shared';
import { sendPdf } from '../common/send-file.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { MaterialsService } from './materials.service.js';
import { DepotsService } from './depots.service.js';
import { StockService } from './stock.service.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import { SuppliersService } from './suppliers.service.js';
import { MaterialImportService, type UploadedFile as ImportFile } from './material-import.service.js';

const upload = FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } });

@Controller('materials')
export class MaterialsController {
  constructor(
    private readonly materials: MaterialsService,
    private readonly imports: MaterialImportService,
  ) {}

  @Get()
  @RequirePermission('stock.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(materialListSchema)) q: z.output<typeof materialListSchema>) {
    return this.materials.list(auth, q);
  }

  @Get('categories')
  @RequirePermission('stock.read')
  categories(@CurrentAuth() auth: AuthContext) {
    return this.materials.categories(auth);
  }

  @Get('suppliers')
  @RequirePermission('stock.read')
  suppliers(@CurrentAuth() auth: AuthContext) {
    return this.materials.suppliers(auth);
  }

  /** Boş Excel şablonu (başlıklar). */
  @Get('import/template')
  @RequirePermission('stock.manage')
  template(@Res() res: Response) {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="malzeme-sablonu.xlsx"');
    res.send(this.imports.template());
  }

  @Post('import/preview')
  @RequirePermission('stock.manage')
  @UseInterceptors(upload)
  preview(@CurrentAuth() auth: AuthContext, @UploadedFile() file: ImportFile | undefined) {
    return this.imports.preview(auth, file);
  }

  @Post('import/commit')
  @RequirePermission('stock.manage')
  @UseInterceptors(upload)
  commit(@CurrentAuth() auth: AuthContext, @UploadedFile() file: ImportFile | undefined, @Req() req: AppRequest) {
    return this.imports.commit(auth, file, requestMeta(req).ip);
  }

  /** QR etiketi / barkod okutma: kod ya da barkodla malzeme. */
  @Get('by-code/:code')
  @RequirePermission('stock.read')
  byCode(@CurrentAuth() auth: AuthContext, @Param('code') code: string) {
    return this.materials.byCode(auth, code);
  }

  /** Raf etiketleri (QR): depoyu yöneten basar (yazdırma tarayıcıda; kayıt değişmez). */
  @Post('labels')
  @RequirePermission('stock.manage')
  labels(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(materialLabelsSchema)) body: z.output<typeof materialLabelsSchema>) {
    return this.materials.labels(auth, body);
  }

  @Get(':id')
  @RequirePermission('stock.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.materials.get(auth, id);
  }

  @Post()
  @RequirePermission('stock.manage')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createMaterialSchema)) body: z.output<typeof createMaterialSchema>, @Req() req: AppRequest) {
    return this.materials.create(auth, body, requestMeta(req).ip);
  }

  @Patch(':id')
  @RequirePermission('stock.manage')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateMaterialSchema)) body: z.output<typeof updateMaterialSchema>,
    @Req() req: AppRequest,
  ) {
    return this.materials.update(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/archive')
  @RequirePermission('stock.manage')
  archive(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.materials.setArchived(auth, id, true, requestMeta(req).ip);
  }

  @Post(':id/restore')
  @RequirePermission('stock.manage')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.materials.setArchived(auth, id, false, requestMeta(req).ip);
  }
}

@Controller('depots')
export class DepotsController {
  constructor(private readonly depots: DepotsService) {}

  @Get()
  @RequirePermission('stock.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(depotListSchema)) q: z.output<typeof depotListSchema>) {
    return this.depots.list(auth, q);
  }

  @Get(':id')
  @RequirePermission('stock.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.depots.get(auth, id);
  }

  @Post()
  @RequirePermission('stock.manage')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createDepotSchema)) body: z.output<typeof createDepotSchema>, @Req() req: AppRequest) {
    return this.depots.create(auth, body, requestMeta(req).ip);
  }

  @Patch(':id')
  @RequirePermission('stock.manage')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateDepotSchema)) body: z.output<typeof updateDepotSchema>,
    @Req() req: AppRequest,
  ) {
    return this.depots.update(auth, id, body, requestMeta(req).ip);
  }

  /** Araç donanım listesi (araçta bulunması gereken malzemeler). */
  @Put(':id/targets')
  @RequirePermission('stock.manage')
  setTargets(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(depotTargetsSchema)) body: z.output<typeof depotTargetsSchema>,
    @Req() req: AppRequest,
  ) {
    return this.depots.setTargets(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/archive')
  @RequirePermission('stock.manage')
  archive(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.depots.setArchived(auth, id, true, requestMeta(req).ip);
  }

  @Post(':id/restore')
  @RequirePermission('stock.manage')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.depots.setArchived(auth, id, false, requestMeta(req).ip);
  }
}

@Controller('stock')
export class StockController {
  constructor(private readonly stock: StockService) {}

  /** Teknisyenin araç deposu. Yetki serviste: stock.read_own veya stock.read. */
  @Get('my')
  my(@CurrentAuth() auth: AuthContext) {
    return this.stock.my(auth);
  }

  /** urun-25: bekleyen araç talepleri (istenen kalemler araçta hâlâ eksik olanlar). */
  @Get('restock-requests')
  @RequirePermission('stock.move')
  restockRequests(@CurrentAuth() auth: AuthContext) {
    return this.stock.restockRequests(auth);
  }

  /** Saha parça seçici. Yetki serviste: maintenance.perform, fault.claim, stock.read veya stock.read_own. */
  /** Teknisyen: aracındaki eksiklerin tamamlanmasını ister. Yetki serviste: stock.read_own veya stock.read. */
  @Post('my/restock-request')
  requestRestock(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(restockRequestSchema)) body: z.output<typeof restockRequestSchema>, @Req() req: AppRequest) {
    return this.stock.requestRestock(auth, body.note, requestMeta(req).ip, body.clientId);
  }

  @Get('parts')
  parts(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(partPickerSchema)) q: z.output<typeof partPickerSchema>) {
    return this.stock.parts(auth, q);
  }

  @Get('movements')
  @RequirePermission('stock.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(movementListSchema)) q: z.output<typeof movementListSchema>) {
    return this.stock.list(auth, q);
  }

  @Get('movements/:id')
  @RequirePermission('stock.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.stock.get(auth, id);
  }

  /** Hareket fişi PDF (transferde sevk fişi; fiyat içermez). */
  @Get('movements/:id/pdf')
  @RequirePermission('stock.read')
  async pdf(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { buffer, filename } = await this.stock.pdf(auth, id);
    sendPdf(res, buffer, filename);
  }

  @Post('movements')
  @RequirePermission('stock.move')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createMovementSchema)) body: z.output<typeof createMovementSchema>, @Req() req: AppRequest) {
    return this.stock.create(auth, body, requestMeta(req).ip);
  }

  @Post('movements/:id/reverse')
  @RequirePermission('stock.move')
  reverse(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(reverseMovementSchema)) body: z.output<typeof reverseMovementSchema>,
    @Req() req: AppRequest,
  ) {
    return this.stock.reverse(auth, id, body, requestMeta(req).ip);
  }

  @Post('movements/:id/delete')
  @RequirePermission('stock.move')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(deleteRecordSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.stock.delete(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post('movements/:id/restore')
  @RequirePermission('stock.move')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.stock.restore(auth, id, requestMeta(req).ip);
  }

  @Post('counts')
  @RequirePermission('stock.count')
  count(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(stockCountSchema)) body: z.output<typeof stockCountSchema>, @Req() req: AppRequest) {
    return this.stock.count(auth, body, requestMeta(req).ip);
  }
}

/** Satın alma siparişi (19.12.2026). Görme stock.read, açma/kapatma stock.manage; teslim alma stok girişiyle (stock.move). */
@Controller('stock/purchase-orders')
export class PurchaseOrdersController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  @Get()
  @RequirePermission('stock.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(purchaseOrderListSchema)) q: z.output<typeof purchaseOrderListSchema>) {
    return this.orders.list(auth, q);
  }

  @Get(':id')
  @RequirePermission('stock.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.get(auth, id);
  }

  /** Tedarikçiye gönderilecek sipariş fişi (fiyat içermez). */
  @Get(':id/pdf')
  @RequirePermission('stock.read')
  async pdf(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { buffer, filename } = await this.orders.pdf(auth, id);
    sendPdf(res, buffer, filename);
  }

  @Post()
  @RequirePermission('stock.manage')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createPurchaseOrderSchema)) body: z.output<typeof createPurchaseOrderSchema>, @Req() req: AppRequest) {
    return this.orders.create(auth, body, requestMeta(req).ip);
  }

  @Post(':id/close')
  @RequirePermission('stock.manage')
  close(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(closePurchaseOrderSchema)) body: z.output<typeof closePurchaseOrderSchema>,
    @Req() req: AppRequest,
  ) {
    return this.orders.close(auth, id, body, requestMeta(req).ip);
  }
}

/** Tedarikçi kartları (20.12.2026). Görme stock.read, ekleme/düzenleme/arşiv stock.manage. */
@Controller('stock/suppliers')
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  @RequirePermission('stock.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(supplierListSchema)) q: z.output<typeof supplierListSchema>) {
    return this.suppliers.list(auth, q);
  }

  @Get(':id')
  @RequirePermission('stock.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.suppliers.get(auth, id);
  }

  @Post()
  @RequirePermission('stock.manage')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createSupplierSchema)) body: z.output<typeof createSupplierSchema>, @Req() req: AppRequest) {
    return this.suppliers.create(auth, body, requestMeta(req).ip);
  }

  @Patch(':id')
  @RequirePermission('stock.manage')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateSupplierSchema)) body: z.output<typeof updateSupplierSchema>,
    @Req() req: AppRequest,
  ) {
    return this.suppliers.update(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/archive')
  @RequirePermission('stock.manage')
  archive(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.suppliers.setArchived(auth, id, true, requestMeta(req).ip);
  }

  @Post(':id/restore')
  @RequirePermission('stock.manage')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.suppliers.setArchived(auth, id, false, requestMeta(req).ip);
  }

  @Post(':id/contacts')
  @RequirePermission('stock.manage')
  addContact(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(supplierContactSchema)) body: z.output<typeof supplierContactSchema>,
    @Req() req: AppRequest,
  ) {
    return this.suppliers.addContact(auth, id, body, requestMeta(req).ip);
  }

  @Patch(':id/contacts/:contactId')
  @RequirePermission('stock.manage')
  updateContact(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('contactId', ParseUUIDPipe) contactId: string,
    @Body(new ZodPipe(updateSupplierContactSchema)) body: z.output<typeof updateSupplierContactSchema>,
    @Req() req: AppRequest,
  ) {
    return this.suppliers.updateContact(auth, id, contactId, body, requestMeta(req).ip);
  }

  @Post(':id/contacts/:contactId/archive')
  @RequirePermission('stock.manage')
  archiveContact(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('contactId', ParseUUIDPipe) contactId: string, @Req() req: AppRequest) {
    return this.suppliers.archiveContact(auth, id, contactId, requestMeta(req).ip);
  }
}

/**
 * Görevden çözüm ortağı arama ve hızlı ekleme (24.12.2026). Görevleri gören arar (ad, tür, telefon; vergi/IBAN yok);
 * görev açabilen (task.manage) yalnız adla kart açar.
 */
@Controller('partners')
export class PartnersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  @RequirePermission('task.read')
  lookup(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(partnerLookupSchema)) q: z.output<typeof partnerLookupSchema>) {
    return this.suppliers.lookup(auth, q);
  }

  @Post()
  @RequirePermission('task.manage')
  quickCreate(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(quickPartnerSchema)) body: z.output<typeof quickPartnerSchema>, @Req() req: AppRequest) {
    return this.suppliers.quickCreate(auth, body.name, requestMeta(req).ip);
  }
}
