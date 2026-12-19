'use client';
import type {
  AppointmentStatus,
  DefectResponsibility,
  DefectStatus,
  En81Color,
  InspectionKind,
  InspectionSettings,
  InspectionSource,
  InspectionStatus,
  LabelColor,
  LabelStatus,
} from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, ApiError } from './api';
import type { StaffRef } from './types';

/**
 * Yıllık denetim takibi (Aşama 9). Tipler API yanıtlarının birebir karşılığıdır (apps/api/src/inspections/views.ts).
 */
export type ElevatorLabelRef = {
  id: string;
  code: string;
  name: string;
  labelColor: LabelColor;
  labelValidUntil: string | null;
  labelStatus: LabelStatus;
  daysLeft: number | null;
  /** Sarı/kırmızıda kusur giderme son tarihi ve kalan gün (geçtiyse eksi). */
  labelFixDeadline: string | null;
  fixDaysLeft: number | null;
};

export type FixState = 'OPEN' | 'SOON' | 'OVERDUE' | null;

export type OverviewRow = {
  elevator: ElevatorLabelRef;
  labelDate: string | null;
  building: { id: string; name: string; district?: string | null };
  customer: { id: string; name: string };
  maintenanceTechnician: StaffRef | null;
  lastInspection: { id: string; number: string; kind: InspectionKind; inspectedOn: string | null; labelColor: LabelColor; openDefects: number } | null;
  pendingApproval: number;
  awaitingFollowUp: boolean;
  fixDeadline: string | null;
  fixState: FixState;
  nextAppointment: AppointmentRef | null;
};

export type AppointmentRef = {
  id: string;
  plannedOn: string | null;
  timeWindow: string;
  bodyName: string;
  status: AppointmentStatus;
  technician: StaffRef | null;
};

export type OverviewPage = { items: OverviewRow[]; nextCursor: string | null; counts: Record<LabelStatus, number> };

export type InspectionListItem = {
  id: string;
  number: string;
  kind: InspectionKind;
  status: InspectionStatus;
  source: InspectionSource;
  inspectedOn: string | null;
  bodyName: string;
  labelColor: LabelColor;
  validUntil: string | null;
  fixDeadline: string | null;
  fixState: FixState;
  corrected: boolean;
  elevator: ElevatorLabelRef;
  building: { id: string; name: string };
  customer: { id: string; name: string };
  defectCount: number;
  openDefects: number;
  fileCount: number;
  createdBy: StaffRef | null;
  createdAt: string;
};

export type InspectionPage = { items: InspectionListItem[]; nextCursor: string | null; counts: { pendingApproval: number } };

export type Defect = {
  id: string;
  position: number;
  en81ItemId: string | null;
  customerTaskId: string | null;
  group: string;
  title: string;
  description: string;
  color: En81Color;
  responsibility: DefectResponsibility;
  status: DefectStatus;
  declineReason: string;
  note: string;
  photoFileId: string | null;
  fixedAt: string | null;
  quote: { id: string; number: string; status: string } | null;
};

export type InspectionFile = { id: string; name: string; mime: string; size?: number };

export type InspectionDetail = InspectionListItem & {
  inspectorName: string;
  reportNo: string;
  note: string;
  accompaniedBy: StaffRef | null;
  approvedBy: StaffRef | null;
  approvedAt: string | null;
  correction: { count: number; lastReason: string; at: string } | null;
  workOrder: { id: string; number: string } | null;
  followsInspection: { id: string; number: string; labelColor: LabelColor; inspectedOn: string | null; fixDeadline: string | null } | null;
  followUps: { id: string; number: string; labelColor: LabelColor; inspectedOn: string | null }[];
  files: InspectionFile[];
  defects: Defect[];
  appointment: { id: string; plannedOn: string | null; status: AppointmentStatus } | null;
  elevatorRunState: 'WORKING' | 'WAITING_PARTS' | 'NOT_WORKING';
  askOutOfService: boolean;
  history: { id: string; action: string; at: string; by: StaffRef | null; before: unknown; after: unknown }[];
  version: number;
  can: { approve: boolean; edit: boolean; correct: boolean; defects: boolean; quote: boolean };
  duplicate?: boolean;
};

