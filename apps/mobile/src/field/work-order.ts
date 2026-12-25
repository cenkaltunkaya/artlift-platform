import type { InspectionResult } from '@artlift/shared';
import type { OutboxItem } from '../offline/types';
import { effective } from './local-state';
import type { SyncBuilding, SyncCustomerTask, SyncInspection, SyncInspectionItem, SyncWorkOrder, SyncWorkOrderStep } from './types';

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
  elevators: { id: string; code: string; name?: string; driveType?: string | null }[];
  customerTasks?: SyncCustomerTask[];
  inspectionRequired?: boolean;
  inspection?: (SyncInspection & { override?: { reason: string } | null }) | null;
  entries?: WorkOrderEntry[];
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
      customerTasks: l.customerTasks,
      inspectionRequired: l.inspectionRequired,
      inspection: l.inspection,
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

// ---------------------------------------------------------------- Müşteri işleri, son muayene, malzeme, ek iş, geçmiş

/** Teslimden önce saha kaydına açık durumlar (sunucudaki FIELD_OPEN). */
export const FIELD_OPEN = ['TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD'];

/** Kuyrukta bekleyen (ya da veri okunduktan sonra gönderilmiş) işaret ekranda hemen görünür. */
export function customerTasksWithQueue(tasks: SyncCustomerTask[], outbox: OutboxItem[], dataAt: string | null) {
  const ops = effective(outbox, dataAt);
  return tasks.map((t) => {
    const mine = ops.filter((o) => o.path.endsWith(`/customer-tasks/${t.id}/mark`));
    const last = mine.at(-1);
    return { ...t, status: last ? (last.body as { status: SyncCustomerTask['status'] }).status : t.status, waiting: mine.some((o) => o.status !== 'SENT') };
  });
}

export type InspectionDraft = Record<string, { result: InspectionResult; value: string }>;
export type InspectionRow = SyncInspectionItem & { waiting: boolean; unsaved: boolean };

/** Madde cevapları: sunucudaki + kuyruktaki + telefonda henüz kaydedilmemiş (en yenisi geçerli). */
export function inspectionRows(ins: SyncInspection, outbox: OutboxItem[], dataAt: string | null, draft: InspectionDraft): InspectionRow[] {
  const queued: InspectionDraft = {};
  const waiting = new Set<string>();
  for (const o of effective(outbox, dataAt).filter((x) => /\/work-orders\/[^/]+\/inspection$/.test(x.path))) {
    const a = (o.body as { answers: InspectionDraft }).answers;
    Object.assign(queued, a);
    for (const id of Object.keys(a)) if (o.status !== 'SENT') waiting.add(id);
  }
  return ins.items.map((it) => ({ ...it, ...(queued[it.id] ?? {}), ...(draft[it.id] ?? {}), waiting: waiting.has(it.id) && !draft[it.id], unsaved: !!draft[it.id] }));
}

export const inspectionCounts = (rows: Pick<InspectionRow, 'result'>[]) => ({
  ok: rows.filter((r) => r.result === 'OK').length,
  notOk: rows.filter((r) => r.result === 'NOT_OK').length,
  unanswered: rows.filter((r) => !r.result).length,
});

/** Saha kaydı (geçmiş); yalnız çekim varken sunucudan okunur. Fiyat/maliyet taşımaz. */
export type WorkOrderEntry = {
  id: string;
  kind: 'ARRIVAL' | 'NOTE' | 'EXTRA_WORK' | 'STEP' | 'USAGE' | 'DISPATCH' | 'RETURN' | 'CUSTOMER_TASK' | 'INSPECTION' | 'ADDENDUM';
  text: string;
  data: Record<string, unknown>;
  stepId: string | null;
  photoFileIds: string[];
  locationStatus: string | null;
  distanceM: number | null;
  occurredAt: string;
  createdBy: { firstName: string; lastName: string } | null;
};
