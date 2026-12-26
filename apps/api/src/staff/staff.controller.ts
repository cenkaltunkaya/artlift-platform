import { Body, Controller, Get, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { sendFile, sendPdf } from '../common/send-file.js';
import { z } from 'zod';
import {
  advanceApproveSchema,
  approvalBulkSchema,
  advanceCreateSchema,
  advanceDeductionSchema,
  advanceListSchema,
  advancePaySchema,
  assetAssignSchema,
  assetCreateSchema,
  assetListSchema,
  assetReturnSchema,
  assetSignSchema,
  assetUpdateSchema,
  attendanceCorrectionRequestSchema,
  attendanceCorrectSchema,
  attendanceEventSchema,
  attendanceManualSchema,
  expenseCreateSchema,
  expenseDecisionSchema,
  expenseListSchema,
  leaveApproveSchema,
  leaveCancelSchema,
  leaveLedgerEntrySchema,
  leaveListSchema,
  leavePreviewSchema,
  leaveRejectSchema,
  leaveRequestSchema,
  leaveShortenSchema,
  monthQuerySchema,
  performanceQuerySchema,
  performanceRecordsSchema,
  periodOf,
  staffArchiveSchema,
  staffDocumentSchema,
  staffDocumentUpdateSchema,
  staffLedgerEntrySchema,
  staffLedgerReverseSchema,
  staffOffsetSchema,
  staffProfileSchema,
  staffWorkHoursSchema,
  staffReimburseSchema,
  staffRepaySchema,
  timesheetLockSchema,
  timesheetQuerySchema,
  deleteRecordSchema,
} from '@artlift/shared';
import { AppError } from '../common/errors.js';
import type { UploadedFile } from '../common/images.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext, AllowOutdatedApp } from '../common/request.js';
import { FILE_MAX_BYTES, PHOTO_MAX } from '../field/uploads.js';
import { assertCompanyUser } from './common.js';
import { StaffService } from './staff.service.js';
import { LeaveService } from './leave.service.js';
import { AttendanceService } from './attendance.service.js';
import { StaffAccountService } from './staff-account.service.js';
import { ExpenseService } from './expense.service.js';
import { AssetService } from './asset.service.js';
import { PerformanceService } from './performance.service.js';
import { ApprovalBulkService } from './approval-bulk.service.js';

/**
 * Aşama 12 — personel uç noktaları. Yetki: dekoratördeki izin anahtarı (hepsi gerekli) + serviste "kendisi veya
 * yetkili" denetimi (başkasının kaydında 404). Dekoratörsüz uçlar müşteri tarafı kullanıcıya kapalıdır (403).
 */

const upload = FileFieldsInterceptor(
  [
    { name: 'photos', maxCount: PHOTO_MAX },
    { name: 'signature', maxCount: 1 },
  ],
  { limits: { fileSize: FILE_MAX_BYTES + 1, files: PHOTO_MAX + 1 } },
);
type Files = { photos?: UploadedFile[]; signature?: UploadedFile[] } | undefined;

/** Çok parçalı gövdedeki "data" alanı (JSON metni) şemayla doğrulanır. */
function parseData<S extends z.ZodType>(schema: S, body: { data?: string } | undefined): z.output<S> {
  let raw: unknown;
  try {
    raw = JSON.parse(body?.data ?? '{}');
  } catch {
    throw new AppError(HttpStatus.BAD_REQUEST, 'BAD_REQUEST');
  }
  return new ZodPipe(schema).transform(raw) as z.output<S>;
}

const photosOf = (files: Files) => (files?.photos ?? []).map((f) => ({ ...f, fieldname: 'photos' }));
const signatureOf = (files: Files) => files?.signature?.[0];

const staffListQuery = z.object({ archived: z.enum(['true', 'false']).optional().transform((v) => v === 'true') });
const dayQuery = z.object({ userId: z.uuid(), date: z.iso.date() });
const assignmentListQuery = z.object({ userId: z.uuid().optional(), open: z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true')) });
const optionalMonthQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'errors.invalid_period').optional() });

