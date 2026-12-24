import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
  dashboardQuerySchema,
  daySummarySchema,
  exportHistorySchema,
  faultDurationsSchema,
  maintenanceRevenueSchema,
  maintenanceTrendSchema,
  monthlySummarySchema,
  monthQuerySchema,
  monthOverviewSchema,
  partsUsageSchema,
  profitDetailSchema,
  profitQuerySchema,
  quoteConversionSchema,
  repeatFaultsSchema,
  revenueEntriesSchema,
  visibleReportCatalog,
  type Permission,
} from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import {
  CurrentAuth,
  RequirePermission,
  requestMeta,
  type AppRequest,
  type AuthContext,
} from '../common/request.js';
import { sendDownload, sendFile } from '../common/send-file.js';
import { XLSX_MIME } from '../common/xlsx.js';
import { sendPdf } from '../faults/fault.controller.js';
import { assertCompanyUser } from '../staff/common.js';
import { Errors } from '../common/errors.js';
import { DashboardService } from './dashboard.service.js';
import { AnalyticsService } from './analytics.service.js';
import { ProfitService } from './profit.service.js';
import { ReportExportService } from './report-export.service.js';
import { ReportPdfService } from './report-pdf.service.js';
import { MonthlySummaryService } from './monthly-summary.service.js';
import { DaySummaryService } from './day-summary.service.js';
import { MonthOverviewService } from './month-overview.service.js';
import { heavyReports } from './report-gate.js';

const REPORT_PERMS = [
  'report.read',
  'report.dashboard',
  'report.export',
  'report.profit',
  'report.audit_exports',
] as const;

