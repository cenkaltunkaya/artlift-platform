import type { Prisma } from '../generated/prisma/client.js';
import { faultTargetMinutes, postponeDay, type FaultTargets } from '@artlift/shared';

/**
 * Aşama 14 (M.3): teknisyen saha paketi görünümleri. Mevcut görünüm fonksiyonları BİLEREK yeniden kullanılmaz; alanlar
 * tek tek seçilir. Pakette fiyat, maliyet, tutar ve iç not hiçbir düzeyde yoktur (bakiye hariç; o da yalnız
 * `payment.collect` ile). Yeni alan eklenirken içerik testi (`field-sync.test.ts`) derin tarama yapar.
 */

const dec = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const syncMaintenanceSelect = {
  id: true,
  elevatorId: true,
  period: true,
  status: true,
  startedAt: true,
  completedAt: true,
  performedById: true,
  assignedTechnicianId: true,
} as const satisfies Prisma.MaintenanceSelect;
export type SyncMaintenanceRow = Prisma.MaintenanceGetPayload<{ select: typeof syncMaintenanceSelect }>;
export const syncMaintenanceView = (m: SyncMaintenanceRow, userId: string) => ({
  id: m.id,
  elevatorId: m.elevatorId,
  period: m.period.toISOString().slice(0, 7),
  status: m.status,
  startedAt: m.startedAt,
  completedAt: m.completedAt,
  performedByMe: m.performedById === userId,
});

export const syncFaultSelect = {
  id: true,
  number: true,
  elevatorId: true,
  status: true,
  trapped: true,
  // Ar-Ge tur 8: hedef süre önceliği (mahsur / acil / normal)
  urgent: true,
  description: true,
  source: true,
  outOfHours: true,
  createdAt: true,
  assignedAt: true,
  departedAt: true,
  seenAt: true,
  arrivedAt: true,
  leftSiteAt: true,
  awaitingParts: true,
  // Ar-Ge tur 6 kalanları: mahsur arızada "Yolcular kurtarıldı" anı (kişi pakete girmez).
  rescuedAt: true,
  // 23.12.2026: ertelenen gün (hedef süre o günün 09:00'ından sayılır; neden pakete girmez).
  postponedUntil: true,
  // Tur 6 (telefon arıza ekranı): bildiren kişi ve parça talepleri web saha ekranıyla aynı görünsün.
  reporterName: true,
  reporterPhone: true,
  partRequests: {
    where: { deletedAt: null },
    select: {
      id: true,
      status: true,
      requestedAt: true,
      requestedById: true,
      lines: { select: { name: true, quantity: true, unit: true }, orderBy: { position: 'asc' } },
    },
    orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
  },
} as const satisfies Prisma.FaultSelect;
export type SyncFaultRow = Prisma.FaultGetPayload<{ select: typeof syncFaultSelect }>;
/** Parça talepleri fiyatsız ve notsuz (talep notu da pakete girmez); "Geri çek" için yalnız kendi talebi mi bilgisi. */
export const syncFaultView = (f: SyncFaultRow, userId: string, targets: FaultTargets) => {
  const { partRequests, ...rest } = f;
  return {
    ...rest,
    postponedUntil: postponeDay(f.postponedUntil),
    // Ar-Ge tur 8: sahaya varış hedefi (dk); telefon "kalan / gecikti" rozetini bununla hesaplar.
    targetMinutes: faultTargetMinutes(f, targets),
    partRequests: partRequests.map((r) => ({
      id: r.id,
      status: r.status,
      requestedAt: r.requestedAt,
      requestedByMe: r.requestedById === userId,
      lines: r.lines.map((l) => ({ name: l.name, quantity: Number(l.quantity.toFixed(3)), unit: l.unit })),
    })),
  };
};

export const syncWorkOrderSelect = {
  id: true,
  number: true,
  type: true,
  status: true,
  title: true,
  buildingId: true,
  elevatorIds: true,
  createdElevatorId: true,
  responsibleId: true,
  plannedStart: true,
  plannedEnd: true,
  startedAt: true,
  steps: {
    orderBy: { position: 'asc' },
    select: {
      id: true,
      position: true,
      title: true,
      required: true,
      status: true,
      elevatorId: true,
      doneAt: true,
    },
  },
  customerTasks: { orderBy: { position: 'asc' }, select: { id: true, title: true, status: true } },
  inspection: { select: { elevatorId: true, driveType: true, items: true, answers: true } },
} as const satisfies Prisma.WorkOrderSelect;
export type SyncWorkOrderRow = Prisma.WorkOrderGetPayload<{ select: typeof syncWorkOrderSelect }>;
/** mobil-06: başlatılmış son muayene formu (madde, bölüm, birim, cevap). Kim/ne zaman cevapladı pakete girmez. */
const syncInspectionView = (i: SyncWorkOrderRow['inspection']) => {
  if (!i) return null;
  const answers = (i.answers ?? {}) as Record<string, { result?: string; value?: string } | undefined>;
  return {
    elevatorId: i.elevatorId,
    driveType: i.driveType,
    items: ((i.items ?? []) as { id: string; section: string; title: string; unit: string | null }[]).map((it) => ({
      id: it.id,
      section: it.section,
      title: it.title,
      unit: it.unit,
      result: answers[it.id]?.result ?? null,
      value: answers[it.id]?.value ?? '',
    })),
  };
};
export const syncWorkOrderView = (w: SyncWorkOrderRow, userId: string) => ({
  id: w.id,
  number: w.number,
  type: w.type,
  status: w.status,
  title: w.title,
  buildingId: w.buildingId,
  elevatorIds: w.elevatorIds,
  createdElevatorId: w.createdElevatorId,
  responsibleIsMe: w.responsibleId === userId,
  plannedStart: day(w.plannedStart),
  plannedEnd: day(w.plannedEnd),
  startedAt: w.startedAt,
  steps: w.steps.map((s) => ({
    id: s.id,
    position: s.position,
    title: s.title,
    required: s.required,
    status: s.status,
    elevatorId: s.elevatorId,
    doneAt: s.doneAt,
  })),
  // mobil-06: müşteri işleri ve son muayene formu çekimsizde de işaretlenebilsin.
  customerTasks: w.customerTasks.map((x) => ({ id: x.id, title: x.title, status: x.status })),
  inspectionRequired: w.type === 'INSTALLATION',
  inspection: syncInspectionView(w.inspection),
});

