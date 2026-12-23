'use client';
import type {
  DriveType,
  En81Color,
  HoldReason,
  InspectionResult,
  StepStatus,
  StockUnit,
  WorkOrderPriority,
  WorkOrderStatus,
  WorkOrderType,
} from '@artlift/shared';
import { useEffect, useState } from 'react';
import { api, ApiError } from './api';
import type { StaffRef } from './types';

/**
 * Revizyon ve montaj iş emirleri (Aşama 8). Tüm tipler API yanıtlarının birebir karşılığıdır;
 * maliyet alanları (`costs`, `unitCost`, `cost`, `quoteNetTotal`) yalnızca workorder.view_cost olana gelir.
 */
export type WorkOrderListItem = {
  id: string;
  number: string;
  type: WorkOrderType;
  status: WorkOrderStatus;
  /** Aktif şantiye önceliği (24.12.2026). */
  priority: WorkOrderPriority;
  holdReason: HoldReason | null;
  title: string;
  customer: { id: string; name: string };
  building: { id: string; name: string; district: string | null; city: string | null };
  elevators: { id: string; code: string; name: string }[];
  responsible: StaffRef | null;
  memberCount: number;
  plannedStart: string | null;
  plannedEnd: string | null;
  overdue: boolean;
  daysOverdue: number;
  /** Planlanan bitişe kalan gün (bugün 0, geçmişte eksi); bitiş yoksa null. */
  daysLeft: number | null;
  startedAt: string | null;
  completedAt: string | null;
  deliveredAt: string | null;
  acknowledged: boolean;
  billingStatus: string | null;
  steps: { total: number; done: number; required: number; requiredDone: number };
  pendingCustomerTasks: number;
  /** Açık işte merkez depo teklifteki malzemeyi karşılamıyor. */
  materialMissing: boolean;
  quote: { id: string; number: string; revision: number } | null;
  createdAt: string;
  version: number;
  quoteNetTotal?: string | null;
};

export type WorkOrderPage = {
  items: WorkOrderListItem[];
  nextCursor: string | null;
  counts: Record<string, number>;
  /** Bölüm (`section`) verilince toplam kayıt. */
  total?: number;
};

export type WorkOrderStep = {
  id: string;
  position: number;
  title: string;
  required: boolean;
  source: 'TEMPLATE' | 'EN81' | 'EXTRA';
  templateId: string | null;
  en81ItemId: string | null;
  elevatorId: string | null;
  color: En81Color | null;
  status: StepStatus;
  reason: string;
  note: string;
  doneAt: string | null;
  doneBy: StaffRef | null;
  photoFileIds: string[];
};

export type WorkOrderMaterial = {
  id: string;
  material: { id: string; code: string; name: string; unit: StockUnit };
  quoted: number;
  dispatched: number;
  returned: number;
  onSite: number;
  vehicleUsed: number;
  used: number;
  centralAvailable: number;
  toDispatch: number;
  missing: number;
  outOfQuote: boolean;
  unitCost?: string | null;
  cost?: string | null;
};

export type InspectionRow = {
  id: string;
  section: 'common' | DriveType;
  title: string;
  unit: string | null;
  result: InspectionResult | null;
  value: string;
};

export type WorkOrderInspection = {
  id: string;
  elevatorId: string;
  driveType: DriveType;
  items: InspectionRow[];
  summary: { total: number; ok: number; notOk: number; na: number; unanswered: number };
  override: { reason: string; at: string; by: StaffRef | null } | null;
  notifiedBody: {
    date: string;
    bodyName: string;
    result: 'GREEN' | 'BLUE' | 'YELLOW' | 'RED';
    note: string;
    documentFileId: string | null;
  } | null;
};

export type WorkOrderEntry = {
  id: string;
  kind:
    | 'ARRIVAL'
    | 'NOTE'
    | 'EXTRA_WORK'
    | 'STEP'
    | 'USAGE'
    | 'DISPATCH'
    | 'RETURN'
    | 'CUSTOMER_TASK'
    | 'INSPECTION'
    | 'ADDENDUM';
  text: string;
  data: Record<string, unknown>;
  stepId: string | null;
  photoFileIds: string[];
  locationStatus: string | null;
  distanceM: number | null;
  occurredAt: string;
  createdAt: string;
  createdBy: StaffRef | null;
};