/**
 * Raporlar ve yönetim paneli (Aşama 13). Hepsi şirket personeli içindir: portal kullanıcıları ve teknisyende `report.*`
 * yoktur (403). Raporların modül izinleri servislerde ayrıca denetlenir (ör. kârlılık = report.profit + maliyet izinleri).
 */
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly analytics: AnalyticsService,
    private readonly profit: ProfitService,
    private readonly exports: ReportExportService,
    private readonly pdf: ReportPdfService,
    private readonly monthly: MonthlySummaryService,
    private readonly day: DaySummaryService,
    private readonly monthOverviewSvc: MonthOverviewService,
  ) {}

  /** Raporlar menüsü: kişinin görebildiği başlıklar ve raporlar (yetkisi olmayan başlık hiç dönmez). */
  @Get('catalog')
  catalog(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    if (!REPORT_PERMS.some((p) => auth.permissions.has(p))) throw Errors.forbidden();
    return { groups: visibleReportCatalog((p: Permission) => auth.permissions.has(p)) };
  }

  /** Ofis gün sonu özeti: bölümler kişinin okuma yetkilerine göre dolar. */
  @Get('day-summary')
  @RequirePermission('report.read')
  daySummary(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(daySummarySchema)) q: z.output<typeof daySummarySchema>) {
    assertCompanyUser(auth);
    return this.day.summary(auth, q);
  }

  /** Ar-Ge tur 9: patronun ay özeti (iç belge). Bölümler modül izinlerine, kâr satırı kârlılık izinlerine göre dolar. */
  @Get('month-overview')
  @RequirePermission('report.dashboard')
  monthOverview(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(monthOverviewSchema)) q: z.output<typeof monthOverviewSchema>) {
    assertCompanyUser(auth);
    return heavyReports.run(() => this.monthOverviewSvc.overview(auth, q));
  }

  @Get('month-overview/pdf')
  @RequirePermission('report.dashboard')
  async monthOverviewPdf(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(monthOverviewSchema)) q: z.output<typeof monthOverviewSchema>,
    @Req() req: AppRequest,
    @Res() res: Response,
  ) {
    assertCompanyUser(auth);
    const r = await this.monthOverviewSvc.pdf(auth, q, requestMeta(req).ip);
    sendPdf(res, r.buffer, r.filename);
  }

  @Get('dashboard')
  @RequirePermission('report.dashboard')
  dashboardView(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(dashboardQuerySchema)) q: z.output<typeof dashboardQuerySchema>,
  ) {
    assertCompanyUser(auth);
    return this.dashboard.dashboard(auth, q);
  }

  @Get('dashboard/pdf')
  @RequirePermission('report.dashboard')
  async dashboardPdf(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(dashboardQuerySchema)) q: z.output<typeof dashboardQuerySchema>,
    @Req() req: AppRequest,
    @Res() res: Response,
  ) {
    const r = await this.pdf.dashboardPdf(auth, q, requestMeta(req).ip);
    sendPdf(res, r.buffer, r.filename);
  }

  /** Ciroya dokununca açılan liste (toplamı panelle aynı). */
  @Get('revenue')
  @RequirePermission('report.dashboard', 'account.read')
  revenue(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(revenueEntriesSchema)) q: z.output<typeof revenueEntriesSchema>,
  ) {
    assertCompanyUser(auth);
    return this.dashboard.revenueEntries(auth, q);
  }

  @Get('profit')
  @RequirePermission('report.profit')
  profitReport(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(profitQuerySchema)) q: z.output<typeof profitQuerySchema>,
  ) {
    assertCompanyUser(auth);
    return heavyReports.run(() => this.profit.report(auth, q));
  }

  @Get('profit/detail')
  @RequirePermission('report.profit')
  profitDetail(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(profitDetailSchema)) q: z.output<typeof profitDetailSchema>,
  ) {
    assertCompanyUser(auth);
    return heavyReports.run(() => this.profit.detail(auth, q));
  }

  @Get('fault-durations')
  @RequirePermission('report.read', 'fault.read')
  faultDurations(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(faultDurationsSchema)) q: z.output<typeof faultDurationsSchema>,
  ) {
    assertCompanyUser(auth);
    return heavyReports.run(() => this.analytics.faultDurations(auth, q));
  }

  @Get('parts-usage')
  @RequirePermission('report.read', 'stock.read')
  partsUsage(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(partsUsageSchema)) q: z.output<typeof partsUsageSchema>,
  ) {
    assertCompanyUser(auth);
    return heavyReports.run(() => this.analytics.partsUsage(auth, q));
  }

  @Get('repeat-faults')
  @RequirePermission('report.read', 'fault.read')
  repeatFaults(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(repeatFaultsSchema)) q: z.output<typeof repeatFaultsSchema>,
  ) {
    assertCompanyUser(auth);
    return heavyReports.run(() => this.analytics.repeatFaults(auth, q));
  }

  @Get('maintenance-revenue')
  @RequirePermission('report.read', 'contract.read')
  maintenanceRevenue(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(maintenanceRevenueSchema)) q: z.output<typeof maintenanceRevenueSchema>,
  ) {
    assertCompanyUser(auth);
    return heavyReports.run(() => this.analytics.maintenanceRevenue(auth, q));
  }

  @Get('quote-conversion')
  @RequirePermission('report.read', 'quote.read')
  quoteConversion(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(quoteConversionSchema)) q: z.output<typeof quoteConversionSchema>,
  ) {
    assertCompanyUser(auth);
    return heavyReports.run(() => this.analytics.quoteConversion(auth, q));
  }

  @Get('maintenance-trend')
  @RequirePermission('report.read', 'maintenance.read')
  maintenanceTrend(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(maintenanceTrendSchema)) q: z.output<typeof maintenanceTrendSchema>,
  ) {
    assertCompanyUser(auth);
    return heavyReports.run(() => this.analytics.maintenanceTrend(auth, q));
  }

  @Get('stock-value')
  @RequirePermission('report.read', 'stock.view_cost')
  stockValue(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.analytics.stockValue(auth);
  }

  /** Bina kartından aylık bakım özeti önizlemesi / PDF / bina yöneticisine e-posta. */
  @Get('monthly-summary')
  @RequirePermission('report.read', 'building.read', 'maintenance.read')
  monthlySummary(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(monthlySummarySchema)) q: z.output<typeof monthlySummarySchema>,
  ) {
    return this.monthly.officeSummary(auth, q.buildingId, q.month);
  }

  @Get('monthly-summary/pdf')
  @RequirePermission('report.read', 'building.read', 'maintenance.read')
  async monthlySummaryPdf(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(monthlySummarySchema)) q: z.output<typeof monthlySummarySchema>,
    @Req() req: AppRequest,
    @Res() res: Response,
  ) {
    const data = await this.monthly.officeSummary(auth, q.buildingId, q.month);
    const r = await this.monthly.pdf(auth, data, requestMeta(req).ip, false);
    sendPdf(res, r.buffer, r.filename);
  }

  @Post('monthly-summary/email')
  @HttpCode(200)
  @RequirePermission('report.read', 'building.read', 'maintenance.read')
  monthlySummaryEmail(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodPipe(monthlySummarySchema)) body: z.output<typeof monthlySummarySchema>,
    @Req() req: AppRequest,
  ) {
    return this.monthly.email(auth, body.buildingId, body.month, requestMeta(req).ip);
  }

  // ---------- Excel

  /** Kişinin arka planda hazırlanan dışa aktarmaları. */
  @Get('exports')
  @RequirePermission('report.export')
  myExports(@CurrentAuth() auth: AuthContext) {
    return this.exports.myJobs(auth);
  }

  @Get('exports/jobs/:id/file')
  @RequirePermission('report.export')
  async exportFile(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AppRequest,
    @Res() res: Response,
  ) {
    const f = await this.exports.download(auth, id, requestMeta(req).ip);
    res.setHeader('Cache-Control', 'private, no-store');
    sendFile(res, { mime: XLSX_MIME, stream: f.stream }, f.fileName);
  }

  /**
   * Liste/rapor Excel'i: sorgu parametreleri ilgili liste uç noktasıyla aynı. Satır sayısı sınırın altındaysa dosya
   * hemen iner; üstündeyse 202 + iş kimliği (hazır olunca zil bildirimi).
   */
  @Get('exports/:key')
  @RequirePermission('report.export')
  async exportXlsx(
    @CurrentAuth() auth: AuthContext,
    @Param('key') key: string,
    @Query() raw: Record<string, unknown>,
    @Req() req: AppRequest,
    @Res() res: Response,
  ) {
    const r = await this.exports.export(auth, key, raw, requestMeta(req).ip);
    if (r.kind === 'queued') {
      res.status(202).json({ id: r.id, status: r.status });
      return;
    }
    res.setHeader('X-Row-Count', String(r.rows));
    sendDownload(res, r.buffer, r.fileName, XLSX_MIME);
  }

  /** İndirme geçmişi (B.9). */
  @Get('downloads')
  @RequirePermission('report.audit_exports')
  downloads(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(exportHistorySchema)) q: z.output<typeof exportHistorySchema>,
  ) {
    return this.exports.history(auth, q);
  }
}