// ---------- Personel kartı, belgeler, ayrılış ----------

@Controller('staff')
export class StaffController {
  constructor(
    private readonly staff: StaffService,
    private readonly bulk: ApprovalBulkService,
  ) {}

  @Get()
  @RequirePermission('staff.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(staffListQuery)) q: z.output<typeof staffListQuery>) {
    return this.staff.list(auth, q);
  }

  /** Ofisin "Onay bekleyenler" listesi (kişinin yetkisine göre süzülür). */
  @Get('approvals')
  approvals(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.staff.approvals(auth);
  }

  /**
   * Onaylar: satırdan veya seçip toplu onay (izin, avans, harcama, tahmini çıkış). Her kalem kendi türünün izniyle
   * serviste denetlenir; hiçbir onay izni yoksa 403. Kendi talebi atlanır (SELF_APPROVAL_FORBIDDEN).
   */
  @Post('approvals/bulk')
  approveBulk(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(approvalBulkSchema)) body: z.output<typeof approvalBulkSchema>, @Req() req: AppRequest) {
    return this.bulk.approve(auth, body, requestMeta(req).ip);
  }

  /** Kendisi veya staff.read; başkası 404. */
  @Get(':userId')
  get(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string) {
    assertCompanyUser(auth);
    return this.staff.get(auth, userId);
  }

  @Put(':userId/profile')
  @RequirePermission('staff.manage')
  profile(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Body(new ZodPipe(staffProfileSchema)) body: z.output<typeof staffProfileSchema>, @Req() req: AppRequest) {
    return this.staff.upsertProfile(auth, userId, body, requestMeta(req).ip);
  }

  /** Kişiye özel mesai saati; ikisi boş = firmanın saatleri. */
  @Put(':userId/work-hours')
  @RequirePermission('staff.manage')
  workHours(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Body(new ZodPipe(staffWorkHoursSchema)) body: z.output<typeof staffWorkHoursSchema>, @Req() req: AppRequest) {
    return this.staff.setWorkHours(auth, userId, body, requestMeta(req).ip);
  }

  @Get(':userId/offboarding')
  @RequirePermission('staff.manage')
  offboarding(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.staff.offboarding(auth, userId);
  }

  @Post(':userId/archive')
  @RequirePermission('staff.manage', 'user.archive')
  archive(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Body(new ZodPipe(staffArchiveSchema)) body: z.output<typeof staffArchiveSchema>, @Req() req: AppRequest) {
    return this.staff.archive(auth, userId, body, requestMeta(req).ip);
  }

  @Get(':userId/documents')
  documents(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string) {
    assertCompanyUser(auth);
    return this.staff.documents(auth, userId);
  }

  /** Çok parçalı: "data" (JSON) + "photos" (en fazla 3). */
  @Post(':userId/documents')
  @RequirePermission('staff.manage')
  @UseInterceptors(upload)
  addDocument(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: { data?: string }, @UploadedFiles() files: Files, @Req() req: AppRequest) {
    return this.staff.addDocument(auth, userId, parseData(staffDocumentSchema, body), photosOf(files), requestMeta(req).ip);
  }
}

@Controller('staff-documents')
export class StaffDocumentController {
  constructor(private readonly staff: StaffService) {}

  @Patch(':id')
  @RequirePermission('staff.manage')
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(staffDocumentUpdateSchema)) body: z.output<typeof staffDocumentUpdateSchema>, @Req() req: AppRequest) {
    return this.staff.updateDocument(auth, id, body, requestMeta(req).ip);
  }

  @Get(':id/files/:fileId')
  async file(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Res() res: Response) {
    assertCompanyUser(auth);
    sendFile(res, await this.staff.documentFile(auth, id, fileId));
  }
}

// ---------- İzin ----------

@Controller('leave')
export class LeaveController {
  constructor(private readonly leave: LeaveService) {}

