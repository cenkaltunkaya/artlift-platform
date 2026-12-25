import type { BuildingLocationRefType, FieldLocation } from '@artlift/shared';
import { newClientId } from '../lib/ids';
import type { Outbox } from '../offline/outbox';
import type { OutboxFile } from '../offline/types';
import type { Draft, DraftPart } from './drafts';
import { NEW_FAULT_PATH, queuedFaultBody } from './new-fault';

/**
 * Saha işlemleri kuyruğa girer (çekim varsa hemen gider). Uçlar ve gövdeler web saha ekranlarıyla AYNIDIR
 * (apps/web/src/lib/maintenance.ts, faults, work-orders, inspections); iş kuralı sunucudadır.
 */
const at = () => new Date().toISOString();
const parts = (p: DraftPart[]) =>
  p.filter((x) => x.name.trim() && x.quantity > 0).map((x) => ({ materialId: x.materialId ?? null, name: x.name.trim(), quantity: x.quantity, unit: x.unit ?? null }));

const REF_TYPES = { maintenance: 'MAINTENANCE', fault: 'FAULT', workOrder: 'WORK_ORDER' } as const;
/** Kuyruktaki konum kaydının adresi (aynı bina için ikinci kez sorulmasın diye yerelde de bakılır). */
export const buildingLocationPath = (buildingId: string) => `/field/buildings/${buildingId}/location`;

/**
 * 19.12.2026 — ilk işlemde konum kaydı: başlatmadan ÖNCE kuyruğa girer (kuyruk sırayla gider; çekimsizde de çalışır).
 * Sunucu doğruluğu (≤ 50 m) ve "önceki konum" 10 dk kuralını `at` (işlem anı) ile yeniden denetler.
 */
export function saveBuildingLocation(o: Outbox, a: { buildingId: string; label: string; location: FieldLocation & { accuracy: number }; at: string; ref: { type: BuildingLocationRefType; id?: string } }) {
  return o.enqueue({
    clientId: newClientId(),
    action: 'OTHER',
    method: 'POST',
    path: buildingLocationPath(a.buildingId),
    body: { ...a.location, at: a.at, ref: a.ref },
    multipart: false,
    files: [],
    label: a.label,
    refType: REF_TYPES[a.ref.type],
    refId: a.ref.id ?? null,
  });
}

/** `confirmOpenFault`: asansör kartında açık arıza önce gösterildi, usta yine de bakımı seçti (web QR akışındaki "Yine de bakımı başlat"). */
export function startMaintenance(o: Outbox, a: { maintenanceId: string; code: string; label: string; method: 'QR' | 'MANUAL'; qrSkipReason: string; location: FieldLocation | null; at: string; confirmOpenFault?: boolean; qrPermissionId?: string }) {
  return o.enqueue({
    clientId: newClientId(),
    action: 'MAINTENANCE_START',
    method: 'POST',
    path: '/maintenance/start',
    body: { code: a.code, method: a.method, qrSkipReason: a.qrSkipReason, location: a.location, at: a.at, ...(a.confirmOpenFault ? { confirmOpenFault: true } : {}), ...(a.qrPermissionId ? { qrPermissionId: a.qrPermissionId } : {}) },
    multipart: false,
    files: [],
    label: a.label,
    refType: 'MAINTENANCE',
    refId: a.maintenanceId,
  });
}

/** `extra`: imza dosyası (`signatureFile`) gibi taslak dışında üretilen dosyalar. */
export function completeMaintenance(o: Outbox, id: string, label: string, d: Draft, extra: OutboxFile[] = []) {
  return o.enqueue({
    clientId: d.clientId,
    action: 'MAINTENANCE_COMPLETE',
    method: 'POST',
    path: `/maintenance/${id}/complete`,
    body: {
      answers: d.answers,
      parts: parts(d.parts),
      note: d.note.trim(),
      signerName: d.signerName.trim(),
      signatureMissingReason: d.signatureMissingReason.trim(),
      managerInformed: d.managerInformed,
      completedAt: at(),
    },
    multipart: true,
    files: [...d.photos, ...extra],
    label,
    refType: 'MAINTENANCE',
    refId: id,
  });
}

