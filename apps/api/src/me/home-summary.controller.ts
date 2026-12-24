import { Controller, Get, Logger } from '@nestjs/common';
import { contractListSchema, faultListSchema, labelOverviewSchema, maintenanceListSchema, materialListSchema, quoteListSchema, workOrderListSchema } from '@artlift/shared';
import { CurrentAuth, type AuthContext } from '../common/request.js';
import { ContractService } from '../contracts/contract.service.js';
import { FaultService } from '../faults/fault.service.js';
import { InspectionService } from '../inspections/inspection.service.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { QuoteService } from '../quotes/quote.service.js';
import { assertCompanyUser } from '../staff/common.js';
import { MaterialsService } from '../stock/materials.service.js';
import { WorkOrderService } from '../work-orders/work-order.service.js';

/** Ana sayfada en çok bu kadar satır gösterilir ("Yaklaşan bitişler" iki listeden birleşir). */
const ROWS = 6;
/** Bundan fazlası "50+" görünür (listelerin ilk sayfası kadar). */
const CAP = 50;

const capped = (p: { items: unknown[]; nextCursor: string | null }) => ({ count: p.items.length, more: p.nextCursor !== null });

/**
 * Denetim 24.12.2026 (mimari-10, kalan): ana sayfanın kendi kutuları tek istekte. Önce 9 ayrı liste isteği gidiyor, çoğu
 * 50 kaydı bütün ayrıntısıyla indiriyordu. Veri, liste sayfalarının KENDİ hizmetlerinden gelir (ana sayfadaki sayı ile
 * açılan liste ayrışamaz; firma ve kapsam süzgeci onlardadır). İzni olmayan kutu `null` döner. Satırlar yalnız ana
 * sayfada görünen alanlardır; tutar, maliyet, telefon yoktur. Bir kutu alınamazsa diğerleri yine gelir, adı `failed`
 * içinde bildirilir (ekranda "Bilgi yüklenemedi"). Kutular art arda sorulur: tek ekran bağlantı havuzunu doldurmasın.
 */
@Controller('home-summary')
export class HomeSummaryController {
  private readonly log = new Logger('Ana sayfa');

  constructor(
    private readonly faults: FaultService,
    private readonly maintenance: MaintenanceService,
    private readonly quotes: QuoteService,
    private readonly contracts: ContractService,
    private readonly inspections: InspectionService,
    private readonly materials: MaterialsService,
    private readonly workOrders: WorkOrderService,
  ) {}

  @Get()
  async summary(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    const failed: string[] = [];
    const box = async <T>(name: string, perms: string[], load: () => Promise<T>): Promise<T | null> => {
      if (!perms.some((p) => auth.permissions.has(p))) return null;
      try {
        return await load();
      } catch (e) {
        this.log.error(`${name}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
        failed.push(name);
        return null;
      }
    };
    return {
      faults: await box('faults', ['fault.read'], async () => {
        const p = await this.faults.list(auth, faultListSchema.parse({ tab: 'open', limit: 5 }));
        return {
          counts: { OPEN: p.counts.OPEN ?? 0, ASSIGNED: p.counts.ASSIGNED ?? 0, IN_PROGRESS: p.counts.IN_PROGRESS ?? 0, TRAPPED: p.counts.TRAPPED ?? 0 },
          items: p.items.map((f) => ({ id: f.id, number: f.number, status: f.status, trapped: f.trapped, createdAt: f.createdAt, elevator: { name: f.elevator.name, building: { name: f.elevator.building.name } } })),
        };
      }),
      maintenance: await box('maintenance', ['maintenance.read'], async () => {
        const p = await this.maintenance.list(auth, maintenanceListSchema.parse({ limit: 1 }));
        // İlk sayfa her zaman sayılarla döner (imleç ve asansör süzgeci yok).
        if (!('counts' in p)) throw new Error('counts');
        return { counts: p.counts, overdue: p.when.OVERDUE };
      }),
      quoteStats: await box('quoteStats', ['quote.read'], async () => ({ awaiting: (await this.quotes.stats(auth)).byStatus.SENT ?? 0 })),
      quotesNotStarted: await box('quotesNotStarted', ['quote.read'], async () => ({ count: (await this.quotes.notStarted(auth, 1)).count })),
      quotesExpiring: await box('quotesExpiring', ['quote.read'], async () => {
        const p = await this.quotes.list(auth, quoteListSchema.parse({ view: 'expiring', days: 7, limit: CAP }));
        return { ...capped(p), items: p.items.slice(0, ROWS).map((q) => ({ id: q.id, number: q.displayNumber, customer: q.customer.name, days: q.daysLeft ?? 0, date: q.validUntil })) };
      }),
      contracts: await box('contracts', ['contract.read'], async () => {
        const p = await this.contracts.list(auth, contractListSchema.parse({ expiringWithin: 30, limit: CAP }));
        return { ...capped(p), items: p.items.slice(0, ROWS).map((c) => ({ id: c.id, number: c.number, customer: c.customer.name, days: c.daysToEnd ?? 0, date: c.endDate })) };
      }),
      labels: await box('labels', ['inspection.read', 'inspection.manage'], async () => ({ counts: (await this.inspections.overview(auth, labelOverviewSchema.parse({ limit: 1 }))).counts })),
      stockCritical: await box('stockCritical', ['stock.read'], async () => capped(await this.materials.list(auth, materialListSchema.parse({ archived: 'false', belowCritical: 'true', limit: CAP })))),
      workOrdersOverdue: await box('workOrdersOverdue', ['workorder.read'], async () => capped(await this.workOrders.list(auth, workOrderListSchema.parse({ overdue: 'true', limit: CAP })))),
      failed,
    };
  }
}