/** Puantaj PDF'i (mali müşavire; Aşama 12 B.4 sözü). */
@Controller('attendance')
export class AttendanceReportController {
  constructor(private readonly pdf: ReportPdfService) {}

  @Get('summary/pdf')
  @RequirePermission('attendance.read')
  async summaryPdf(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(monthQuerySchema)) q: z.output<typeof monthQuerySchema>,
    @Req() req: AppRequest,
    @Res() res: Response,
  ) {
    const r = await this.pdf.attendancePdf(auth, q.month, requestMeta(req).ip);
    sendPdf(res, r.buffer, r.filename);
  }
}

/** Portal: bina yöneticisine aylık bakım özeti (sakin/görevli 403; kapsam dışı bina 404). */
@Controller('portal/reports')
export class PortalReportController {
  constructor(private readonly monthly: MonthlySummaryService) {}

  @Get('monthly')
  @RequirePermission('portal.report_monthly')
  summary(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(monthlySummarySchema)) q: z.output<typeof monthlySummarySchema>,
  ) {
    return this.monthly.portalSummary(auth, q.buildingId, q.month);
  }

  @Get('monthly/pdf')
  @RequirePermission('portal.report_monthly')
  async pdf(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(monthlySummarySchema)) q: z.output<typeof monthlySummarySchema>,
    @Req() req: AppRequest,
    @Res() res: Response,
  ) {
    const data = await this.monthly.portalSummary(auth, q.buildingId, q.month);
    const r = await this.monthly.pdf(auth, data, requestMeta(req).ip, true);
    sendPdf(res, r.buffer, r.filename);
  }
}