  /** Düşülecek gün, kalan bakiye ve uyarılar (gönderilmeden önce). */
  @Post('preview')
  @RequirePermission('leave.request')
  preview(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(leavePreviewSchema)) body: z.output<typeof leavePreviewSchema>) {
    return this.leave.preview(auth, body);
  }

  @Post()
  @RequirePermission('leave.request')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(leaveRequestSchema)) body: z.output<typeof leaveRequestSchema>, @Req() req: AppRequest) {
    return this.leave.create(auth, body, requestMeta(req).ip);
  }

  /** leave.read/approve: herkesinki; diğerleri yalnızca kendi talepleri. */
  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(leaveListSchema)) q: z.output<typeof leaveListSchema>) {
    assertCompanyUser(auth);
    return this.leave.list(auth, q);
  }

  @Get('calendar')
  @RequirePermission('leave.read')
  calendar(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(monthQuerySchema)) q: z.output<typeof monthQuerySchema>) {
    return this.leave.calendar(auth, q.month);
  }

  @Get('balance/:userId')
  balance(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string) {
    assertCompanyUser(auth);
    return this.leave.balance(auth, userId);
  }

  /** Açılış bakiyesi / düzeltme (staff.manage; satır silinmez). */
  @Post('ledger/:userId')
  @RequirePermission('staff.manage')
  ledger(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Body(new ZodPipe(leaveLedgerEntrySchema)) body: z.output<typeof leaveLedgerEntrySchema>, @Req() req: AppRequest) {
    return this.leave.addLedgerEntry(auth, userId, body, requestMeta(req).ip);
  }

  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    assertCompanyUser(auth);
    return this.leave.get(auth, id);
  }

  @Post(':id/approve')
  @RequirePermission('leave.approve')
  approve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(leaveApproveSchema)) body: z.output<typeof leaveApproveSchema>, @Req() req: AppRequest) {
    return this.leave.approve(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/reject')
  @RequirePermission('leave.approve')
  reject(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(leaveRejectSchema)) body: z.output<typeof leaveRejectSchema>, @Req() req: AppRequest) {
    return this.leave.reject(auth, id, body.note, requestMeta(req).ip);
  }

  /** Bekleyen talebi sahibi geri çeker; onaylıyı yalnızca leave.approve (gerekçeli) iptal eder. */
  @Post(':id/cancel')
  cancel(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(leaveCancelSchema)) body: z.output<typeof leaveCancelSchema>, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.leave.cancel(auth, id, body.reason, requestMeta(req).ip);
  }

  /** Erken dönüş: bitiş tarihi kısaltılır, artan gün iade edilir. */
  @Post(':id/shorten')
  @RequirePermission('leave.approve')
  shorten(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(leaveShortenSchema)) body: z.output<typeof leaveShortenSchema>, @Req() req: AppRequest) {
    return this.leave.shorten(auth, id, body, requestMeta(req).ip);
  }
}

// ---------- Mesai ----------