/**
 * 24.12.2026 — çekimsiz arıza açma (docs/01 B.4): web `/faults/new` ile aynı uç ve gövde + `clientId` (aynı kimlikle
 * ikinci istek yeni arıza açmaz) + `occurredAt` (telefonda açıldığı an). Arıza numarası sunucuda üretilir. Sunucu
 * reddederse kayıt her durumda ofise iletilir (`alwaysReport`): bildirilen arıza telefonda sessizce kalmaz.
 */
export function openFault(o: Outbox, a: { clientId: string; body: { elevatorId: string } & Record<string, unknown>; label: string; occurredAt: string }) {
  return o.enqueue({
    clientId: a.clientId,
    action: 'OTHER',
    method: 'POST',
    path: NEW_FAULT_PATH,
    body: queuedFaultBody(a.body, a.clientId, a.occurredAt),
    multipart: false,
    files: [],
    label: a.label,
    // Bağlı kayıt yok: aynı asansöre açılan iki ayrı arıza birbirinin "yenisi" sayılmasın (supersededByLater).
    refType: null,
    refId: null,
    alwaysReport: true,
    createdAt: a.occurredAt,
  });
}

/** 19.12.2026: "Gördüm" — ofis, mahsur kalmada teknisyenin işi görüp görmediğini bilir. */
export function seenFault(o: Outbox, id: string, label: string) {
  return o.enqueue({ clientId: newClientId(), action: 'OTHER', method: 'POST', path: `/faults/${id}/seen`, body: {}, multipart: false, files: [], label, refType: 'FAULT', refId: id });
}

/** Ar-Ge tur 6 kalanları: mahsur arızada "Yolcular kurtarıldı" (an basılan andır; çekimsizde kuyrukta bekler). */
export function rescueFault(o: Outbox, id: string, label: string, when = at()) {
  return o.enqueue({ clientId: newClientId(), action: 'OTHER', method: 'POST', path: `/faults/${id}/rescued`, body: { at: when }, multipart: false, files: [], label, refType: 'FAULT', refId: id });
}

export function departFault(o: Outbox, id: string, label: string) {
  return o.enqueue({ clientId: newClientId(), action: 'OTHER', method: 'POST', path: `/faults/${id}/depart`, body: {}, multipart: false, files: [], label, refType: 'FAULT', refId: id });
}

export function arriveFault(o: Outbox, a: { faultId: string; code: string; label: string; method: 'QR' | 'MANUAL'; qrSkipReason: string; location: FieldLocation | null; at: string; qrPermissionId?: string }) {
  return o.enqueue({
    clientId: newClientId(),
    action: 'FAULT_ARRIVE',
    method: 'POST',
    path: '/faults/arrive',
    body: { code: a.code, method: a.method, qrSkipReason: a.qrSkipReason, location: a.location, faultId: a.faultId, at: a.at, description: '', ...(a.qrPermissionId ? { qrPermissionId: a.qrPermissionId } : {}) },
    multipart: false,
    files: [],
    label: a.label,
    refType: 'FAULT',
    refId: a.faultId,
  });
}

export function completeFault(o: Outbox, id: string, label: string, d: Draft, extra: OutboxFile[] = []) {
  return o.enqueue({
    clientId: d.clientId,
    action: 'FAULT_COMPLETE',
    method: 'POST',
    path: `/faults/${id}/complete`,
    body: {
      faultyItems: d.faultyItems,
      runState: d.runState,
      cause: d.cause,
      parts: parts(d.parts),
      note: d.note.trim(),
      signerName: d.signerName.trim(),
      managerInformed: d.managerInformed,
      completedAt: at(),
      closeWithPendingParts: d.closeWithPendingParts,
    },
    multipart: true,
    files: [...d.photos, ...extra],
    label,
    refType: 'FAULT',
    refId: id,
  });
}