export type Appointment = {
  id: string;
  elevator: { id: string; code: string; name: string };
  building: { id: string; name: string };
  customer: { id: string; name: string };
  plannedOn: string | null;
  timeWindow: string;
  bodyName: string;
  technician: StaffRef | null;
  status: AppointmentStatus;
  postponedFrom: string | null;
  cancelReason: string;
  note: string;
  inspection: { id: string; number: string } | null;
  managerSmsAt: string | null;
  version: number;
  createdAt: string;
  smsSent?: boolean;
};

/** Bina yöneticisinin gördüğü denetim kaydı: onaylı kayıtlar; iç not, gerekçe ve eşlik eden teknisyen yok. */
export type PortalInspection = {
  id: string;
  number: string;
  kind: InspectionKind;
  inspectedOn: string | null;
  bodyName: string;
  reportNo: string;
  labelColor: LabelColor;
  validUntil: string | null;
  fixDeadline: string | null;
  elevator: { id: string; code: string; name: string; labelColor: LabelColor; labelValidUntil: string | null; labelStatus: LabelStatus };
  files: InspectionFile[];
  defects: {
    id: string;
    group: string;
    title: string;
    color: En81Color;
    responsibility: DefectResponsibility;
    status: DefectStatus;
    photoFileId: string | null;
    quote: { id: string; number: string; status: string } | null;
  }[];
};

export const LABEL_STATUS_TONE: Record<LabelStatus, 'success' | 'warning' | 'danger' | 'neutral'> = {
  VALID: 'success',
  DUE_SOON: 'warning',
  EXPIRED: 'danger',
  NONE: 'neutral',
};

export const DEFECT_STATUS_TONE: Record<DefectStatus, 'neutral' | 'brand' | 'success' | 'warning' | 'danger'> = {
  OPEN: 'warning',
  QUOTED: 'brand',
  FIXED: 'success',
  DECLINED: 'neutral',
};

export const APPOINTMENT_STATUS_TONE: Record<AppointmentStatus, 'neutral' | 'brand' | 'success' | 'warning' | 'danger'> = {
  PLANNED: 'brand',
  POSTPONED: 'warning',
  DONE: 'success',
  CANCELLED: 'neutral',
};

export const inspectionFileUrl = (inspectionId: string, fileId: string) => `/api/v1/inspections/${inspectionId}/files/${fileId}`;
export const portalInspectionFileUrl = (inspectionId: string, fileId: string) => `/api/v1/portal/inspections/${inspectionId}/files/${fileId}`;

/** Denetim ayarları (kuruluş listesi, hatırlatma eşikleri): formlar ve etiket durumu hesabı için. */
export function useInspectionSettings(enabled = true) {
  return useQuery({
    queryKey: ['inspection-settings'],
    queryFn: () => api<InspectionSettings>('/settings/inspections'),
    staleTime: 5 * 60_000,
    enabled,
  });
}

// ---------------------------------------------------------------- Sahadan kayıt (çevrimdışı kuyruk)

/**
 * Teknisyenin denetim sonucu. Önce telefona yazılır, sonra gönderilir; çekim yoksa kuyrukta bekler.
 * `clientId` telefonda üretilir: tekrar gönderilse de sunucu ikinci kez kayıt açmaz.
 */
export type RecordOp = {
  clientId: string;
  elevatorId: string;
  label: string;
  data: {
    elevatorId: string;
    kind: 'ANNUAL' | 'FOLLOW_UP';
    inspectedOn: string;
    labelColor: LabelColor;
    bodyName: string;
    reportNo: string;
    note: string;
  };
  /** data URL (küçültülmüş JPEG) */
  photos: string[];
  createdAt: string;
};