export type WorkOrderDetail = {
  id: string;
  number: string;
  type: WorkOrderType;
  status: WorkOrderStatus;
  priority: WorkOrderPriority;
  holdReason: HoldReason | null;
  holdNote: string;
  heldAt: string | null;
  title: string;
  reason: string;
  customer: { id: string; name: string; status: 'ACTIVE' | 'PROSPECT' };
  building: {
    id: string;
    name: string;
    address: string | null;
    district: string | null;
    city: string | null;
    latitude: number | null;
    longitude: number | null;
    managerName: string | null;
    managerPhone: string | null;
  };
  elevators: {
    id: string;
    code: string;
    name: string;
    type: string;
    driveType: DriveType | null;
    lifecycle: 'ACTIVE' | 'INSTALLING';
    warrantyUntil: string | null;
    lastRevisionAt: string | null;
    archivedAt: string | null;
  }[];
  createdElevatorId: string | null;
  quote: { id: string; number: string; revision: number } | null;
  extraQuotes: { id: string; number: string; revision: number; status: string; type: string }[];
  maintenanceQuoteId: string | null;
  responsible: StaffRef | null;
  members: { id: string; role: 'RESPONSIBLE' | 'HELPER'; user: StaffRef & { phone: string } }[];
  plannedStart: string | null;
  plannedEnd: string | null;
  overdue: boolean;
  startedAt: string | null;
  completedAt: string | null;
  completedBy: StaffRef | null;
  stepCounts: { total: number; done: number; required: number; requiredDone: number };
  steps: WorkOrderStep[];
  customerTasks: {
    id: string;
    position: number;
    title: string;
    status: 'PENDING' | 'DONE';
    doneAt: string | null;
    doneBy: StaffRef | null;
  }[];
  materials: WorkOrderMaterial[];
  materialMissing: boolean;
  inspection: WorkOrderInspection | null;
  inspectionRequired: boolean;
  delivery: {
    deliveredAt: string;
    deliveredBy: StaffRef | null;
    receiverName: string;
    signed: boolean;
    signatureFileId: string | null;
    signatureMissingReason: string;
    managerInformed: boolean;
    managerSmsAt: string | null;
    note: string;
    warrantyUntil: string | null;
    ack: { at: string; by: StaffRef | null } | null;
  } | null;
  billingStatus: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  entries: WorkOrderEntry[];
  permissions: { field: boolean; manage: boolean; deliver: boolean; responsible: boolean };
  createdBy: StaffRef | null;
  createdAt: string;
  updatedAt: string;
  version: number;
  costs?: {
    quoteNetTotal: string | null;
    quoteCostTotal: string | null;
    extraQuotesNetTotal: string;
    materialCost: string;
    outOfQuoteMaterialCost: string;
  };
};

/** Bina yöneticisinin gördüğü iş emri: fiyat, maliyet, malzeme ve iç not yoktur. */
export type PortalWorkOrder = {
  id: string;
  number: string;
  type: WorkOrderType;
  status: WorkOrderStatus;
  holdReason: HoldReason | null;
  title: string;
  building: { id: string; name: string };
  elevators: { id: string; code: string; name: string }[];
  plannedStart: string | null;
  plannedEnd: string | null;
  startedAt: string | null;
  completedAt: string | null;
  steps: { done: number; total: number };
  customerTasks: { id: string; title: string; status: 'PENDING' | 'DONE' }[];
  pendingCustomerTasks: { id: string; title: string }[];
  delivery: {
    deliveredAt: string;
    receiverName: string;
    signed: boolean;
    warrantyUntil: string | null;
    acknowledgedAt: string | null;
    acknowledgedBy: { firstName: string; lastName: string } | null;
  } | null;
  canAcknowledge: boolean;
  hasDeliveryPdf: boolean;
};

export type WorkOrderSettingsView = {
  stepTemplates: Record<WorkOrderType, { id: string; title: string; required: boolean }[]>;
  en81Items: { id: string; group: string; title: string; description: string; color: En81Color }[];
  customerTaskTemplates: { id: string; title: string }[];
  inspectionTemplates: Record<'common' | DriveType, { id: string; title: string; unit: string | null }[]>;
  warrantyMonths: number;
};

export const WORK_ORDER_STATUS_TONE: Record<
  WorkOrderStatus,
  'neutral' | 'brand' | 'success' | 'warning' | 'danger'
> = {
  TO_PLAN: 'neutral',
  PLANNED: 'brand',
  IN_PROGRESS: 'brand',
  ON_HOLD: 'warning',
  COMPLETED: 'success',
  DELIVERED: 'success',
  CANCELLED: 'neutral',
};

/** EN 81-20 madde rengi: mavi hafif kusur, sarı kusurlu, kırmızı güvensiz (renk her temada aynı). */
export const EN81_DOT: Record<En81Color, string> = {
  BLUE: 'bg-label-blue',
  YELLOW: 'bg-label-yellow',
  RED: 'bg-label-red',
};

export const fileUrl = (workOrderId: string, fileId: string) =>
  `/api/v1/work-orders/${workOrderId}/files/${fileId}`;