@Controller('attendance')
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  /** "Günü başlat / Günü bitir" (konum yalnızca bu an; çevrimdışı tekrar clientId ile güvenli). */
@AllowOutdatedApp()
  @Post('events')
  @RequirePermission('attendance.record')
  record(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(attendanceEventSchema)) body: z.output<typeof attendanceEventSchema>, @Req() req: AppRequest) {
    return this.attendance.record(auth, body, requestMeta(req).ip);
  }

  @Get('today')
  @RequirePermission('attendance.record')
  today(@CurrentAuth() auth: AuthContext) {
    return this.attendance.today(auth);
  }

  @Get('day')
  day(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(dayQuery)) q: z.output<typeof dayQuery>) {
    assertCompanyUser(auth);
    return this.attendance.day(auth, q.userId, q.date);
  }

  @Post('events/:id/correct')
  @RequirePermission('attendance.manage')
  correct(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(attendanceCorrectSchema)) body: z.output<typeof attendanceCorrectSchema>, @Req() req: AppRequest) {
    return this.attendance.correct(auth, id, body, requestMeta(req).ip);
  }

  /** Eksik giriş/çıkışı ofis ekler (gerekçeli). */
  @Post('manual')
  @RequirePermission('attendance.manage')
  manual(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(attendanceManualSchema)) body: z.output<typeof attendanceManualSchema>, @Req() req: AppRequest) {
    return this.attendance.manual(auth, body, requestMeta(req).ip);
  }

  /** Gece tahmin edilen çıkışı onaylama. */
  @Post('events/:id/approve')
  @RequirePermission('attendance.manage')
  approve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.attendance.approve(auth, id, requestMeta(req).ip);
  }

  /** Personelin "saatim yanlış" düzeltme isteği (ofise bildirim). */
  @Post('correction-requests')
  @RequirePermission('attendance.record')
  correctionRequest(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(attendanceCorrectionRequestSchema)) body: z.output<typeof attendanceCorrectionRequestSchema>, @Req() req: AppRequest) {
    return this.attendance.requestCorrection(auth, body, requestMeta(req).ip);
  }

  /** Aylık puantaj (kendisi veya attendance.read). */
  @Get('timesheet')
  timesheet(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(timesheetQuerySchema)) q: z.output<typeof timesheetQuerySchema>) {
    assertCompanyUser(auth);
    return this.attendance.timesheet(auth, q.month, q.userId ?? auth.userId);
  }

  @Get('summary')
  @RequirePermission('attendance.read')
  summary(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(monthQuerySchema)) q: z.output<typeof monthQuerySchema>) {
    return this.attendance.summary(auth, q.month);
  }

  /** Ana sayfa "Mesai takip": bugün kim mesaide, kim başlatmadı. */
  @Get('board')
  @RequirePermission('attendance.read')
  board(@CurrentAuth() auth: AuthContext) {
    return this.attendance.board(auth);
  }

  /** Bitmiş ayı kilitler (anlık görüntü; sonra düzeltme yapılamaz). */
  @Post('lock')
  @RequirePermission('attendance.manage')
  lock(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(timesheetLockSchema)) body: z.output<typeof timesheetLockSchema>, @Req() req: AppRequest) {
    return this.attendance.lock(auth, body.month, body.userIds, requestMeta(req).ip);
  }
}

// ---------- Avans ----------

@Controller('advances')
export class AdvanceController {
  constructor(private readonly accounts: StaffAccountService) {}

  @Post()
  @RequirePermission('advance.request')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(advanceCreateSchema)) body: z.output<typeof advanceCreateSchema>, @Req() req: AppRequest) {
    return this.accounts.create(auth, body, requestMeta(req).ip);
  }

  /** advance.manage: herkesinki; diğerleri yalnızca kendi avansları. */
  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(advanceListSchema)) q: z.output<typeof advanceListSchema>) {
    assertCompanyUser(auth);
    return this.accounts.list(auth, q);
  }

  /** Ayın kesinti listesi (bordroya elle işlenir). */
  @Get('deductions')
  @RequirePermission('advance.manage')
  deductions(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(monthQuerySchema)) q: z.output<typeof monthQuerySchema>) {
    return this.accounts.deductions(auth, q.month);
  }

  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    assertCompanyUser(auth);
    return this.accounts.get(auth, id);
  }

  @Post(':id/approve')
  @RequirePermission('advance.manage')
  approve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(advanceApproveSchema)) body: z.output<typeof advanceApproveSchema>, @Req() req: AppRequest) {
    return this.accounts.approve(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/reject')
  @RequirePermission('advance.manage')
  reject(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(expenseDecisionSchema)) body: z.output<typeof expenseDecisionSchema>, @Req() req: AppRequest) {
    return this.accounts.reject(auth, id, body.note, requestMeta(req).ip);
  }

  /** Bekleyen talebi sahibi geri çeker. */
  @Post(':id/cancel')
  cancel(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.accounts.cancel(auth, id, requestMeta(req).ip);
  }

  /** "Sil": izin serviste (geri çekme ile aynı: kendi talebi ya da advance.manage). */
  @Post(':id/delete')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(deleteRecordSchema)) body: z.output<typeof deleteRecordSchema>, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.accounts.delete(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post(':id/restore')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.accounts.restore(auth, id, requestMeta(req).ip);
  }

  /** Ödeme: seçilen firma kasası/bankasından çıkış (personel kasasından değil). */
  @Post(':id/pay')
  @RequirePermission('advance.manage')
  pay(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(advancePaySchema)) body: z.output<typeof advancePaySchema>, @Req() req: AppRequest) {
    return this.accounts.pay(auth, id, body, requestMeta(req).ip);
  }

  /** Ödemeyi geri al (gerekçeli; backend-para-14): para kasaya döner, avans yeniden "onaylandı" olur. */
  @Post(':id/unpay')
  @RequirePermission('advance.manage')
  unpay(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(staffLedgerReverseSchema)) body: z.output<typeof staffLedgerReverseSchema>, @Req() req: AppRequest) {
    return this.accounts.unpay(auth, id, body.reason, requestMeta(req).ip);
  }

  /** "Kesildi" işareti (ay başına bir kez). */
  @Post(':id/deduct')
  @RequirePermission('advance.manage')
  deduct(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(advanceDeductionSchema)) body: z.output<typeof advanceDeductionSchema>, @Req() req: AppRequest) {
    return this.accounts.deduct(auth, id, body, requestMeta(req).ip);
  }
}

