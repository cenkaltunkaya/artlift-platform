import { approvedFaultParts } from '../faults/approved-parts.js';
import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { periodOf } from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { SettingsService } from '../settings/settings.service.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { fieldPeriodOr, mineOr } from '../maintenance/scope.js';
import { balancesOf, money } from '../account/ledger.js';
import { assignedElevatorIds } from './assigned-scope.js';
import {
  syncAppointmentSelect,
  syncAppointmentView,
  syncBuildingSelect,
  syncBuildingView,
  syncElevatorSelect,
  syncElevatorView,
  syncFaultSelect,
  syncFaultView,
  syncMaintenanceSelect,
  syncMaintenanceView,
  syncMaterialSelect,
  syncMaterialView,
  syncStockSelect,
  syncStockView,
  syncWorkOrderSelect,
  syncWorkOrderView,
} from './sync.views.js';

/** Saha paketi izinleri: biri yeterli (mimari M.9). */
export const FIELD_SYNC_PERMISSIONS = [
  'maintenance.perform',
  'fault.claim',
  'workorder.perform',
  'inspection.record',
] as const;

const WORK_ORDER_OPEN = ['TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD'] as const;

/** İçerik özeti: aynı içerik aynı ETag (oluşturma anı hariç). */
export const etagOf = (body: unknown) =>
  `W/"${createHash('sha256').update(JSON.stringify(body)).digest('base64url').slice(0, 32)}"`;

/**
 * Aşama 14 (M.3): teknisyenin çevrimdışı saha paketi. Tam paket + ETag (fark eşitlemesi yok; ADR-0006): kapsamdan çıkan
 * kayıt bir sonraki pakette yoktur. Havuzdaki arızalar pakete girmez (üstlenmek çekim ister); yalnız kişiye atanmış
 * açık arızalar. Asansör/bina bilgisi yalnız paketteki işlerin asansörleri için.
 */
