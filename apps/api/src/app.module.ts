import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { limit } from './common/throttle.js';
import { DbModule } from './db/db.module.js';
import { TenantMiddleware } from './tenant/tenant.middleware.js';
import { HttpExceptionFilter } from './common/http-exception.filter.js';
import { AuditService } from './audit/audit.service.js';
import { AuditController } from './audit/audit.controller.js';
import { DeletedRecordsController } from './deleted/deleted.controller.js';
import { SearchController } from './search/search.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { ViewAsController } from './auth/view-as.controller.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthService } from './auth/auth.service.js';
import { PermissionService } from './auth/permission.service.js';
import { TokenService } from './auth/token.service.js';
import { ConsoleSmsProvider, SMS_PROVIDER } from './auth/sms/sms.provider.js';
import { throttleDisabled } from './config/safety.js';
import { VerimorSmsProvider } from './auth/sms/verimor.provider.js';
import { ENV, type Env } from './config/env.js';
import { UsersController } from './users/users.controller.js';
import { UserPhotoController } from './users/user-photo.controller.js';
import { StaffPhotoUrls, UserPhotoService } from './users/user-photo.service.js';
import { UsersService } from './users/users.service.js';
import { RolesController } from './roles/roles.controller.js';
import { RolesService } from './roles/roles.service.js';
import { SettingsController } from './settings/settings.controller.js';
import { SettingsService } from './settings/settings.service.js';
import { StorageService } from './storage/storage.service.js';
import { StorageSweepService } from './storage/storage-sweep.service.js';
import { MeController } from './me/me.controller.js';
import { ApprovalCountsController } from './me/approval-counts.controller.js';
import { HomeSummaryController } from './me/home-summary.controller.js';
import { MenuFavoritesController } from './me/menu-favorites.controller.js';
import { QuickMenuController } from './me/quick-menu.controller.js';
import { ImportantController } from './me/important.controller.js';
import { SavedViewController } from './me/saved-view.controller.js';
import { NotificationsController } from './notifications/notifications.controller.js';
import { HealthController } from './health.controller.js';
import { BuildingsController, ContactsController, CustomersController, ElevatorsController, PublicElevatorController } from './registry/registry.controller.js';
import { ContactsService } from './registry/contacts.service.js';
import { CallNotesController } from './calls/call-notes.controller.js';
import { AnnouncementsController, PortalAnnouncementsController, PortalInboxController } from './announcements/announcement.controller.js';
import { AnnouncementService } from './announcements/announcement.service.js';
import { ConversationsController, PortalConversationsController } from './conversations/conversation.controller.js';
import { ConversationService } from './conversations/conversation.service.js';
import { CallNotesService } from './calls/call-notes.service.js';
import { TasksController } from './tasks/tasks.controller.js';
import { TasksService } from './tasks/tasks.service.js';
import { CustomersService } from './registry/customers.service.js';
import { CustomerHistoryService } from './registry/customer-history.service.js';
import { BuildingsService } from './registry/buildings.service.js';
import { RescueTrainingService } from './registry/rescue-training.service.js';
import { ElevatorsService } from './registry/elevators.service.js';
import { ImportController } from './import/import.controller.js';
import { ImportService } from './import/import.service.js';
import { OnCallController } from './oncall/oncall.controller.js';
import { MaintenanceController } from './maintenance/maintenance.controller.js';
import { MaintenanceService } from './maintenance/maintenance.service.js';
import { MaintenancePdfService } from './maintenance/maintenance-pdf.service.js';
import { FaultController } from './faults/fault.controller.js';
import { PublicFormsController } from './common/public-forms.controller.js';
import { DispatchController } from './faults/dispatch.controller.js';
import { DispatchService } from './faults/dispatch.service.js';
import { CalendarController } from './calendar/calendar.controller.js';
import { CalendarService } from './calendar/calendar.service.js';
import { PublicSurveyController, SurveyService } from './faults/survey.service.js';
import { WarrantyService } from './registry/warranty.service.js';
import { FaultService } from './faults/fault.service.js';
import { FaultPdfService } from './faults/fault-pdf.service.js';
import { FaultStatsService } from './faults/fault-stats.service.js';
import { PartRequestService } from './faults/part-request.service.js';
import { PartRequestController } from './faults/part-request.controller.js';
import { ManagerNotifyService } from './field/manager-notify.service.js';
import { PortalAdminController, PortalController, PublicPortalController } from './portal/portal.controller.js';
import { PortalService } from './portal/portal.service.js';
import { PortalDocumentsController } from './portal/portal-documents.controller.js';
import { PortalDocumentsService } from './portal/portal-documents.service.js';
import { OnCallService } from './oncall/oncall.service.js';
import { DepotsController, MaterialsController, PartnersController, PurchaseOrdersController, StockController, SuppliersController } from './stock/stock.controller.js';
import { PurchaseOrdersService } from './stock/purchase-orders.service.js';
import { SuppliersService } from './stock/suppliers.service.js';
import { MaterialsService } from './stock/materials.service.js';
import { DepotsService } from './stock/depots.service.js';
import { StockService } from './stock/stock.service.js';
import { MaterialImportService } from './stock/material-import.service.js';
import { PortalQuoteController, PublicQuotePdfController, QuoteController } from './quotes/quote.controller.js';
import { QuoteService } from './quotes/quote.service.js';
import { QuotePdfService } from './quotes/quote-pdf.service.js';
import { ContractController } from './contracts/contract.controller.js';
import { ContractService } from './contracts/contract.service.js';
import { ContractPdfService } from './contracts/contract-pdf.service.js';
import { PortalWorkOrderController, WorkOrderController } from './work-orders/work-order.controller.js';
import { WorkOrderService } from './work-orders/work-order.service.js';
import { WorkOrderPdfService } from './work-orders/work-order-pdf.service.js';
import { InspectionController, PortalInspectionController } from './inspections/inspection.controller.js';
import { InspectionService } from './inspections/inspection.service.js';
import { AccountController, CashAccountController, ChequeController, PaymentController, PortalAccountController, PublicPaymentController } from './account/account.controller.js';
import { AccountService } from './account/account.service.js';
import { FieldChargeService } from './account/field-charge.service.js';
import { FieldChargeController } from './account/field-charge.controller.js';
import { MaterialPriceService } from './stock/material-price.service.js';
import { MaterialPriceController } from './stock/material-price.controller.js';
import { AccountPdfService } from './account/account-pdf.service.js';
import { AccountPortalService } from './account/account-portal.service.js';
import { PaymentService } from './account/payment.service.js';
import { OnlinePaymentService } from './account/online-payment.service.js';
import { OpeningImportService } from './account/opening-import.service.js';
import { ExportService } from './account/export.service.js';
import { ReminderService } from './account/reminder.service.js';
import { ACCOUNTING_EXPORTER, ExcelAccountingExporter } from './account/accounting-exporter.js';
import { createPaymentGateway, PAYMENT_GATEWAY } from './account/payment-provider.js';
import { MeNotificationsController, MessagesController, PublicEmailController } from './messaging/message.controller.js';
import { MessageService } from './messaging/message.service.js';
import { MessageWorker } from './messaging/message.worker.js';
import {
  AdvanceController,
  AssetAssignmentController,
  AssetController,
  AttendanceController,
  ExpenseController,
  LeaveController,
  MeStaffController,
  PerformanceController,
  StaffAccountController,
  StaffController,
  StaffDocumentController,
  StaffLedgerController,
} from './staff/staff.controller.js';
import { StaffService } from './staff/staff.service.js';
import { LeaveService } from './staff/leave.service.js';
import { ApprovalBulkService } from './staff/approval-bulk.service.js';
import { AttendanceService } from './staff/attendance.service.js';
import { StaffAccountService } from './staff/staff-account.service.js';
import { ExpenseService } from './staff/expense.service.js';
import { AssetService } from './staff/asset.service.js';
import { PerformanceService } from './staff/performance.service.js';
import { AttendanceReportController, PortalReportController, ReportsController } from './reports/reports.controller.js';
import { DashboardService } from './reports/dashboard.service.js';
import { AnalyticsService } from './reports/analytics.service.js';
import { ProfitService } from './reports/profit.service.js';
import { ReportExportService } from './reports/report-export.service.js';
import { ReportPdfService } from './reports/report-pdf.service.js';
import { MonthlySummaryService } from './reports/monthly-summary.service.js';
import { ScorecardService } from './reports/scorecard.service.js';
import { CustomerScorecardController, PortalScorecardController } from './reports/scorecard.controller.js';
import { DaySummaryService } from './reports/day-summary.service.js';
import { MonthOverviewService } from './reports/month-overview.service.js';
import { ReportScanService } from './reports/report-scan.service.js';
import { StaffScanService } from './staff/staff-scan.service.js';
import { createEmailProvider, createPushProvider, DisabledWhatsAppProvider, EMAIL_PROVIDER, PUSH_PROVIDER, WHATSAPP_PROVIDER } from './messaging/providers.js';
import { createMobilePushProvider, MOBILE_PUSH_PROVIDER } from './messaging/mobile-push.js';
import { AppVersionGuard } from './mobile/app-version.guard.js';
import { MobileDevicesController, PublicMobileController } from './mobile/mobile.controller.js';
import { MobileDeviceService } from './mobile/mobile-device.service.js';
import { FieldController } from './field/field.controller.js';
import { FieldSyncService } from './field/sync.service.js';
import { BuildingLocationService } from './field/building-location.service.js';
import { FieldUnprocessedService } from './field/unprocessed.service.js';
import { QrPermissionService } from './field/qr-permission.service.js';
import { SearchWatchService } from './field/search-watch.service.js';
import { AccountDeletionRequestsController, MeAccountDeletionController } from './me/account-deletion.controller.js';
import { AccountDeletionService } from './me/account-deletion.service.js';
import { BackupController } from './system/backup.controller.js';
import { BackupService } from './system/backup.service.js';
import { BackupMonitorService } from './system/backup-monitor.service.js';
import { RetentionService } from './system/retention.service.js';
import { JobAlertService } from './system/job-alert.service.js';
import { DataCleanupController } from './system/data-cleanup.controller.js';
import { DataCleanupService } from './system/data-cleanup.service.js';
import { DiagnosticsController } from './system/diagnostics.controller.js';
import { SetupController } from './system/setup.controller.js';
import { CompanyDocumentController } from './settings/company-document.controller.js';
import { CompanyDocumentService } from './settings/company-document.service.js';
import { SetupService } from './system/setup.service.js';
import { DiagnosticsService } from './system/diagnostics.service.js';
import { ChainController, DataCleanupRunController } from './chain/chain.controller.js';
import { ChainService } from './chain/chain.service.js';

