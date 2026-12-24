import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import {
  accountSettingsSchema,
  balanceListSchema,
  cashAccountCreateSchema,
  cashAccountUpdateSchema,
  cashTransferSchema,
  chequeListSchema,
  chequeStatusSchema,
  entryListSchema,
  exportCreateSchema,
  handoverSchema,
  invoiceListSchema,
  invoiceNoSchema,
  maintenancePriceSchema,
  redLabelDecisionSchema,
  manualEntrySchema,
  onlinePaymentSettingsSchema,
  openingPreviewSchema,
  openingRowSchema,
  paymentCreateSchema,
  paymentListSchema,
  paymentReminderSchema,
  paymentReminderPreviewSchema,
  portalPaySchema,
  quoteWorkDoneSchema,
  reverseSchema,
  singleOpeningSchema,
  statementQuerySchema,
  toInvoiceQuerySchema,
  workOrderChargeRemainingSchema,
  workOrderPartialSchema,
  deleteRecordSchema,
} from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { Errors } from '../common/errors.js';
import { limit } from '../common/throttle.js';
import type { UploadedFile as Upload } from '../common/images.js';
import { CurrentAuth, CurrentTenant, Public, RequirePermission, requestMeta, type AppRequest, type AuthContext, type TenantContext, AllowOutdatedApp } from '../common/request.js';
import { sendPdf } from '../faults/fault.controller.js';
import { sendFile } from '../common/send-file.js';
import { SettingsService } from '../settings/settings.service.js';
import { AccountService } from './account.service.js';
import { AccountPdfService } from './account-pdf.service.js';
import { AccountPortalService } from './account-portal.service.js';
import { ExportService } from './export.service.js';
import { OnlinePaymentService } from './online-payment.service.js';
import { OpeningImportService } from './opening-import.service.js';
import { PaymentService } from './payment.service.js';
import { ReminderService } from './reminder.service.js';

const upload = (mb: number) => FileInterceptor('file', { limits: { fileSize: mb * 1024 * 1024 } });
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const collectQuery = z.object({ customerId: z.uuid().optional(), maintenanceId: z.uuid().optional(), faultId: z.uuid().optional() });
/** Cari başlangıç tarihi geri çekilirken eski işlere borç yazılmasına açık onay (denetim backend-para-07). */
const settingsPutQuery = z.object({ confirmBackfill: z.enum(['true', 'false']).optional() });
const searchQuery = z.object({ q: z.string().trim().max(100).optional() });
/**
 * İş emri borç durumu süzgeci. NONE (henüz borç yazılmamış) da kabul edilir: iş emri detayındaki kart iş emrinin kendi
 * durumuyla sorar; eskiden NONE 422 döndüğü için tekliften açılan iş emri "teklifi yok" görünüyordu (ofis-burak).
 * OPEN = PARTIAL + PENDING (varsayılan liste).
 */
const workOrderQuery = z.object({ status: z.enum(['NONE', 'PARTIAL', 'PENDING', 'DONE', 'OPEN']).optional() });
const movementQuery = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional(), limit: z.coerce.number().int().min(1).max(200).default(50), cursor: z.uuid().optional() });
const invoiceFileBody = z.object({ refColumn: z.string().trim().max(120).optional(), invoiceColumn: z.string().trim().max(120).optional() });

/** Cari (ofis): bakiye listesi, ekstre, hareketler, borç kaynakları, Açılış Fişi, BAYT aktarımı, hatırlatma, ayarlar. */
@Controller('account')
export class AccountController {
  constructor(
    private readonly account: AccountService,
    private readonly pdf: AccountPdfService,
    private readonly exports: ExportService,
    private readonly openings: OpeningImportService,
    private readonly reminders: ReminderService,
    private readonly settings: SettingsService,
  ) {}

  // ----- Bakiye, ekstre, hareketler

