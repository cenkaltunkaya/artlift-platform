import { Body, Controller, Get, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { limit } from '../common/throttle.js';
import type { Response } from 'express';
import { z } from 'zod';
import { reportSettingsSchema, type ReportSettings, staffSettingsSchema, type StaffSettings, inspectionSettingsSchema, type InspectionSettings, workOrderSettingsSchema, type WorkOrderSettings, contractSettingsSchema, type ContractSettings, quoteSettingsSchema, type QuoteSettings, faultSettingsSchema, type FaultSettings, stockSettingsSchema, type StockSettings, maintenanceSettingsSchema, tenantSettingsSchema, workHoursSchema, type MaintenanceSettings, type WorkHours } from '@artlift/shared';
import { assertCompanyUser } from '../staff/common.js';
import { Errors } from '../common/errors.js';
import { ZodPipe } from '../common/zod.pipe.js';
import {
  CurrentAuth,
  CurrentTenant,
  Public,
  RequirePermission,
  requestMeta,
  type AppRequest,
  type AuthContext,
  type TenantContext,
} from '../common/request.js';
import { LOGO_MAX_BYTES, SettingsService } from './settings.service.js';
import { pipeFile } from '../common/send-file.js';

/**
 * Firma ayarları. Okuma uçları personelin işi için açıktır (teknisyen kontrol listesi, mesai saatleri...); müşteri tarafı
 * kişi (bina yöneticisi, görevli, sakin) bunları okuyamaz — kullanıcı denemesinde sakin bu uçlardan iç ayarları görebiliyordu.
 */
@Controller()
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('settings')
  @RequirePermission('settings.read')
  get(@CurrentAuth() auth: AuthContext) {
    return this.settings.get(auth.tenantId);
  }

  @Put('settings')
  @RequirePermission('settings.manage')
  async update(@CurrentAuth() auth: AuthContext, @Body() raw: unknown, @Req() req: AppRequest) {
    // Gönderilmeyen alan kayıtlı değerini korur (backend-para-16).
    const body: z.output<typeof tenantSettingsSchema> = await this.settings.merged(auth.tenantId, null, tenantSettingsSchema, raw);
    return this.settings.update(auth, body, requestMeta(req).ip);
  }

  /** Personel ayarları (Aşama 12): personel ekranları ve saha (harcama türleri, izin sayımı) okur. */
  @Get('settings/staff')
  staffSettings(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.settings.staffSettings(auth.tenantId);
  }

  /** settings.manage veya staff.manage (serviste denetlenir). */
  @Put('settings/staff')
  async updateStaffSettings(@CurrentAuth() auth: AuthContext, @Body() raw: unknown, @Req() req: AppRequest) {
    const body: StaffSettings = await this.settings.merged(auth.tenantId, 'staff', staffSettingsSchema, raw);
    return this.settings.updateStaffSettings(auth, body, requestMeta(req).ip);
  }

  /** Mesai saatleri gizli değildir: oturum açmış her personel okuyabilir (nöbet ekranı, ayarlar). */
  @Get('settings/work-hours')
  workHours(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.settings.workHours(auth.tenantId);
  }

  @Put('settings/work-hours')
  @RequirePermission('settings.manage')
  async updateWorkHours(@CurrentAuth() auth: AuthContext, @Body() raw: unknown, @Req() req: AppRequest) {
    const body: WorkHours = await this.settings.merged(auth.tenantId, 'workHours', workHoursSchema, raw);
    return this.settings.updateWorkHours(auth, body, requestMeta(req).ip);
  }

  /** Bakım ayarları: sahadaki teknisyen kontrol listesini okur. */
  @Get('settings/maintenance')
  maintenance(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.settings.maintenanceSettings(auth.tenantId);
  }

  @Put('settings/maintenance')
  @RequirePermission('settings.manage')
  async updateMaintenance(@CurrentAuth() auth: AuthContext, @Body() raw: unknown, @Req() req: AppRequest) {
    const body: MaintenanceSettings = await this.settings.merged(auth.tenantId, 'maintenance', maintenanceSettingsSchema, raw);
    return this.settings.updateMaintenanceSettings(auth, body, requestMeta(req).ip);
  }

  @Get('settings/faults')
  faults(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.settings.faultSettings(auth.tenantId);
  }

  @Put('settings/faults')
  @RequirePermission('settings.manage')
  async updateFaults(@CurrentAuth() auth: AuthContext, @Body() raw: unknown, @Req() req: AppRequest) {
    const body: FaultSettings = await this.settings.merged(auth.tenantId, 'fault', faultSettingsSchema, raw);
    return this.settings.updateFaultSettings(auth, body, requestMeta(req).ip);
  }

  /** Aşama 13: rapor ayarları (arıza hedef süreleri, haftalık özet). Rapor okuyan herkes görür. */
  @Get('settings/reports')
  @RequirePermission('report.read')
  reports(@CurrentAuth() auth: AuthContext) {
    return this.settings.reportSettings(auth.tenantId);
  }

  @Put('settings/reports')
  @RequirePermission('settings.manage')
  async updateReports(@CurrentAuth() auth: AuthContext, @Body() raw: unknown, @Req() req: AppRequest) {
    const body: ReportSettings = await this.settings.merged(auth.tenantId, 'reports', reportSettingsSchema, raw);
    return this.settings.updateReportSettings(auth, body, requestMeta(req).ip);
  }

  /** Stok ayarı (eksi stok): stok ekranları ve saha okur. */
  @Get('settings/stock')
  stock(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.settings.stockSettings(auth.tenantId);
  }

  /** Yetki serviste: settings.manage veya stock.manage (mimari §6, Aşama 6). */
  @Put('settings/stock')
  async updateStock(@CurrentAuth() auth: AuthContext, @Body() raw: unknown, @Req() req: AppRequest) {
    const body: StockSettings = await this.settings.merged(auth.tenantId, 'stock', stockSettingsSchema, raw);
    return this.settings.updateStockSettings(auth, body, requestMeta(req).ip);
  }

  /** Teklif ayarları (Aşama 7): teklif ekranı varsayılanları okur. */
  @Get('settings/quotes')
  quotes(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.settings.quoteSettings(auth.tenantId);
  }

  @Put('settings/quotes')
  @RequirePermission('settings.manage')
  async updateQuotes(@CurrentAuth() auth: AuthContext, @Body() raw: unknown, @Req() req: AppRequest) {
    const body: QuoteSettings = await this.settings.merged(auth.tenantId, 'quote', quoteSettingsSchema, raw);
    return this.settings.updateSection(auth, 'quote', body, requestMeta(req).ip);
  }

  @Get('settings/contracts')
  contracts(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.settings.contractSettings(auth.tenantId);
  }

  @Put('settings/contracts')
  @RequirePermission('settings.manage')
  async updateContracts(@CurrentAuth() auth: AuthContext, @Body() raw: unknown, @Req() req: AppRequest) {
    const body: ContractSettings = await this.settings.merged(auth.tenantId, 'contract', contractSettingsSchema, raw);
    return this.settings.updateSection(auth, 'contract', body, requestMeta(req).ip);
  }

  /** Denetim ayarları (Aşama 9). Personel okur (kuruluş listesi formda kullanılır). */
  @Get('settings/inspections')
  inspections(@CurrentAuth() auth: AuthContext) {
    if (!['settings.read', 'inspection.read', 'inspection.manage', 'inspection.record'].some((p) => auth.permissions.has(p))) throw Errors.forbidden();
    return this.settings.inspectionSettings(auth.tenantId);
  }

  /** settings.manage veya inspection.manage (serviste denetlenir). */
  @Put('settings/inspections')
  async updateInspections(@CurrentAuth() auth: AuthContext, @Body() raw: unknown, @Req() req: AppRequest) {
    const body: InspectionSettings = await this.settings.merged(auth.tenantId, 'inspection', inspectionSettingsSchema, raw);
    return this.settings.updateInspectionSettings(auth, body, requestMeta(req).ip);
  }

  /** İş emri ayarları (Aşama 8): teklif ve iş emri ekranları okur (fiyat içermez). */
  @Get('settings/work-orders')
  workOrders(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.settings.workOrderSettings(auth.tenantId);
  }

  @Put('settings/work-orders')
  @RequirePermission('settings.manage')
  async updateWorkOrders(@CurrentAuth() auth: AuthContext, @Body() raw: unknown, @Req() req: AppRequest) {
    const body: WorkOrderSettings = await this.settings.merged(auth.tenantId, 'workorder', workOrderSettingsSchema, raw);
    return this.settings.updateWorkOrderSettings(auth, body, requestMeta(req).ip);
  }

  /** Deneme SMS'i: kendi numaranıza gönderilir, sağlayıcının yanıtı ekranda görünür. */
  @Post('settings/sms-test')
  @RequirePermission('settings.manage')
  @Throttle({ default: { limit: limit(3), ttl: 60_000 } })
  smsTest(@CurrentAuth() auth: AuthContext, @Req() req: AppRequest) {
    return this.settings.smsTest(auth, requestMeta(req).ip);
  }

  @Post('settings/logo')
  @RequirePermission('settings.manage')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: LOGO_MAX_BYTES + 1 } }))
  uploadLogo(
    @CurrentAuth() auth: AuthContext,
    @UploadedFile() file: { buffer: Buffer; mimetype: string; size: number; originalname: string } | undefined,
    @Req() req: AppRequest,
  ) {
    return this.settings.uploadLogo(auth, file, requestMeta(req).ip);
  }

  /** Giriş ekranı için firma görünümü (oturum gerektirmez). */
  @Public()
  @Get('public/branding')
  async branding(@CurrentTenant() tenant: TenantContext) {
    const s = await this.settings.get(tenant.id);
    return {
      name: s.companyName,
      primaryColor: s.primaryColor,
      defaultLocale: s.defaultLocale,
      logoUrl: s.logoFileId ? `/api/v1/public/logo?v=${s.logoFileId}` : null,
      // ekran-portal-19 (24.12.2026 denetim): açık sayfaların alt bilgisi (firmanın kendi iletişim bilgisi; müşteri verisi değil).
      phone: s.phone || null,
      address: s.address || null,
    };
  }

  /** `?surface=dark`: koyu zemin için zeminsiz, tek renk kırık beyaz hali (Cenk 25.12.2026). */
  @Public()
  @Get('public/logo')
  async logo(@CurrentTenant() tenant: TenantContext, @Res() res: Response, @Query('surface') surface?: string) {
    const dark = surface === 'dark' ? await this.settings.darkLogo(tenant.id) : null;
    if (dark) {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(dark);
      return;
    }
    const logo = await this.settings.logo(tenant.id);
    if (!logo) {
      res.status(404).json({ code: 'NOT_FOUND', messageKey: 'errors.not_found' });
      return;
    }
    res.setHeader('Content-Type', logo.mime);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    pipeFile(res, logo.stream);
  }
}
