import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { DbModule } from './db/db.module.js';
import { TenantMiddleware } from './tenant/tenant.middleware.js';
import { HttpExceptionFilter } from './common/http-exception.filter.js';
import { AuditService } from './audit/audit.service.js';
import { AuditController } from './audit/audit.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthService } from './auth/auth.service.js';
import { PermissionService } from './auth/permission.service.js';
import { TokenService } from './auth/token.service.js';
import { ConsoleSmsProvider, SMS_PROVIDER } from './auth/sms/sms.provider.js';
import { UsersController } from './users/users.controller.js';
import { UsersService } from './users/users.service.js';
import { RolesController } from './roles/roles.controller.js';
import { RolesService } from './roles/roles.service.js';
import { SettingsController } from './settings/settings.controller.js';
import { SettingsService } from './settings/settings.service.js';
import { StorageService } from './storage/storage.service.js';
import { MeController } from './me/me.controller.js';
import { NotificationsController } from './notifications/notifications.controller.js';
import { HealthController } from './health.controller.js';
import { BuildingsController, CustomersController, ElevatorsController, PublicElevatorController } from './registry/registry.controller.js';
import { CustomersService } from './registry/customers.service.js';
import { BuildingsService } from './registry/buildings.service.js';
import { ElevatorsService } from './registry/elevators.service.js';
import { ImportController } from './import/import.controller.js';
import { ImportService } from './import/import.service.js';
import { OnCallController } from './oncall/oncall.controller.js';
import { MaintenanceController } from './maintenance/maintenance.controller.js';
import { MaintenanceService } from './maintenance/maintenance.service.js';
import { MaintenancePdfService } from './maintenance/maintenance-pdf.service.js';
import { OnCallService } from './oncall/oncall.service.js';

@Module({
  imports: [DbModule, ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: 120 }],
      skipIf: () => process.env.THROTTLE_DISABLED === 'true',
    })],
  controllers: [
    HealthController,
    AuthController,
    MeController,
    UsersController,
    RolesController,
    SettingsController,
    AuditController,
    NotificationsController,
    CustomersController,
    BuildingsController,
    ElevatorsController,
    PublicElevatorController,
    ImportController,
    OnCallController,
    MaintenanceController,
  ],
  providers: [
    { provide: SMS_PROVIDER, useClass: ConsoleSmsProvider },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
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
    CustomersService,
    BuildingsService,
    ElevatorsService,
    ImportService,
    OnCallService,
    MaintenanceService,
    MaintenancePdfService,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(TenantMiddleware).exclude('health').forRoutes('*');
  }
}