/** Acil parça talebi: kuyruk kimliği talebin `clientId`'sidir (tekrar gönderimde ikinci talep oluşmaz). */
export function requestParts(o: Outbox, faultId: string, label: string, clientId: string, lines: DraftPart[], note: string, photos: OutboxFile[]) {
  return o.enqueue({
    clientId,
    action: 'FAULT_PART_REQUEST',
    method: 'POST',
    path: `/faults/${faultId}/part-requests`,
    body: { clientId, requestedAt: at(), note: note.trim(), lines: parts(lines) },
    multipart: true,
    files: photos,
    label,
    refType: 'FAULT',
    refId: faultId,
  });
}

export function leaveSite(o: Outbox, id: string, label: string) {
  return o.enqueue({ clientId: newClientId(), action: 'OTHER', method: 'POST', path: `/faults/${id}/leave-site`, body: {}, multipart: false, files: [], label, refType: 'FAULT', refId: id });
}

/** Tur 6: fiyatlanmamış parça talebini geri çekme (web "Geri çek" ile aynı uç; kural sunucuda). */
export function withdrawPartRequest(o: Outbox, faultId: string, requestId: string, label: string) {
  return o.enqueue({
    clientId: newClientId(),
    action: 'OTHER',
    method: 'POST',
    path: `/fault-part-requests/${requestId}/withdraw`,
    body: { reason: '' },
    multipart: false,
    files: [],
    label,
    refType: 'FAULT',
    refId: faultId,
  });
}

export function arriveWorkOrder(o: Outbox, a: { workOrderId: string; label: string; method: 'QR' | 'MANUAL' | 'LOCATION'; code: string; location: FieldLocation | null; at: string }) {
  const clientId = newClientId();
  return o.enqueue({
    clientId,
    action: 'WORK_ORDER_ENTRY',
    method: 'POST',
    path: `/work-orders/${a.workOrderId}/arrive`,
    body: { clientId, method: a.method, code: a.code, qrSkipReason: '', location: a.location, occurredAt: a.at },
    multipart: false,
    files: [],
    label: a.label,
    refType: 'WORK_ORDER',
    refId: a.workOrderId,
  });
}

export function markStep(o: Outbox, workOrderId: string, stepId: string, label: string, status: 'DONE' | 'NOT_NEEDED' | 'TODO', reason: string, note: string, photos: OutboxFile[], clientId = newClientId()) {
  return o.enqueue({
    clientId,
    action: 'WORK_ORDER_ENTRY',
    method: 'POST',
    path: `/work-orders/${workOrderId}/steps/${stepId}/mark`,
    body: { clientId, status, reason: reason.trim(), note: note.trim(), occurredAt: at() },
    multipart: true,
    files: photos,
    label,
    refType: 'WORK_ORDER',
    refId: workOrderId,
  });
}

/**
 * mobil-06 — iş emri teslimi (web teslim formuyla aynı uç ve gövde; `deliverSchema`). `clientId` gövdededir: yanıtı kaybolan
 * teslim yeniden gönderilince sunucu ikinci kez teslim etmez (SMS/borç tekrarlanmaz). İmza isteğe bağlı `signature` dosyası.
 */
export function deliverWorkOrder(o: Outbox, workOrderId: string, label: string, body: { clientId: string } & Record<string, unknown>, signature: OutboxFile[]) {
  return o.enqueue({ clientId: body.clientId, action: 'WORK_ORDER_ENTRY', method: 'POST', path: `/work-orders/${workOrderId}/deliver`, body, multipart: true, files: signature, label, refType: 'WORK_ORDER', refId: workOrderId, alwaysReport: true });
}