  @Get('customers')
  @RequirePermission('account.read')
  balances(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(balanceListSchema)) q: z.output<typeof balanceListSchema>) {
    return this.account.balances(auth, q);
  }

  @Get('customers/:id')
  @RequirePermission('account.read')
  summary(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.account.summary(auth, id);
  }

  /** Carinin açık (ödenmemiş kısmı olan) borçları, en eskiden yeniye; tahsilatı elle eşleştirirken kullanılır. */
  @Get('customers/:id/open-debits')
  @RequirePermission('account.read')
  openDebits(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.account.openDebits(auth, id);
  }

  @Get('customers/:id/statement')
  @RequirePermission('account.read')
  statement(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(statementQuerySchema)) q: z.output<typeof statementQuerySchema>) {
    return this.account.statement(auth, id, q.from, q.to);
  }

  @Get('customers/:id/statement.pdf')
  @RequirePermission('account.read')
  async statementPdf(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(statementQuerySchema)) q: z.output<typeof statementQuerySchema>, @Res() res: Response) {
    const r = await this.pdf.statement(auth.tenantId, id, q.from, q.to);
    sendPdf(res, r.buffer, r.filename);
  }

  @Post('customers/:id/opening')
  @RequirePermission('account.manage')
  opening(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(singleOpeningSchema)) body: z.output<typeof singleOpeningSchema>, @Req() req: AppRequest) {
    return this.account.singleOpening(auth, id, body, requestMeta(req).ip);
  }

  @Get('entries')
  @RequirePermission('account.read')
  entries(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(entryListSchema)) q: z.output<typeof entryListSchema>) {
    return this.account.listEntries(auth, q);
  }

  @Get('entries/:id')
  @RequirePermission('account.read')
  entry(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.account.getEntry(auth, id);
  }

  @Post('entries')
  @RequirePermission('account.manage')
  manual(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(manualEntrySchema)) body: z.output<typeof manualEntrySchema>, @Req() req: AppRequest) {
    return this.account.manual(auth, body, requestMeta(req).ip);
  }

  @Post('entries/:id/reverse')
  @RequirePermission('account.manage')
  reverse(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reverseSchema)) body: z.output<typeof reverseSchema>, @Req() req: AppRequest) {
    return this.account.reverse(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post('entries/:id/delete')
  @RequirePermission('account.manage')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(deleteRecordSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.account.deleteEntry(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post('entries/:id/restore')
  @RequirePermission('account.manage')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.account.restoreEntry(auth, id, requestMeta(req).ip);
  }

  // ----- Borç kaynakları

  @Get('missing-price')
  @RequirePermission('account.read')
  missingPrice(@CurrentAuth() auth: AuthContext) {
    return this.account.missingPrice(auth);
  }

  @Post('maintenance/:id/price')
  @RequirePermission('account.manage')
  maintenancePrice(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(maintenancePriceSchema)) body: z.output<typeof maintenancePriceSchema>, @Req() req: AppRequest) {
    return this.account.setMaintenancePrice(auth, id, body.price, requestMeta(req).ip);
  }

  /** Kırmızı etiketli asansörün borç bekleyen bakımları (hata 6). */
  @Get('red-label-holds')
  @RequirePermission('account.read')
  redLabelHolds(@CurrentAuth() auth: AuthContext) {
    return this.account.redLabelHolds(auth);
  }

  @Post('maintenance/:id/red-label')
  @RequirePermission('account.manage')
  redLabelDecision(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(redLabelDecisionSchema)) body: z.output<typeof redLabelDecisionSchema>, @Req() req: AppRequest) {
    return this.account.decideRedLabel(auth, id, body, requestMeta(req).ip);
  }

  @Get('repair-quotes')
  @RequirePermission('account.read')
  repairQuotes(@CurrentAuth() auth: AuthContext) {
    return this.account.repairQuotes(auth);
  }

  @Post('quotes/:id/work-done')
  @RequirePermission('account.manage')
  workDone(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(quoteWorkDoneSchema)) body: z.output<typeof quoteWorkDoneSchema>, @Req() req: AppRequest) {
    return this.account.quoteWorkDone(auth, id, body, requestMeta(req).ip);
  }

  @Get('work-orders')
  @RequirePermission('account.read')
  workOrders(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(workOrderQuery)) q: z.output<typeof workOrderQuery>) {
    return this.account.workOrderBilling(auth, q.status);
  }

  /** Tek iş emrinin borç özeti (iş emri detayındaki kart için; listeye ve 500 satır sınırına bağlı kalmaz). */
  @Get('work-orders/:id')
  @RequirePermission('account.read')
  workOrder(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.account.workOrderBillingOne(auth, id);
  }

  @Post('work-orders/:id/partial')
  @RequirePermission('account.manage')
  partial(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(workOrderPartialSchema)) body: z.output<typeof workOrderPartialSchema>, @Req() req: AppRequest) {
    return this.account.workOrderPartial(auth, id, body, requestMeta(req).ip);
  }

  /** Teslim edilmiş iş emrinde borç ters kaydedildiyse kalan tutarı elle yeniden yazar (backend-para-09). */
  @Post('work-orders/:id/charge-remaining')
  @RequirePermission('account.manage')
  chargeRemaining(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(workOrderChargeRemainingSchema)) body: z.output<typeof workOrderChargeRemainingSchema>, @Req() req: AppRequest) {
    return this.account.workOrderChargeRemaining(auth, id, body, requestMeta(req).ip);
  }

  // ----- BAYT aktarımı

  @Get('to-invoice')
  @RequirePermission('account.read')
  toInvoice(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(toInvoiceQuerySchema)) q: z.output<typeof toInvoiceQuerySchema>) {
    return this.exports.toInvoice(auth, q);
  }

  @Post('exports')
  @RequirePermission('account.export')
  createExport(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(exportCreateSchema)) body: z.output<typeof exportCreateSchema>, @Req() req: AppRequest) {
    return this.exports.create(auth, body, requestMeta(req).ip);
  }

  @Get('exports')
  @RequirePermission('account.export')
  listExports(@CurrentAuth() auth: AuthContext) {
    return this.exports.list(auth);
  }

  @Get('exports/:id/file')
  @RequirePermission('account.export')
  async exportFile(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.exports.file(auth, id);
    sendFile(res, f, f.name);
  }

  @Post('exports/:id/revert')
  @RequirePermission('account.export')
  revertExport(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reverseSchema)) body: z.output<typeof reverseSchema>, @Req() req: AppRequest) {
    return this.exports.revert(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post('entries/:id/invoice-no')
  @RequirePermission('account.export')
  invoiceNo(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(invoiceNoSchema)) body: z.output<typeof invoiceNoSchema>, @Req() req: AppRequest) {
    return this.exports.setInvoiceNo(auth, id, body.invoiceNo, requestMeta(req).ip);
  }

  @Post('invoice-numbers')
  @RequirePermission('account.export')
  invoiceNumbers(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(invoiceListSchema)) body: z.output<typeof invoiceListSchema>, @Req() req: AppRequest) {
    return this.exports.bulkInvoiceNo(auth, body.rows, requestMeta(req).ip);
  }

  @Post('invoice-numbers/file')
  @RequirePermission('account.export')
  @UseInterceptors(upload(5))
  invoiceNumbersFile(@CurrentAuth() auth: AuthContext, @UploadedFile() file: Upload | undefined, @Body() body: unknown, @Req() req: AppRequest) {
    const cols = new ZodPipe(invoiceFileBody).transform(body ?? {});
    return this.exports.bulkInvoiceFile(auth, file, cols, requestMeta(req).ip);
  }

  // ----- Açılış Fişi

  @Post('opening-imports')
  @RequirePermission('account.manage')
  @UseInterceptors(upload(6))
  uploadOpening(@CurrentAuth() auth: AuthContext, @UploadedFile() file: Upload | undefined, @Req() req: AppRequest) {
    return this.openings.upload(auth, file, requestMeta(req).ip);
  }

  @Get('opening-imports')
  @RequirePermission('account.manage')
  listOpenings(@CurrentAuth() auth: AuthContext) {
    return this.openings.list(auth);
  }

  @Get('opening-imports/:id')
  @RequirePermission('account.manage')
  getOpening(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.openings.get(auth, id);
  }

  @Post('opening-imports/:id/preview')
  @RequirePermission('account.manage')
  previewOpening(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(openingPreviewSchema)) body: z.output<typeof openingPreviewSchema>, @Req() req: AppRequest) {
    return this.openings.preview(auth, id, body.mapping, body.openingDate, requestMeta(req).ip);
  }

  @Post('opening-imports/:id/rows/:row')
  @RequirePermission('account.manage')
  setOpeningRow(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('row') row: string,
    @Body(new ZodPipe(openingRowSchema)) body: z.output<typeof openingRowSchema>,
    @Req() req: AppRequest,
  ) {
    const n = Number(row);
    if (!Number.isInteger(n) || n < 1) throw Errors.notFound();
    return this.openings.setRow(auth, id, n, body, requestMeta(req).ip);
  }

  @Post('opening-imports/:id/commit')
  @RequirePermission('account.manage')
  commitOpening(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.openings.commit(auth, id, requestMeta(req).ip);
  }

  // ----- Hatırlatma ve ayarlar

  @Post('reminders/preview')
  @RequirePermission('account.manage')
  @HttpCode(200)
  remindPreview(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(paymentReminderPreviewSchema)) body: z.output<typeof paymentReminderPreviewSchema>) {
    return this.reminders.preview(auth, body.customerIds);
  }

  @Post('reminders')
  @RequirePermission('account.manage')
  @HttpCode(200)
  remind(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(paymentReminderSchema)) body: z.output<typeof paymentReminderSchema>, @Req() req: AppRequest) {
    return this.reminders.send(auth, body.customerIds, body.confirm, requestMeta(req).ip, body.channels);
  }

  @Get('settings')
  @RequirePermission('account.read')
  getSettings(@CurrentAuth() auth: AuthContext) {
    return this.settings.accountSettings(auth.tenantId);
  }

  /** settings.manage veya account.manage (serviste denetlenir). */
  @Put('settings')
  async putSettings(
    @CurrentAuth() auth: AuthContext,
    @Body() raw: unknown,
    @Query(new ZodPipe(settingsPutQuery)) q: z.output<typeof settingsPutQuery>,
    @Req() req: AppRequest,
  ) {
    // Gönderilmeyen alan (IBAN, başlangıç tarihi…) kayıtlı değerini korur (backend-para-16).
    const body: z.output<typeof accountSettingsSchema> = await this.settings.merged(auth.tenantId, 'account', accountSettingsSchema, raw);
    return this.settings.updateAccountSettings(auth, body, requestMeta(req).ip, { confirmBackfill: q.confirmBackfill === 'true' });
  }
}