/** Teslimden önce saha işlemlerine açık durumlar. */
export const FIELD_OPEN: WorkOrderStatus[] = ['TO_PLAN', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD'];

/** Şantiye ertelenebilir mi (sunucuyla aynı kural): planlanmış ya da beklemede, hiç başlamamış, başlangıç tarihi var. */
export const canPostponeWorkOrder = (w: { status: WorkOrderStatus; startedAt: string | null; plannedStart: string | null }) =>
  (w.status === 'PLANNED' || w.status === 'ON_HOLD') && !w.startedAt && !!w.plannedStart;

// ---------------------------------------------------------------- Çevrimdışı gönderim kuyruğu

/**
 * Saha kaydı (adım, varış, ek iş, malzeme kullanımı, müşteri işi, muayene cevabı). Her kayıt istemcide üretilen
 * tekil `clientId` ile gönderilir: çekim gidip gelince tekrar gönderilse de sunucu ikinci kez yazmaz.
 */
export type FieldOp = {
  clientId: string;
  workOrderId: string;
  kind: 'step' | 'arrive' | 'extra' | 'usage' | 'task' | 'inspection' | 'note';
  path: string;
  method: 'POST' | 'PUT';
  data: Record<string, unknown>;
  /** Çok parçalı gönderim ("data" + "photos") */
  multipart?: boolean;
  photos?: string[];
  occurredAt: string;
  /** Ekranda bekleyen durumu göstermek için */
  stepId?: string;
  taskId?: string;
  label: string;
};

const QUEUE = 'artlift.wo-outbox';
const EVENT = 'artlift-wo-outbox';
/** Telefona yazılamayan (depolama dolu) kayıtlar oturum boyunca bellekte bekler. */
let memoryOnly: FieldOp[] = [];

export function fieldQueue(): FieldOp[] {
  try {
    const stored = JSON.parse(localStorage.getItem(QUEUE) ?? '[]') as FieldOp[];
    return [...stored, ...memoryOnly.filter((m) => !stored.some((s) => s.clientId === m.clientId))];
  } catch {
    return memoryOnly;
  }
}

function writeQueue(list: FieldOp[]) {
  try {
    localStorage.setItem(QUEUE, JSON.stringify(list));
    memoryOnly = [];
  } catch {
    // Depolama dolu (çok fotoğraf): fotoğraflı kayıtlar bellekte kalır.
    memoryOnly = list;
  }
  window.dispatchEvent(new Event(EVENT));
}

const remove = (clientId: string) => writeQueue(fieldQueue().filter((o) => o.clientId !== clientId));

async function dataUrlToBlob(url: string): Promise<Blob> {
  return (await fetch(url)).blob();
}

async function send(op: FieldOp) {
  const data = { ...op.data, clientId: op.clientId, occurredAt: op.occurredAt };
  if (op.multipart) {
    const form = new FormData();
    form.append('data', JSON.stringify(data));
    for (const [i, p] of (op.photos ?? []).entries())
      form.append('photos', await dataUrlToBlob(p), `foto-${i + 1}.jpg`);
    return api(op.path, { method: op.method, form });
  }
  // Varış/kullanım dışındaki şemalar occurredAt almaz; sunucu bilinmeyen alanı yok sayar.
  return api(op.path, { method: op.method, body: data });
}

export const newClientId = () => crypto.randomUUID();

/**
 * Saha kaydını önce telefona yazar, sonra göndermeyi dener. Çekim yoksa kuyrukta bekler (queued: true).
 * Sunucu kaydı reddederse (ör. iş teslim edildi) kuyruktan çıkarılır ve hata fırlatılır.
 */
export async function submitField(
  op: Omit<FieldOp, 'clientId' | 'occurredAt'> & { clientId?: string },
): Promise<{ queued: boolean }> {
  const full: FieldOp = {
    ...op,
    clientId: op.clientId ?? newClientId(),
    occurredAt: new Date().toISOString(),
  };
  writeQueue([...fieldQueue(), full]);
  try {
    await send(full);
    remove(full.clientId);
    return { queued: false };
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) return { queued: true };
    remove(full.clientId);
    throw e;
  }
}

let flushing = false;
/** Bekleyen saha kayıtlarını sırayla gönderir; çekim yoksa durur. Reddedilen kayıt kuyruktan çıkar. */
export async function flushFieldQueue(): Promise<{ sent: number; failed: number; workOrderIds: string[] }> {
  if (flushing) return { sent: 0, failed: 0, workOrderIds: [] };
  flushing = true;
  let sent = 0;
  let failed = 0;
  const ids = new Set<string>();
  try {
    for (const op of fieldQueue()) {
      try {
        await send(op);
        sent++;
        ids.add(op.workOrderId);
        remove(op.clientId);
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) break;
        failed++;
        ids.add(op.workOrderId);
        remove(op.clientId);
      }
    }
  } finally {
    flushing = false;
  }
  return { sent, failed, workOrderIds: [...ids] };
}

/** Kuyruktaki kayıtlar (isteğe bağlı olarak tek iş emrinin); değiştikçe yeniden çizilir. */
export function useFieldQueue(workOrderId?: string): FieldOp[] {
  const [list, setList] = useState<FieldOp[]>([]);
  useEffect(() => {
    const update = () => setList(fieldQueue().filter((o) => !workOrderId || o.workOrderId === workOrderId));
    update();
    window.addEventListener(EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, [workOrderId]);
  return list;
}

/** Fotoğrafı telefonda küçültüp data URL olarak verir (taslak ve kuyruk için). */
export { compressImage } from './maintenance';