@Module({
  imports: [DbModule, ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: limit(120) }],
      // guvenlik-28: hız sınırı yalnız canlı dışında (testte) kapatılabilir.
      skipIf: () => throttleDisabled(),
    })],
  controllers: [
    HealthController,
    AuthController,
    ViewAsController,
    MeController,
    ApprovalCountsController,
    HomeSummaryController,
    QuickMenuController,
    MenuFavoritesController,
    SavedViewController,
    ImportantController,
    UsersController,
    UserPhotoController,
    RolesController,
    SettingsController,
    AuditController,
    DeletedRecordsController,
    SearchController,
    NotificationsController,
    CustomersController,
    ContactsController,
    CallNotesController,
    AnnouncementsController,
    PortalAnnouncementsController,
    PortalInboxController,
    ConversationsController,
    PortalConversationsController,
    TasksController,
    BuildingsController,
    ElevatorsController,
    PublicElevatorController,
    ImportController,
    OnCallController,
    MaintenanceController,
    FaultController,
    // Ar-Ge tur 10: dağıtım panosu
    DispatchController,
    CalendarController,
    PartRequestController,
    PublicFormsController,
    PublicSurveyController,
    PublicPortalController,
    PortalController,
    PortalAdminController,
    MaterialsController,
    DepotsController,
    StockController,
    PurchaseOrdersController,
    SuppliersController,
    PartnersController,
    QuoteController,
    PortalQuoteController,
    PublicQuotePdfController,
    ContractController,
    WorkOrderController,
    PortalWorkOrderController,
    InspectionController,
    PortalInspectionController,
    AccountController,
    PaymentController,
    CashAccountController,
    ChequeController,
    PortalAccountController,
    PublicPaymentController,
    MessagesController,
    MeNotificationsController,
    PublicEmailController,
    // Aşama 12: personel
    StaffController,
    StaffDocumentController,
    LeaveController,
    AttendanceController,
    AdvanceController,
    StaffAccountController,
    StaffLedgerController,
    ExpenseController,
    AssetController,
    AssetAssignmentController,
    PerformanceController,
    MeStaffController,
    // Aşama 13: raporlar
    ReportsController,
    AttendanceReportController,
    PortalReportController,
    CustomerScorecardController,
    PortalScorecardController,
    // Ar-Ge tur 11: portal Belgelerim
    PortalDocumentsController,
    // Aşama 14: mobil uygulama
    PublicMobileController,
    MobileDevicesController,
    FieldController,
    MeAccountDeletionController,
    AccountDeletionRequestsController,
    // Aşama 15: yedekler ve tek tuşla geri dönüş
    BackupController,
    DiagnosticsController,
    SetupController,
    CompanyDocumentController,
    // Aşama 15: test verisi tarama listesi (yalnız okur)
    DataCleanupController,
    DataCleanupRunController,
    ChainController,
    // Denetim 24.12.2026 (urun): ürün analisti maddeleri
    FieldChargeController,
    MaterialPriceController,
  ],
  providers: [
    // SMS: geliştirme/testte kayda yazılır; canlıda SMS_PROVIDER=verimor.
    {
      provide: SMS_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env) => (env.SMS_PROVIDER === 'verimor' ? new VerimorSmsProvider(env) : new ConsoleSmsProvider()),
    },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // Aşama 14: eski uygulama sürümü 426 (oturumdan önce; muaf uçlar @AllowOutdatedApp).
    { provide: APP_GUARD, useClass: AppVersionGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    TenantMiddleware,
    TokenService,
    PermissionService,
    AuditService,
    AuthService,
    UsersService,
    RolesService,
    SettingsService,
    StorageService,
    StorageSweepService,
    UserPhotoService,
    StaffPhotoUrls,
    CustomersService,
    CustomerHistoryService,
    ContactsService,
    CallNotesService,
    AnnouncementService,
    ConversationService,
    TasksService,
    BuildingsService,
    RescueTrainingService,
    ElevatorsService,
    ImportService,
    OnCallService,
    MaintenanceService,
    MaintenancePdfService,
    FaultService,
    DispatchService,
    CalendarService,
    SurveyService,
    WarrantyService,
    FaultPdfService,
    FaultStatsService,
    PartRequestService,
    ManagerNotifyService,
    PortalService,
    MaterialsService,
    DepotsService,
    StockService,
    PurchaseOrdersService,
    SuppliersService,
    MaterialImportService,
    QuoteService,
    QuotePdfService,
    ContractService,
    ContractPdfService,
    WorkOrderService,
    WorkOrderPdfService,
    InspectionService,
    // Aşama 10: muhasebe aktarımı (BAYT dosya biçimi yer tutucu; API gelirse aynı arayüz) ve ödeme sağlayıcısı
    { provide: ACCOUNTING_EXPORTER, useValue: new ExcelAccountingExporter() },
    { provide: PAYMENT_GATEWAY, inject: [ENV], useFactory: (env: Env) => createPaymentGateway(env) },
    AccountService,
    FieldChargeService,
    MaterialPriceService,
    AccountPdfService,
    AccountPortalService,
    PaymentService,
    OnlinePaymentService,
    OpeningImportService,
    ExportService,
    ReminderService,
    // Aşama 11: bildirim kanalları (giden kutusu + işçi). Anahtar yoksa "ayarlı değil" sağlayıcı (sistem çalışır).
    { provide: EMAIL_PROVIDER, inject: [ENV], useFactory: (env: Env) => createEmailProvider(env) },
    { provide: PUSH_PROVIDER, inject: [ENV], useFactory: (env: Env) => createPushProvider(env) },
    { provide: WHATSAPP_PROVIDER, useValue: new DisabledWhatsAppProvider() },
    MessageService,
    MessageWorker,
    // Aşama 12: personel (izin, mesai, avans, harcama, zimmet, belgeler, performans) + günlük taramalar
    StaffService,
    LeaveService,
    ApprovalBulkService,
    AttendanceService,
    StaffAccountService,
    ExpenseService,
    AssetService,
    PerformanceService,
    StaffScanService,
    // Aşama 13: raporlar
    DashboardService,
    AnalyticsService,
    ProfitService,
    ReportExportService,
    ReportPdfService,
    MonthlySummaryService,
    ScorecardService,
    PortalDocumentsService,
    DaySummaryService,
    MonthOverviewService,
    ReportScanService,
    // Aşama 14: mobil uygulama (cihaz kaydı, saha paketi, işlenemeyen kayıtlar, hesap silme, uygulama bildirimi)
    { provide: MOBILE_PUSH_PROVIDER, inject: [ENV], useFactory: (env: Env) => createMobilePushProvider(env) },
    MobileDeviceService,
    FieldSyncService,
    BuildingLocationService,
    FieldUnprocessedService,
    QrPermissionService,
    SearchWatchService,
    AccountDeletionService,
    // Aşama 15: yedek listesi, geri dönüş isteği, sonuç bildirimi ve yedek uyarıları
    BackupService,
    DataCleanupService,
    DiagnosticsService,
    SetupService,
    CompanyDocumentService,
    ChainService,
    BackupMonitorService,
    RetentionService,
    JobAlertService,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(TenantMiddleware).exclude('health').forRoutes('*');
  }
}
