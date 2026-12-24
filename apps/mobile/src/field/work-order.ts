import type { SyncBuilding, SyncWorkOrder, SyncWorkOrderStep } from './types';

/**
 * 24.12.2026 denetim (mobil-06) — iş emri ekranının saf mantığı. İş kuralı sunucudadır; buradakiler yalnız düğmelerin
 * ne zaman açılacağı ve web'deki teslim formuyla AYNI gövdenin kurulmasıdır (`deliverSchema`, packages/shared).
 */

/** Sunucudaki iş emri ayrıntısından uygulamanın kullandığı kısım (`GET /work-orders/:id`; çekim ister). */
export type WorkOrderLive = {
  id: string;
  number: string;
  type: 'REVISION' | 'INSTALLATION';
  title: string | null;
  status: string;
  startedAt: string | null;
  permissions: { field: boolean; deliver: boolean };
  building: { id: string; name: string; address: string | null; district: string | null; city: string | null; latitude: number | string | null; longitude: number | string | null; managerName: string | null; managerPhone: string | null };
  elevators: { id: string; code: string }[];
  steps: { id: string; position: number; title: string; required: boolean; status: SyncWorkOrderStep['status']; elevatorId: string | null; doneAt?: string | null }[];
  stepCounts: { required: number; requiredDone: number };
  delivery: { deliveredAt: string; receiverName: string | null; signed: boolean } | null;
};

const num = (v: number | string | null | undefined): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Tamamlanan iş emri saha paketinden çıkar (paket yalnız açık işleri taşır). Teslim, iş TAMAMLANDIKTAN sonra yapıldığı
 * için ekran bu durumda sunucudan okunan ayrıntıyla çizilir: paketteki iş emriyle aynı biçime çevrilir.
 */
export function workOrderFromLive(l: WorkOrderLive): { order: SyncWorkOrder; building: SyncBuilding } {
  return {
    order: {
      id: l.id,
      number: l.number,
      type: l.type,
      status: l.status,
      title: l.title ?? '',
      buildingId: l.building.id,
      elevatorIds: l.elevators.map((e) => e.id),
      createdElevatorId: null,
      responsibleIsMe: l.permissions.deliver,
      plannedStart: null,
      plannedEnd: null,
      startedAt: l.startedAt,
      steps: l.steps.map((s) => ({ id: s.id, position: s.position, title: s.title, required: s.required, status: s.status, elevatorId: s.elevatorId, doneAt: s.doneAt ?? null })),
    },
    building: {
      id: l.building.id,
      name: l.building.name,
      customerId: '',
      region: null,
      city: l.building.city,
      district: l.building.district,
      address: l.building.address,
      latitude: num(l.building.latitude),
      longitude: num(l.building.longitude),
      managerName: l.building.managerName,
      managerPhone: l.building.managerPhone,
    },
  };
}

export const STEP_PHOTO_MAX = 5;

export type DeliverDraft = { clientId: string; receiverName: string; managerInformed: boolean; signed: boolean; missingReason: string; warrantyMonths: string; note: string };

/** Web teslim formundaki "hazır" koşulu: teslim alan + yönetici bilgilendirildi + (imza ya da gerekçe) + garanti ayı. */
export function deliverProblems(d: DeliverDraft): ('receiver' | 'manager' | 'signature' | 'warranty')[] {
  const out: ('receiver' | 'manager' | 'signature' | 'warranty')[] = [];
  if (d.receiverName.trim().length < 2) out.push('receiver');
  if (!d.managerInformed) out.push('manager');
  if (!d.signed && d.missingReason.trim().length < 3) out.push('signature');
  if (!/^\d{1,3}$/.test(d.warrantyMonths) || Number(d.warrantyMonths) > 120) out.push('warranty');
  return out;
}

export function deliverBody(d: DeliverDraft, at: string) {
  return {
    clientId: d.clientId,
    receiverName: d.receiverName.trim(),
    managerInformed: true,
    signatureMissingReason: d.signed ? '' : d.missingReason.trim(),
    warrantyMonths: Number(d.warrantyMonths),
    note: d.note.trim(),
    deliveredAt: at,
  };
}

/** Telefondaki adım durumuna göre kalan zorunlu adım sayısı (kuyruktaki işaretler dahil edilmiş durumla çağrılır). */
export const requiredStepsLeft = (steps: Pick<SyncWorkOrderStep, 'required' | 'status'>[]) => steps.filter((s) => s.required && s.status === 'TODO').length;

/**
 * "İşi tamamla" ne zaman basılabilir: çekim var, sunucu "tamamlayabilir" diyor, iş sürüyor ve bu iş emrine ait bekleyen
 * kayıt kalmamış (aksi halde sunucu eksik adım görür; web'deki "önce bekleyen kayıtlar gönderilmeli" kuralı).
 */
export type CompleteState = 'HIDDEN' | 'OFFLINE' | 'SYNC_FIRST' | 'READY';
export function completeState(a: { online: boolean; live: Pick<WorkOrderLive, 'status' | 'permissions'> | null | undefined; pendingForOrder: number }): CompleteState {
  if (!a.online) return 'OFFLINE';
  if (!a.live || !a.live.permissions.deliver || a.live.status !== 'IN_PROGRESS') return 'HIDDEN';
  return a.pendingForOrder > 0 ? 'SYNC_FIRST' : 'READY';
}