/** Tahsilat (ofis + saha). Teknisyen yalnızca kendi tahsilatlarını ve kendi kasasını görür. */
@Controller('payments')
export class PaymentController {
  constructor(
    private readonly payments: PaymentService,
    private readonly online: OnlinePaymentService,
    private readonly pdf: AccountPdfService,
  ) {}

  private assertAny(auth: AuthContext, ...perms: string[]) {
    if (!perms.some((p) => auth.permissions.has(p))) throw Errors.forbidden();
  }

  /** payment.read: tüm tahsilatlar; yalnızca payment.collect: kendi aldıkları. */
  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(paymentListSchema)) q: z.output<typeof paymentListSchema>) {
    this.assertAny(auth, 'payment.read', 'payment.collect');
    return this.payments.list(auth, q);
  }

  /** Liste üstündeki özet sayılar; kapsam listeyle aynı (gorsel-13). */
  @Get('summary')
  summary(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(paymentListSchema)) q: z.output<typeof paymentListSchema>) {
    this.assertAny(auth, 'payment.read', 'payment.collect');
    return this.payments.summary(auth, q);
  }

  @Post()
  @AllowOutdatedApp()
  @RequirePermission('payment.collect')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(paymentCreateSchema)) body: z.output<typeof paymentCreateSchema>, @Req() req: AppRequest) {
    return this.payments.create(auth, body, requestMeta(req).ip);
  }

  @Get('mine')
  @RequirePermission('payment.collect')
  mine(@CurrentAuth() auth: AuthContext) {
    return this.payments.mine(auth);
  }

  @Get('collect-context')
  @RequirePermission('payment.collect')
  context(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(collectQuery)) q: z.output<typeof collectQuery>) {
    return this.payments.collectContext(auth, q);
  }

  @Get('field-customers')
  @RequirePermission('payment.collect')
  fieldCustomers(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(searchQuery)) q: z.output<typeof searchQuery>) {
    return this.payments.fieldCustomers(auth, q.q);
  }

  @Get('online-settings')
  @RequirePermission('payment.settings')
  onlineSettings(@CurrentAuth() auth: AuthContext) {
    return this.online.settingsView(auth.tenantId);
  }

  @Put('online-settings')
  @RequirePermission('payment.settings')
  async putOnlineSettings(@CurrentAuth() auth: AuthContext, @Body() raw: unknown, @Req() req: AppRequest) {
    const body = await this.online.mergedSettings(auth.tenantId, raw);
    return this.online.updateSettings(auth, body, requestMeta(req).ip);
  }

  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    this.assertAny(auth, 'payment.read', 'payment.collect');
    return this.payments.get(auth, id);
  }

  @Get(':id/receipt.pdf')
  async receipt(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    this.assertAny(auth, 'payment.read', 'payment.collect');
    await this.payments.get(auth, id); // kapsam: teknisyen yalnızca kendi tahsilatı
    const r = await this.pdf.receipt(auth.tenantId, { id });
    sendPdf(res, r.buffer, r.filename);
  }

  @Post(':id/reverse')
  @RequirePermission('payment.manage')
  reverse(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reverseSchema)) body: z.output<typeof reverseSchema>, @Req() req: AppRequest) {
    return this.payments.reverse(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post(':id/delete')
  @RequirePermission('payment.manage')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(deleteRecordSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.payments.delete(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post(':id/restore')
  @RequirePermission('payment.manage')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.payments.restore(auth, id, requestMeta(req).ip);
  }

  @Post(':id/files')
  @UseInterceptors(upload(11))
  addFile(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Upload | undefined, @Req() req: AppRequest) {
    this.assertAny(auth, 'payment.manage', 'payment.collect');
    return this.payments.addFile(auth, id, file, requestMeta(req).ip);
  }

  @Get(':id/files/:fileId')
  async file(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Res() res: Response) {
    this.assertAny(auth, 'payment.read', 'payment.collect');
    sendFile(res, await this.payments.file(auth, id, fileId));
  }
}

/** Kasa/banka/personel kasası hesapları, hareketler, virman, teslim alma. */
@Controller('cash-accounts')
export class CashAccountController {
  constructor(private readonly payments: PaymentService) {}

  @Get()
  @RequirePermission('payment.read')
  list(@CurrentAuth() auth: AuthContext) {
    return this.payments.accounts(auth);
  }

  @Post()
  @RequirePermission('payment.manage')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(cashAccountCreateSchema)) body: z.output<typeof cashAccountCreateSchema>, @Req() req: AppRequest) {
    return this.payments.createAccount(auth, body, requestMeta(req).ip);
  }

  @Post('transfer')
  @RequirePermission('payment.manage')
  transfer(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(cashTransferSchema)) body: z.output<typeof cashTransferSchema>, @Req() req: AppRequest) {
    return this.payments.transfer(auth, body, requestMeta(req).ip);
  }

  @Post('handover')
  @RequirePermission('payment.manage')
  handover(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(handoverSchema)) body: z.output<typeof handoverSchema>, @Req() req: AppRequest) {
    return this.payments.handover(auth, body, requestMeta(req).ip);
  }

  @Patch(':id')
  @RequirePermission('payment.manage')
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(cashAccountUpdateSchema)) body: z.output<typeof cashAccountUpdateSchema>, @Req() req: AppRequest) {
    return this.payments.updateAccount(auth, id, body, requestMeta(req).ip);
  }

  @Get(':id/movements')
  @RequirePermission('payment.read')
  movements(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(movementQuery)) q: z.output<typeof movementQuery>) {
    return this.payments.movements(auth, id, q);
  }
}