const QUEUE = 'artlift.insp-outbox';
const EVENT = 'artlift-insp-outbox';
let memoryOnly: RecordOp[] = [];

export function recordQueue(): RecordOp[] {
  try {
    const stored = JSON.parse(localStorage.getItem(QUEUE) ?? '[]') as RecordOp[];
    return [...stored, ...memoryOnly.filter((m) => !stored.some((s) => s.clientId === m.clientId))];
  } catch {
    return memoryOnly;
  }
}

function writeQueue(list: RecordOp[]) {
  try {
    localStorage.setItem(QUEUE, JSON.stringify(list));
    memoryOnly = [];
  } catch {
    // Depolama dolu (büyük fotoğraflar): kayıt bu oturum boyunca bellekte bekler.
    memoryOnly = list;
  }
  window.dispatchEvent(new Event(EVENT));
}

const removeOp = (clientId: string) => writeQueue(recordQueue().filter((o) => o.clientId !== clientId));

async function sendRecord(op: RecordOp) {
  const form = new FormData();
  form.append('data', JSON.stringify({ ...op.data, clientId: op.clientId }));
  for (const [i, p] of op.photos.entries()) form.append('files', await (await fetch(p)).blob(), `denetim-${i + 1}.jpg`);
  return api<InspectionDetail>('/inspections/record', { method: 'POST', form });
}

/** Kaydı kuyruğa yazar ve göndermeyi dener. Çekim yoksa `queued: true`; sunucu reddederse kuyruktan çıkar ve hata fırlatır. */
export async function submitRecord(op: Omit<RecordOp, 'createdAt'>): Promise<{ queued: boolean; number?: string }> {
  const full: RecordOp = { ...op, createdAt: new Date().toISOString() };
  writeQueue([...recordQueue().filter((o) => o.clientId !== full.clientId), full]);
  try {
    const r = await sendRecord(full);
    removeOp(full.clientId);
    return { queued: false, number: r.number };
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) return { queued: true };
    removeOp(full.clientId);
    throw e;
  }
}

let flushing = false;
/** Bekleyen denetim kayıtlarını sırayla gönderir; çekim yoksa durur. Reddedilen kayıt kuyruktan çıkar. */
export async function flushRecordQueue(): Promise<{ sent: number; failed: number }> {
  if (flushing) return { sent: 0, failed: 0 };
  flushing = true;
  let sent = 0;
  let failed = 0;
  try {
    for (const op of recordQueue()) {
      try {
        await sendRecord(op);
        sent++;
        removeOp(op.clientId);
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) break;
        failed++;
        removeOp(op.clientId);
      }
    }
  } finally {
    flushing = false;
  }
  return { sent, failed };
}

export function useRecordQueue(): RecordOp[] {
  const [list, setList] = useState<RecordOp[]>([]);
  useEffect(() => {
    const update = () => setList(recordQueue());
    update();
    window.addEventListener(EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return list;
}

/** Form taslağı (asansör başına): ekran kapansa da seçimler ve fotoğraflar kaybolmaz. */
export type RecordDraft = {
  clientId: string;
  kind: 'ANNUAL' | 'FOLLOW_UP';
  inspectedOn: string;
  labelColor: LabelColor | null;
  bodyName: string;
  reportNo: string;
  note: string;
  photos: string[];
};

const draftKey = (elevatorId: string) => `artlift.insp-draft.${elevatorId}`;

export function loadRecordDraft(elevatorId: string): Partial<RecordDraft> | null {
  try {
    const raw = localStorage.getItem(draftKey(elevatorId));
    return raw ? (JSON.parse(raw) as Partial<RecordDraft>) : null;
  } catch {
    return null;
  }
}

export function saveRecordDraft(elevatorId: string, d: RecordDraft): boolean {
  try {
    localStorage.setItem(draftKey(elevatorId), JSON.stringify(d));
    return true;
  } catch {
    return false;
  }
}

export const clearRecordDraft = (elevatorId: string) => localStorage.removeItem(draftKey(elevatorId));