type WoOp = { workOrderId: string; label: string; clientId: string };
const workOrderOp = (o: Outbox, a: WoOp, op: { method?: 'POST' | 'PUT'; path: string; body: Record<string, unknown>; files?: OutboxFile[]; multipart?: boolean; alwaysReport?: boolean }) =>
  o.enqueue({
    clientId: a.clientId,
    action: 'WORK_ORDER_ENTRY',
    method: op.method ?? 'POST',
    path: `/work-orders/${a.workOrderId}/${op.path}`,
    body: { clientId: a.clientId, ...op.body },
    multipart: !!op.multipart,
    files: op.files ?? [],
    label: a.label,
    refType: 'WORK_ORDER',
    refId: a.workOrderId,
    alwaysReport: op.alwaysReport,
  });

/**
 * mobil-06 — müşteri işi, son muayene cevapları, araçtan malzeme kullanımı ve ek iş: web saha ekranıyla aynı uç ve gövdeler.
 * `clientId` gövdededir; tekrar gönderimde sunucu ikinci kayıt yazmaz. Veri taşıyan kayıt reddedilirse ofise iletilir.
 */
export const markCustomerTask = (o: Outbox, a: WoOp, taskId: string, status: 'PENDING' | 'DONE') => workOrderOp(o, a, { path: `customer-tasks/${taskId}/mark`, body: { status } });
export const answerInspection = (o: Outbox, a: WoOp, answers: Record<string, { result: string; value: string }>) => workOrderOp(o, a, { method: 'PUT', path: 'inspection', body: { answers }, alwaysReport: true });
export const workOrderUsage = (o: Outbox, a: WoOp, lines: DraftPart[]) => workOrderOp(o, a, { path: 'usage', body: { parts: parts(lines), occurredAt: at() }, alwaysReport: true });
export const workOrderExtraWork = (o: Outbox, a: WoOp, text: string, photos: OutboxFile[]) => workOrderOp(o, a, { path: 'extra-work', body: { text: text.trim(), occurredAt: at() }, files: photos, multipart: true, alwaysReport: true });

export function workOrderNote(o: Outbox, workOrderId: string, label: string, text: string) {
  const clientId = newClientId();
  return o.enqueue({ clientId, action: 'WORK_ORDER_ENTRY', method: 'POST', path: `/work-orders/${workOrderId}/notes`, body: { clientId, text: text.trim() }, multipart: false, files: [], label, refType: 'WORK_ORDER', refId: workOrderId });
}

export function recordInspection(
  o: Outbox,
  clientId: string,
  label: string,
  data: { elevatorId: string; inspectedOn: string; labelColor: string; validUntil: string | null; bodyName: string; inspectorName: string; reportNo: string; note: string },
  files: OutboxFile[],
) {
  return o.enqueue({
    clientId,
    action: 'INSPECTION_RECORD',
    method: 'POST',
    path: '/inspections/record',
    body: { clientId, kind: 'ANNUAL', ...data },
    multipart: true,
    files,
    label,
    refType: 'ELEVATOR',
    refId: data.elevatorId,
  });
}

/**
 * T6 (19.12.2026) — "Günü başlat / bitir": web mesai kuyruğuyla aynı uç ve gövde (`/attendance/events`, `clientId` tekil).
 * Gönderim anındaki telefon saati (`sentAt`) kuyruk gönderirken eklenir (`offline/transport.ts`).
 */
export function recordAttendance(o: Outbox, a: { kind: 'CHECK_IN' | 'CHECK_OUT'; at: string; location: FieldLocation | null; label: string }) {
  const clientId = newClientId();
  return o.enqueue({
    clientId,
    action: 'ATTENDANCE',
    method: 'POST',
    path: '/attendance/events',
    body: { clientId, kind: a.kind, at: a.at, location: a.location },
    multipart: false,
    files: [],
    label: a.label,
    refType: null,
    refId: null,
  });
}

/** T6 — çekimsiz tahsilat: web tahsilat kuyruğuyla aynı uç ve gövde (`POST /payments`, `clientId` ile tek kayıt). */
export function collectPayment(o: Outbox, body: { clientId: string } & Record<string, unknown>, label: string) {
  return o.enqueue({ clientId: body.clientId, action: 'PAYMENT_FIELD', method: 'POST', path: '/payments', body, multipart: false, files: [], label, refType: null, refId: null });
}
