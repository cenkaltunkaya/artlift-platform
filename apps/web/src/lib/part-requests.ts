'use client';
import type { FaultStatus, PartRequestStatus, QuoteUnit, RunState, StockUnit } from '@artlift/shared';
import { useEffect, useState } from 'react';
import { api, ApiError } from './api';
import type { QuoteDetail } from './quotes';

/**
 * Ek istekler 1 — sahadan acil parça talebi. Kararlar: docs/01-gereksinimler.md "B.1 Acil parça talebi".
 * Saha (teknisyen) görünümünde fiyat, maliyet ve teklif bilgisi yoktur; ofis görünümü ayrı tiptir.
 */

type UserRef = { id: string; firstName: string; lastName: string };

export type PartRequestLine = {
  id: string;
  position: number;
  materialId: string | null;
  name: string;
  quantity: number;
  unit: StockUnit | null;
};

/** Teknisyenin gördüğü talep (fiyatsız). */
export type FieldPartRequest = {
  id: string;
  faultId: string;
  status: PartRequestStatus;
  requestedAt: string;
  receivedAt: string;
  note: string;
  photoFileIds: string[];
  late: boolean;
  quotedAt: string | null;
  decidedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  installedAt: string | null;
  requestedBy: UserRef;
  lines: PartRequestLine[];
  version: number;
};

/** Kapatma formunu dolduran onaylı parçalar (fiyatsız). */
export type ApprovedPart = {
  materialId: string | null;
  name: string;
  quantity: number;
  unit: StockUnit | null;
  partRequestId: string;
};

/** Ofis listesi ve şerit satırı. */
export type PartRequestListItem = {
  id: string;
  status: PartRequestStatus;
  late: boolean;
  requestedAt: string;
  minutesWaiting: number;
  fault: { id: string; number: string; trapped: boolean; status: FaultStatus };
  elevator: { id: string; code: string; name: string };
  building: { id: string; name: string };
  customer: { id: string; name: string };
  requestedBy: UserRef;
  claimedBy: UserRef | null;
  claimedAt: string | null;
  lineCount: number;
  unregisteredCount: number;
  quote: { id: string; number: string; revision: number; status: string; grandTotal: string } | null;
};

export type PartRequestPage = {
  items: PartRequestListItem[];
  nextCursor: string | null;
  counts: { AWAITING_PRICE: number; QUOTED: number; APPROVED: number };
};

export type PartRequestStrip = { count: number; items: PartRequestListItem[] };

export type PartRequestWarning = 'NO_SMS_PHONE' | 'LATE_REQUEST' | 'NOT_IN_VEHICLE' | 'IN_WARRANTY';

/** Ofis talep ekranı. */
export type PartRequestDetail = Omit<FieldPartRequest, 'lines'> & {
  claimedBy: UserRef | null;
  claimedAt: string | null;
  escalatedAt: string | null;
  cancelledBy: UserRef | null;
  minutesWaiting: number;
  lines: (PartRequestLine & {
    material: { id: string; code: string; name: string; archived: boolean } | null;
    unregistered: boolean;
    /** Teknisyenin aracındaki adet; aracı yoksa null */
    vehicleQuantity: number | null;
  })[];
  vehicleDepot: { id: string; name: string; plate?: string | null } | null;
  fault: {
    id: string;
    number: string;
    status: FaultStatus;
    trapped: boolean;
    description: string;
    arrivedAt: string | null;
    leftSiteAt: string | null;
    assignee: UserRef | null;
  };
  elevator: { id: string; code: string; name: string; runState: RunState; warranty?: { active: boolean; until: string | null; daysLeft: number | null } };
  building: { id: string; name: string; region: string | null; managerName: string | null };
  customer: { id: string; name: string };
  recentFaults: {
    id: string;
    number: string;
    status: FaultStatus;
    trapped: boolean;
    cause: string | null;
    createdAt: string;
    resolvedAt: string | null;
    description: string;
  }[];
  proposal:
    | {
        materialId: string | null;
        name: string;
        quantity: number;
        unit: QuoteUnit;
        unitPrice: string | null;
        vatRate: string;
        unregistered: boolean;
      }[]
    | null;
  quote: QuoteDetail | null;
  sms: { sms: boolean; phone: string | null };
  warnings: PartRequestWarning[];
};

/** Talep "açık" mı (teknisyen "Sonra döneceğim" diyebilir). */
export const OPEN_REQUEST: PartRequestStatus[] = ['AWAITING_PRICE', 'QUOTED', 'APPROVED'];
/** Onay bekleyen (rozet, kapatma uyarısı). */
export const PENDING_REQUEST: PartRequestStatus[] = ['AWAITING_PRICE', 'QUOTED'];

export const PART_REQUEST_TONE: Record<
  PartRequestStatus,
  'neutral' | 'brand' | 'success' | 'warning' | 'danger'
> = {
  AWAITING_PRICE: 'warning',
  QUOTED: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  WITHDRAWN: 'neutral',
  CANCELLED: 'neutral',
  INSTALLED: 'success',
};

export const newClientId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : // Güvenli olmayan bağlamda (ör. yerel ağ adresi) randomUUID yoktur; RFC 4122 v4 biçiminde üretilir.
      'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = crypto.getRandomValues(new Uint8Array(1))[0]! & 15;
        return (c === 'x' ? r : (r & 3) | 8).toString(16);
      });

