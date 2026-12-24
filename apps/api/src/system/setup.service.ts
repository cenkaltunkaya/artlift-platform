import { Injectable } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';

/**
 * Denetim 24.12.2026 (urun-21): ilk kurulum adımları. Elle veri girişinde doğru sırayı ve neyin kaldığını gösterir:
 * firma bilgisi → mesai → personel → araç depoları → cariler → binalar → asansörler → sözleşmeler → malzemeler →
 * açılış bakiyeleri. Yalnız sayılar döner (kişisel veri, tutar yok). `settings.manage` ister.
 */
export const SETUP_STEPS = ['company', 'workHours', 'staff', 'vehicles', 'customers', 'buildings', 'elevators', 'contracts', 'materials', 'openingBalances'] as const;
export type SetupStepKey = (typeof SETUP_STEPS)[number];
interface Step {
  key: SetupStepKey;
  done: boolean;
  /** Girilen kayıt sayısı (sayılabilen adımlarda) */
  count?: number;
  /** Hedef (ör. asansör sayısı: "212 asansörün 40'ının sözleşmesi var") */
  total?: number;
  /** İsteğe bağlı adım: bitmese de kurulum tamam sayılır */
  optional?: boolean;
}

@Injectable()
export class SetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  async progress(auth: AuthContext) {
    const [company, stored] = await Promise.all([this.settings.get(auth.tenantId), this.settings.setupState(auth.tenantId)]);
    const c = await this.prisma.tx(auth.tenantId, async (tx) => {
      const staff = await tx.user.count({ where: { archivedAt: null, status: 'ACTIVE', roleAssignments: { some: { role: { side: 'COMPANY' } } } } });
      const vehicles = await tx.depot.count({ where: { type: 'VEHICLE', archivedAt: null } });
      const customers = await tx.customer.count({ where: { archivedAt: null, status: 'ACTIVE' } });
      const buildings = await tx.building.count({ where: { archivedAt: null } });
      const elevators = await tx.elevator.count({ where: { archivedAt: null } });
      const contracted = await tx.elevator.count({ where: { archivedAt: null, contractElevators: { some: { active: true, contract: { status: 'ACTIVE' } } } } });
      const materials = await tx.material.count({ where: { archivedAt: null } });
      const opening = await tx.accountEntry.groupBy({ by: ['customerId'], where: { refType: 'CUSTOMER_OPENING' } });
      return { staff, vehicles, customers, buildings, elevators, contracted, materials, opening: opening.length };
    });
    const steps: Step[] = [
      { key: 'company', done: Boolean(company.phone && company.address && company.taxNumber) },
      { key: 'workHours', done: stored.workHoursSaved },
      // Yetkilinin kendisi dışında en az bir kişi
      { key: 'staff', done: c.staff > 1, count: Math.max(0, c.staff - 1) },
      { key: 'vehicles', done: c.vehicles > 0, count: c.vehicles, optional: true },
      { key: 'customers', done: c.customers > 0, count: c.customers },
      { key: 'buildings', done: c.buildings > 0, count: c.buildings },
      { key: 'elevators', done: c.elevators > 0, count: c.elevators },
      { key: 'contracts', done: c.elevators > 0 && c.contracted >= c.elevators, count: c.contracted, total: c.elevators },
      { key: 'materials', done: c.materials > 0, count: c.materials },
      { key: 'openingBalances', done: c.opening > 0, count: c.opening, total: c.customers, optional: true },
    ];
    const required = steps.filter((s) => !s.optional);
    return {
      dismissed: stored.dismissed,
      complete: required.every((s) => s.done),
      done: steps.filter((s) => s.done).length,
      total: steps.length,
      steps,
    };
  }

  /** Kartı ana sayfadan kaldır / geri getir (veri değişmez; yalnız görünüm tercihi, firma genelinde). */
  async setDismissed(auth: AuthContext, dismissed: boolean, ip: string) {
    await this.settings.writeSetupDismissed(auth.tenantId, dismissed);
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: dismissed ? 'settings.setup_dismiss' : 'settings.setup_reopen', entityType: 'tenant', entityId: auth.tenantId, after: { dismissed }, ip }),
    );
    return this.progress(auth);
  }
}