// ---------- Personel hesabı ----------

@Controller('staff-accounts')
export class StaffAccountController {
  constructor(private readonly accounts: StaffAccountService) {}

  @Get()
  @RequirePermission('advance.manage')
  list(@CurrentAuth() auth: AuthContext) {
    return this.accounts.accounts(auth);
  }

  /** Kendisi, advance.manage veya expense.approve. */
  @Get(':userId')
  get(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string) {
    assertCompanyUser(auth);
    return this.accounts.account(auth, userId);
  }

  /** Firmanın personele borcunu öder (personelin cebinden harcaması). */
  @Post(':userId/reimburse')
  @RequirePermission('advance.manage')
  reimburse(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Body(new ZodPipe(staffReimburseSchema)) body: z.output<typeof staffReimburseSchema>, @Req() req: AppRequest) {
    return this.accounts.reimburse(auth, userId, body, requestMeta(req).ip);
  }

  /** Personel avans borcunu nakit geri öder. */
  @Post(':userId/repay')
  @RequirePermission('advance.manage')
  repay(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Body(new ZodPipe(staffRepaySchema)) body: z.output<typeof staffRepaySchema>, @Req() req: AppRequest) {
    return this.accounts.repay(auth, userId, body, requestMeta(req).ip);
  }

  /** Firmanın personele borcunu avans borcundan mahsup. */
  @Post(':userId/offset')
  @RequirePermission('advance.manage')
  offset(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Body(new ZodPipe(staffOffsetSchema)) body: z.output<typeof staffOffsetSchema>, @Req() req: AppRequest) {
    return this.accounts.offset(auth, userId, body, requestMeta(req).ip);
  }

  /** Hasar bedeli / düzeltme satırı (gerekçeli). */
  @Post(':userId/entries')
  @RequirePermission('advance.manage')
  entry(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Body(new ZodPipe(staffLedgerEntrySchema)) body: z.output<typeof staffLedgerEntrySchema>, @Req() req: AppRequest) {
    return this.accounts.addEntry(auth, userId, body, requestMeta(req).ip);
  }
}

@Controller('staff-ledger')
export class StaffLedgerController {
  constructor(private readonly accounts: StaffAccountService) {}

  /** Ters kayıt (satır silinmez). */
  @Post(':id/reverse')
  @RequirePermission('advance.manage')
  reverse(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(staffLedgerReverseSchema)) body: z.output<typeof staffLedgerReverseSchema>, @Req() req: AppRequest) {
    return this.accounts.reverse(auth, id, body.reason, requestMeta(req).ip);
  }
}

// ---------- Harcama ----------

@Controller('expenses')
export class ExpenseController {
  constructor(private readonly expenses: ExpenseService) {}