@Controller('cheques')
export class ChequeController {
  constructor(private readonly payments: PaymentService) {}

  @Get()
  @RequirePermission('payment.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(chequeListSchema)) q: z.output<typeof chequeListSchema>) {
    return this.payments.cheques(auth, q);
  }

  @Post(':id/status')
  @RequirePermission('payment.manage')
  status(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(chequeStatusSchema)) body: z.output<typeof chequeStatusSchema>, @Req() req: AppRequest) {
    return this.payments.chequeStatus(auth, id, body, requestMeta(req).ip);
  }
}

/** Portal cari ekranı (bina/cari yöneticisi; sakin ve görevli bina ayarı açıksa ödemesiz). */
@Controller('portal/account')
export class PortalAccountController {
  constructor(
    private readonly portal: AccountPortalService,
    private readonly online: OnlinePaymentService,
    private readonly pdf: AccountPdfService,
  ) {}

  @Get()
  @RequirePermission('portal.read')
  home(@CurrentAuth() auth: AuthContext) {
    return this.portal.home(auth);
  }

  @Post('pay')
  @RequirePermission('portal.pay')
  @Throttle({ default: { limit: limit(10), ttl: 60_000 } })
  pay(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(portalPaySchema)) body: z.output<typeof portalPaySchema>, @Req() req: AppRequest) {
    return this.portal.pay(auth, body.customerId, body.amount, requestMeta(req).ip);
  }

  @Get('online/:id')
  @RequirePermission('portal.pay')
  onlineStatus(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.online.status(auth, id);
  }

  @Get('payments/:id/receipt.pdf')
  @RequirePermission('portal.account')
  async receipt(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    await this.portal.assertReceipt(auth, id);
    const r = await this.pdf.receipt(auth.tenantId, { id });
    sendPdf(res, r.buffer, r.filename);
  }

  @Get(':customerId/statement')
  @RequirePermission('portal.account')
  statement(@CurrentAuth() auth: AuthContext, @Param('customerId', ParseUUIDPipe) customerId: string, @Query(new ZodPipe(statementQuerySchema)) q: z.output<typeof statementQuerySchema>) {
    return this.portal.statement(auth, customerId, q.from, q.to);
  }

  @Get(':customerId/statement.pdf')
  @RequirePermission('portal.account')
  async statementPdf(@CurrentAuth() auth: AuthContext, @Param('customerId', ParseUUIDPipe) customerId: string, @Query(new ZodPipe(statementQuerySchema)) q: z.output<typeof statementQuerySchema>, @Res() res: Response) {
    await this.portal.assertFull(auth, customerId);
    const r = await this.pdf.statement(auth.tenantId, customerId, q.from, q.to);
    sendPdf(res, r.buffer, r.filename);
  }

  @Get(':customerId/payments')
  @RequirePermission('portal.account')
  payments(@CurrentAuth() auth: AuthContext, @Param('customerId', ParseUUIDPipe) customerId: string) {
    return this.portal.payments(auth, customerId);
  }
}

/**
 * Ödeme sağlayıcısının tarayıcı üzerinden geri dönüşü (oturumsuz, CSRF muaf). Gövdeye güvenilmez; sonuç sunucudan
 * sağlayıcıya sorulur. Kullanıcı portal ekranına yönlendirilir.
 */
@Controller('public/payments')
export class PublicPaymentController {
  constructor(private readonly online: OnlinePaymentService) {}

  @Public()
  @Throttle({ default: { limit: limit(30), ttl: 60_000 } })
  @Post('callback/:key')
  async callback(@CurrentTenant() tenant: TenantContext, @Param('key') key: string, @Body() body: unknown, @Res() res: Response) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) throw Errors.notFound();
    const token = body && typeof body === 'object' && typeof (body as Record<string, unknown>).token === 'string' ? ((body as Record<string, unknown>).token as string).slice(0, 200) : undefined;
    const r = await this.online.callback(tenant.id, key, token);
    res.redirect(302, r.redirect);
  }
}