// ---------------------------------------------------------------- Taslak ve çevrimdışı kuyruk

/** Telefonda tutulan talep taslağı (arıza başına): çekim olmasa da seçimler kaybolmaz. */
export type PartRequestDraft = {
  clientId: string;
  parts: { materialId?: string | null; name: string; quantity: number; unit?: StockUnit | null }[];
  note: string;
  photos: string[];
};

export const emptyPartRequestDraft = (): PartRequestDraft => ({
  clientId: newClientId(),
  parts: [],
  note: '',
  photos: [],
});

const draftKey = (faultId: string) => `artlift.prdraft.${faultId}`;

export function loadPartRequestDraft(faultId: string): PartRequestDraft | null {
  try {
    const raw = localStorage.getItem(draftKey(faultId));
    return raw ? { ...emptyPartRequestDraft(), ...(JSON.parse(raw) as Partial<PartRequestDraft>) } : null;
  } catch {
    return null;
  }
}
export function savePartRequestDraft(faultId: string, d: PartRequestDraft): boolean {
  try {
    localStorage.setItem(draftKey(faultId), JSON.stringify(d));
    return true;
  } catch {
    return false;
  }
}
export const clearPartRequestDraft = (faultId: string) => {
  try {
    localStorage.removeItem(draftKey(faultId));
  } catch {
    /* gizli sekme */
  }
};

/** Çekim yokken "Onaya gönder"e basılmış talep. Aynı clientId ile tekrar gönderilirse sunucu ikinci talep açmaz. */
export type PartRequestOp = PartRequestDraft & { faultId: string; requestedAt: string; label: string };

const QUEUE = 'artlift.pr-outbox';
const EVENT = 'artlift-pr-outbox';
let memoryOnly: PartRequestOp[] = [];

export function partRequestQueue(): PartRequestOp[] {
  try {
    const stored = JSON.parse(localStorage.getItem(QUEUE) ?? '[]') as PartRequestOp[];
    return [...stored, ...memoryOnly.filter((m) => !stored.some((s) => s.clientId === m.clientId))];
  } catch {
    return memoryOnly;
  }
}
function writeQueue(list: PartRequestOp[]) {
  try {
    localStorage.setItem(QUEUE, JSON.stringify(list));
    memoryOnly = [];
  } catch {
    memoryOnly = list; // depolama dolu (büyük fotoğraf): bu oturumda bellekte bekler
  }
  window.dispatchEvent(new Event(EVENT));
}

async function sendOp(op: PartRequestOp): Promise<FieldPartRequest & { duplicate: boolean }> {
  const form = new FormData();
  form.append(
    'data',
    JSON.stringify({
      clientId: op.clientId,
      requestedAt: op.requestedAt,
      note: op.note.trim(),
      lines: op.parts.map((p) => ({
        materialId: p.materialId ?? null,
        name: p.name,
        quantity: p.quantity,
        unit: p.unit ?? null,
      })),
    }),
  );
  for (const [i, p] of op.photos.entries())
    form.append('photos', await (await fetch(p)).blob(), `parca-${i + 1}.jpg`);
  return api(`/faults/${op.faultId}/part-requests`, { method: 'POST', form });
}

/** "Onaya gönder": önce kuyruğa yazılır, gönderilince çıkar; çekim yoksa kuyrukta bekler. */
export async function submitPartRequest(
  faultId: string,
  d: PartRequestDraft,
  label: string,
): Promise<{ queued: boolean; request?: FieldPartRequest }> {
  const op: PartRequestOp = { ...d, faultId, requestedAt: new Date().toISOString(), label };
  writeQueue([...partRequestQueue().filter((o) => o.clientId !== op.clientId), op]);
  try {
    const request = await sendOp(op);
    writeQueue(partRequestQueue().filter((o) => o.clientId !== op.clientId));
    return { queued: false, request };
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) return { queued: true };
    writeQueue(partRequestQueue().filter((o) => o.clientId !== op.clientId));
    throw e;
  }
}

let flushing = false;
/** Bekleyen talepleri sırayla gönderir; kalıcı hata alan (ör. arıza iptal) kuyruktan çıkar. */
export async function flushPartRequests(): Promise<number> {
  if (flushing) return 0;
  flushing = true;
  let sent = 0;
  try {
    for (const op of partRequestQueue()) {
      try {
        await sendOp(op);
        sent++;
      } catch (e) {
        if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) break; // hâlâ çekim yok / sunucu geçici
      }
      writeQueue(partRequestQueue().filter((o) => o.clientId !== op.clientId));
    }
  } finally {
    flushing = false;
  }
  return sent;
}

export function usePartRequestQueue(faultId?: string): PartRequestOp[] {
  const [list, setList] = useState<PartRequestOp[]>([]);
  useEffect(() => {
    const update = () => setList(partRequestQueue().filter((o) => !faultId || o.faultId === faultId));
    update();
    window.addEventListener(EVENT, update);
    return () => window.removeEventListener(EVENT, update);
  }, [faultId]);
  return list;
}

/** "12 dk" / "1 sa 5 dk" */
export function waitingText(
  min: number,
  t: (k: 'minutes' | 'hoursMinutes', v: Record<string, number>) => string,
) {
  return min < 60 ? t('minutes', { m: min }) : t('hoursMinutes', { h: Math.floor(min / 60), m: min % 60 });
}