  /** Çok parçalı: "data" (JSON, clientId zorunlu) + "photos" (fiş; en fazla 3). İzin serviste: expense.submit/approve. */
  @Post()
  @AllowOutdatedApp()
  @UseInterceptors(upload)
  create(@CurrentAuth() auth: AuthContext, @Body() body: { data?: string }, @UploadedFiles() files: Files, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.expenses.create(auth, parseData(expenseCreateSchema, body), photosOf(files), requestMeta(req).ip);
  }

  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(expenseListSchema)) q: z.output<typeof expenseListSchema>) {
    assertCompanyUser(auth);
    return this.expenses.list(auth, q);
  }

  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    assertCompanyUser(auth);
    return this.expenses.get(auth, id);
  }

  @Post(':id/approve')
  @RequirePermission('expense.approve')
  approve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(expenseDecisionSchema)) body: z.output<typeof expenseDecisionSchema>, @Req() req: AppRequest) {
    return this.expenses.approve(auth, id, body.note, requestMeta(req).ip);
  }

  @Post(':id/reject')
  @RequirePermission('expense.approve')
  reject(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(expenseDecisionSchema)) body: z.output<typeof expenseDecisionSchema>, @Req() req: AppRequest) {
    return this.expenses.reject(auth, id, body.note, requestMeta(req).ip);
  }

  /** Onayı geri al (gerekçeli; backend-para-14): kasa ve personel hesabı etkisi ters kayıtla kapanır. */
  @Post(':id/unapprove')
  @RequirePermission('expense.approve')
  unapprove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(staffLedgerReverseSchema)) body: z.output<typeof staffLedgerReverseSchema>, @Req() req: AppRequest) {
    return this.expenses.unapprove(auth, id, body.reason, requestMeta(req).ip);
  }

  /** "Sil": izin ret ile aynı (expense.approve). */
  @Post(':id/delete')
  @RequirePermission('expense.approve')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(deleteRecordSchema)) body: z.output<typeof deleteRecordSchema>, @Req() req: AppRequest) {
    return this.expenses.delete(auth, id, body.reason, requestMeta(req).ip);
  }

  @Post(':id/restore')
  @RequirePermission('expense.approve')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.expenses.restore(auth, id, requestMeta(req).ip);
  }

  @Get(':id/files/:fileId')
  async file(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Res() res: Response) {
    assertCompanyUser(auth);
    sendFile(res, await this.expenses.file(auth, id, fileId));
  }
}

// ---------- Demirbaş ve zimmet ----------

@Controller('assets')
export class AssetController {
  constructor(private readonly assets: AssetService) {}

  /** Değer (purchasePrice) yalnızca asset.manage ile döner. */
  @Get()
  @RequirePermission('asset.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(assetListSchema)) q: z.output<typeof assetListSchema>) {
    return this.assets.list(auth, q);
  }