@Injectable()
export class FieldSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly maintenance: MaintenanceService,
  ) {}

  assertFieldUser(auth: AuthContext) {
    if (!FIELD_SYNC_PERMISSIONS.some((p) => auth.permissions.has(p))) throw Errors.forbidden();
  }

  async package(auth: AuthContext, now = new Date()) {
    this.assertFieldUser(auth);
    const period = periodOf(now);
    if (auth.permissions.has('maintenance.perform'))
      await this.maintenance.ensurePeriod(auth.tenantId, period);
    const [mcfg, fcfg, wcfg, icfg] = await Promise.all([
      this.settings.maintenanceSettings(auth.tenantId),
      this.settings.faultSettings(auth.tenantId),
      this.settings.workOrderSettings(auth.tenantId),
      this.settings.inspectionSettings(auth.tenantId),
    ]);
    const userId = auth.userId;
    const body = await this.prisma.tx(auth.tenantId, async (tx) => {
      const [maintenances, faults, workOrders, appointments] = await Promise.all([
        auth.permissions.has('maintenance.perform')
          ? tx.maintenance.findMany({
              // Önceki aylardan kalan yapılmamış bakımlar da pakete girer (web "Bakımlarım" ile aynı; ay/yıl dönümünde kaybolmaz).
              where: { deletedAt: null, elevator: { archivedAt: null }, AND: [{ OR: mineOr(userId) }, { OR: fieldPeriodOr(period) }] },
              select: syncMaintenanceSelect,
              orderBy: { id: 'asc' },
            })
          : Promise.resolve([]),
        auth.permissions.has('fault.claim')
          ? tx.fault.findMany({
              where: { assigneeId: userId, status: { in: ['ASSIGNED', 'IN_PROGRESS'] } },
              select: syncFaultSelect,
              orderBy: [{ trapped: 'desc' }, { createdAt: 'asc' }],
            })
          : Promise.resolve([]),
        auth.permissions.has('workorder.perform')
          ? tx.workOrder.findMany({
              where: {
                status: { in: [...WORK_ORDER_OPEN] },
                OR: [{ responsibleId: userId }, { members: { some: { userId, removedAt: null } } }],
              },
              select: syncWorkOrderSelect,
              orderBy: { id: 'asc' },
            })
          : Promise.resolve([]),
        auth.permissions.has('inspection.record')
          ? tx.inspectionAppointment.findMany({
              where: { technicianId: userId, status: 'PLANNED' },
              select: syncAppointmentSelect,
              orderBy: [{ plannedOn: 'asc' }, { id: 'asc' }],
            })
          : Promise.resolve([]),
      ]);
      // Asansörler: paketteki işlerin asansörleri + kişinin kartındaki (bakım/arıza teknisyeni olduğu) asansörler.
      // Havuzdaki arızanın asansörü pakete girmez (havuz çekim ister).
      const scope = await assignedElevatorIds(tx, userId, now);
      const cards = new Set(
        (
          await tx.elevator.findMany({
            where: {
              OR: [{ maintenanceTechnicianId: userId }, { faultTechnicianId: userId }],
              archivedAt: null,
            },
            select: { id: true },
          })
        ).map((e) => e.id),
      );
      const wanted = new Set<string>([
        ...maintenances.map((m) => m.elevatorId),
        ...faults.map((f) => f.elevatorId),
        ...workOrders.flatMap((w) => [
          ...w.elevatorIds,
          ...(w.createdElevatorId ? [w.createdElevatorId] : []),
        ]),
        ...appointments.map((a) => a.elevatorId),
        ...cards,
      ]);
      const elevatorIds = [...wanted].filter((id) => scope.has(id));
      const elevators = await tx.elevator.findMany({
        where: { id: { in: elevatorIds } },
        select: syncElevatorSelect,
        orderBy: { id: 'asc' },
      });
      const buildingIds = [
        ...new Set([...elevators.map((e) => e.buildingId), ...workOrders.map((w) => w.buildingId)]),
      ];
      const buildings = await tx.building.findMany({
        where: { id: { in: buildingIds } },
        select: syncBuildingSelect,
        orderBy: { id: 'asc' },
      });
      // Araç stoğu: kişinin araç deposu (fiyatsız).
      const depots = await tx.depot.findMany({
        where: { type: 'VEHICLE', userId, archivedAt: null },
        select: { id: true, name: true, plate: true },
      });
      const stock = depots.length
        ? await tx.stockBalance.findMany({
            where: { depotId: { in: depots.map((d) => d.id) }, quantity: { not: 0 } },
            select: syncStockSelect,
            orderBy: [{ material: { name: 'asc' } }],
          })
        : [];
      // Tahsilat yetkisi varsa paketteki carilerin açık bakiyesi (zamanıyla). Yetki yoksa cari bilgisi hiç inmez.
      let customers: { id: string; name: string; balance: string | null }[] = [];
      if (auth.permissions.has('payment.collect')) {
        const ids = [...new Set(buildings.map((b) => b.customerId))];
        const rows = await tx.customer.findMany({
          where: { id: { in: ids }, archivedAt: null, status: 'ACTIVE' },
          select: { id: true, name: true },
          orderBy: { id: 'asc' },
        });
        const b = await balancesOf(
          tx,
          rows.map((r) => r.id),
        );
        customers = rows.map((r) => ({
          id: r.id,
          name: r.name,
          balance: money(b.get(r.id) ?? null) ?? '0.00',
        }));
      }
      const faultViews = [];
      for (const f of faults) faultViews.push({ ...syncFaultView(f, userId, fcfg.targets), approvedParts: await approvedFaultParts(tx, f.id) });
      return {
        userId,
        period,
        maintenances: maintenances.map((m) => syncMaintenanceView(m, userId)),
        // Ar-Ge tur 6 kalanları: onaylı parçalar kapatma formuna hazır gelsin (fiyatsız; web saha ekranıyla aynı işlev).
        faults: faultViews,
        workOrders: workOrders.map((w) => syncWorkOrderView(w, userId)),
        inspectionAppointments: appointments.map(syncAppointmentView),
        elevators: elevators.map((e) => syncElevatorView(e, userId)),
        buildings: buildings.map(syncBuildingView),
        vehicleDepots: depots.map((d) => ({ id: d.id, name: d.name, plate: d.plate })),
        vehicleStock: stock.map(syncStockView),
        customers,
        templates: {
          maintenanceChecklist: mcfg.checklist,
          faultChecklist: fcfg.checklist,
          workOrderSteps: wcfg.stepTemplates,
          inspectionItems: wcfg.inspectionTemplates,
          inspectionBodies: icfg.bodies,
          maintenanceRules: {
            locationRequired: mcfg.locationRequired,
            qrRequired: mcfg.qrRequired,
            radiusM: mcfg.radiusM,
            redLabelBlocked: mcfg.redLabelBlocked,
          },
        },
      };
    });
    const etag = etagOf(body);
    // Bakiye zamanı ETag'e girmez (yalnız bakiye değişince paket değişir); oluşturma anı her yanıtta.
    return {
      etag,
      body: {
        ...body,
        generatedAt: now.toISOString(),
        balanceAsOf: auth.permissions.has('payment.collect') ? now.toISOString() : null,
      },
    };
  }

  async catalog(auth: AuthContext) {
    this.assertFieldUser(auth);
    const items = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.material.findMany({
        where: { archivedAt: null },
        select: syncMaterialSelect,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
    );
    const body = { items: items.map(syncMaterialView) };
    return { etag: etagOf(body), body: { ...body, generatedAt: new Date().toISOString() } };
  }
}