export const syncAppointmentSelect = {
  id: true,
  elevatorId: true,
  plannedOn: true,
  timeWindow: true,
  bodyName: true,
  status: true,
} as const satisfies Prisma.InspectionAppointmentSelect;
export type SyncAppointmentRow = Prisma.InspectionAppointmentGetPayload<{
  select: typeof syncAppointmentSelect;
}>;
export const syncAppointmentView = (a: SyncAppointmentRow) => ({
  id: a.id,
  elevatorId: a.elevatorId,
  plannedOn: day(a.plannedOn),
  timeWindow: a.timeWindow,
  bodyName: a.bodyName,
  status: a.status,
});

export const syncElevatorSelect = {
  id: true,
  code: true,
  name: true,
  type: true,
  buildingId: true,
  driveType: true,
  lifecycle: true,
  runState: true,
  labelColor: true,
  labelValidUntil: true,
  maintenanceTechnicianId: true,
  faultTechnicianId: true,
  archivedAt: true,
} as const satisfies Prisma.ElevatorSelect;
export type SyncElevatorRow = Prisma.ElevatorGetPayload<{ select: typeof syncElevatorSelect }>;
export const syncElevatorView = (e: SyncElevatorRow, userId: string) => ({
  id: e.id,
  code: e.code,
  name: e.name,
  type: e.type,
  buildingId: e.buildingId,
  driveType: e.driveType,
  lifecycle: e.lifecycle,
  runState: e.runState,
  labelColor: e.labelColor,
  labelValidUntil: day(e.labelValidUntil),
  maintenanceTechnicianIsMe: e.maintenanceTechnicianId === userId,
  faultTechnicianIsMe: e.faultTechnicianId === userId,
  archived: !!e.archivedAt,
});

export const syncBuildingSelect = {
  id: true,
  name: true,
  customerId: true,
  region: true,
  city: true,
  district: true,
  address: true,
  latitude: true,
  longitude: true,
  managerName: true,
  managerPhone: true,
} as const satisfies Prisma.BuildingSelect;
export type SyncBuildingRow = Prisma.BuildingGetPayload<{ select: typeof syncBuildingSelect }>;
export const syncBuildingView = (b: SyncBuildingRow) => ({
  id: b.id,
  name: b.name,
  customerId: b.customerId,
  region: b.region,
  city: b.city,
  district: b.district,
  address: b.address,
  latitude: dec(b.latitude),
  longitude: dec(b.longitude),
  managerName: b.managerName,
  managerPhone: b.managerPhone,
});

/** Araç stoğu: yalnız malzeme kimliği/kodu/adı/birimi ve miktar (alış/satış fiyatı yok). */
export const syncStockSelect = {
  materialId: true,
  quantity: true,
  material: { select: { code: true, name: true, unit: true } },
} as const satisfies Prisma.StockBalanceSelect;
export type SyncStockRow = Prisma.StockBalanceGetPayload<{ select: typeof syncStockSelect }>;
export const syncStockView = (r: SyncStockRow) => ({
  materialId: r.materialId,
  code: r.material.code,
  name: r.material.name,
  unit: r.material.unit,
  quantity: r.quantity.toFixed(3),
});

/** Malzeme kataloğu (fiyat ve maliyet yok). */
export const syncMaterialSelect = {
  id: true,
  code: true,
  name: true,
  unit: true,
  category: true,
  brand: true,
  barcode: true,
  showInField: true,
} as const satisfies Prisma.MaterialSelect;
export type SyncMaterialRow = Prisma.MaterialGetPayload<{ select: typeof syncMaterialSelect }>;
export const syncMaterialView = (m: SyncMaterialRow) => ({ ...m });

/** İçerik denetimi: yanıtta olmaması gereken anahtarlar (fiyat/maliyet/tutar/iç not). Testler ve geliştirme denetimi kullanır. */
export const FORBIDDEN_SYNC_KEYS = [
  'price',
  'cost',
  'amount',
  'unitCost',
  'note',
  'purchasePrice',
  'salePrice',
  'grandTotal',
  'total',
  'vatRate',
];

/** Derin tarama: yasaklı anahtar varsa yolunu döner (yoksa null). Bakiye (`balance`) ayrıca yalnız tahsilat izniyle eklenir. */
export function findForbiddenKey(value: unknown, path = '$'): string | null {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findForbiddenKey(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    for (const [k, v] of Object.entries(value)) {
      if (
        FORBIDDEN_SYNC_KEYS.some(
          (f) => k.toLowerCase() === f.toLowerCase() || k.toLowerCase().endsWith(f.toLowerCase()),
        )
      )
        return `${path}.${k}`;
      const hit = findForbiddenKey(v, `${path}.${k}`);
      if (hit) return hit;
    }
  }
  return null;
}