  @Post()
  @RequirePermission('asset.manage')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(assetCreateSchema)) body: z.output<typeof assetCreateSchema>, @Req() req: AppRequest) {
    return this.assets.create(auth, body, requestMeta(req).ip);
  }

  @Get(':id')
  @RequirePermission('asset.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.get(auth, id);
  }

  @Patch(':id')
  @RequirePermission('asset.manage')
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(assetUpdateSchema)) body: z.output<typeof assetUpdateSchema>, @Req() req: AppRequest) {
    return this.assets.update(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/photos')
  @RequirePermission('asset.manage')
  @UseInterceptors(upload)
  photos(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @UploadedFiles() files: Files, @Req() req: AppRequest) {
    return this.assets.addPhotos(auth, id, photosOf(files), requestMeta(req).ip);
  }

  /** Teslim (zimmet açma). Çok parçalı: "data" (JSON) + "photos" + isteğe bağlı "signature". */
  @Post(':id/assign')
  @RequirePermission('asset.manage')
  @UseInterceptors(upload)
  assign(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: { data?: string }, @UploadedFiles() files: Files, @Req() req: AppRequest) {
    return this.assets.assign(auth, id, parseData(assetAssignSchema, body), photosOf(files), signatureOf(files), requestMeta(req).ip);
  }

  /** Demirbaşın fotoğrafı veya zimmet fotoğrafı/imzası (zimmetlinin kendisi yalnızca kendi zimmetininkiler). */
  @Get(':id/files/:fileId')
  async file(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Res() res: Response) {
    assertCompanyUser(auth);
    sendFile(res, await this.assets.file(auth, id, fileId));
  }
}

@Controller('asset-assignments')
export class AssetAssignmentController {
  constructor(private readonly assets: AssetService) {}

  @Get()
  @RequirePermission('asset.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(assignmentListQuery)) q: z.output<typeof assignmentListQuery>) {
    return this.assets.assignments(auth, q);
  }

  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    assertCompanyUser(auth);
    return this.assets.assignment(auth, id);
  }

  /** "Teslim aldım" + imza (zimmetlinin kendisi veya asset.manage). Çok parçalı: "data" + "signature". */
@AllowOutdatedApp()
  @Post(':id/sign')
  @UseInterceptors(upload)
  sign(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: { data?: string }, @UploadedFiles() files: Files, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.assets.sign(auth, id, parseData(assetSignSchema, body), signatureOf(files), requestMeta(req).ip);
  }

  /** İade. Çok parçalı: "data" + "photos" + "signature" (yoksa gerekçe). */
  @Post(':id/return')
  @RequirePermission('asset.manage')
  @UseInterceptors(upload)
  giveBack(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: { data?: string }, @UploadedFiles() files: Files, @Req() req: AppRequest) {
    return this.assets.return(auth, id, parseData(assetReturnSchema, body), photosOf(files), signatureOf(files), requestMeta(req).ip);
  }

  /** Zimmet tutanağı PDF (imzalı zimmetler; değer içermez). */
  @Get(':id/pdf')
  async pdf(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    assertCompanyUser(auth);
    const { buffer, filename } = await this.assets.pdf(auth, id);
    sendPdf(res, buffer, filename);
  }
}

// ---------- Performans ----------

@Controller('performance')
export class PerformanceController {
  constructor(private readonly performance: PerformanceService) {}

  @Get()
  @RequirePermission('performance.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(performanceQuerySchema)) q: z.output<typeof performanceQuerySchema>) {
    return this.performance.list(auth, q.period, q.month);
  }

  /** performance.read veya (kendisi + performance.read_own); aksi 404. */
  @Get(':userId')
  user(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Query(new ZodPipe(performanceQuerySchema)) q: z.output<typeof performanceQuerySchema>) {
    assertCompanyUser(auth);
    return this.performance.user(auth, userId, q.period, q.month);
  }

  /** Bir ölçütün kayıt listesi (sayılar kayıtlara dokunarak doğrulanır). */
  @Get(':userId/records')
  records(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Query(new ZodPipe(performanceRecordsSchema)) q: z.output<typeof performanceRecordsSchema>) {
    assertCompanyUser(auth);
    return this.performance.records(auth, userId, q.period, q.month, q.metric);
  }
}

// ---------- Kendi verim (teknisyen telefon ekranları) ----------

@Controller('me')
export class MeStaffController {
  constructor(
    private readonly staff: StaffService,
    private readonly leave: LeaveService,
    private readonly attendance: AttendanceService,
    private readonly accounts: StaffAccountService,
    private readonly assets: AssetService,
    private readonly performance: PerformanceService,
  ) {}

  @Get('leave')
  myLeave(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.leave.mine(auth);
  }

  @Get('assets')
  myAssets(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.assets.mine(auth);
  }

  @Get('documents')
  myDocuments(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.staff.documents(auth, auth.userId);
  }

  @Get('account')
  myAccount(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.accounts.account(auth, auth.userId);
  }

  @Get('timesheet')
  myTimesheet(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(optionalMonthQuery)) q: z.output<typeof optionalMonthQuery>) {
    assertCompanyUser(auth);
    return this.attendance.timesheet(auth, q.month ?? periodOf(new Date()), auth.userId);
  }

  /** Kendi sayıları + firma ortalaması (isimsiz); başka personelin sayısı dönmez. */
  @Get('performance')
  myPerformance(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(performanceQuerySchema)) q: z.output<typeof performanceQuerySchema>) {
    assertCompanyUser(auth);
    return this.performance.mine(auth, q.period, q.month);
  }
}
