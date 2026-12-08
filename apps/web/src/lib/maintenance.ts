'use client';
import type { Checklist, CheckResult, LocationStatus, MaintenanceStatus } from '@artlift/shared';
import { api, ApiError } from './api';

export type MaintenanceRow = {
  id: string;
  number: string | null;
  period: string;
  status: MaintenanceStatus;
  startedAt: string | null;
  completedAt: string | null;
  startMethod: 'QR' | 'MANUAL' | null;
  locationStatus: LocationStatus | null;
  distanceM: number | null;
  faultCount: number;
  signed: boolean;
  signatureMissingReason: string;
  performedBy: { id: string; firstName: string; lastName: string } | null;
  elevator: {
    id: string;
    code: string;
    name: string;
    type: string;
    identityNo: string | null;
    archivedAt: string | null;
    maintenanceTechnician: { id: string; firstName: string; lastName: string } | null;
    building: {
      id: string;
      name: string;
      region: string | null;
      address: string | null;
      district: string | null;
      city: string | null;
      latitude: number | null;
      longitude: number | null;
      customer: { id: string; name: string };
    };
  };
};

export type MaintenanceDetail = MaintenanceRow & {
  qrSkipReason: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  checklist: Checklist | null;
  answers: Record<string, CheckResult> | null;
  parts: { name: string; quantity: number }[];
  note: string;
  photoFileIds: string[];
  signatureFileId: string | null;
  signerName: string;
  price?: number | null;
  receivedAt: string | null;
};

/** Telefonda tutulan taslak: çekim olmasa da form kaybolmaz. */
export type Draft = {
  answers: Record<string, CheckResult>;
  parts: { name: string; quantity: number }[];
  note: string;
  photos: string[]; // data URL (küçültülmüş JPEG)
  signature: string | null; // data URL (PNG)
  signerName: string;
  unsigned: boolean;
  signatureMissingReason: string;
};

export const emptyDraft = (): Draft => ({ answers: {}, parts: [], note: '', photos: [], signature: null, signerName: '', unsigned: false, signatureMissingReason: '' });

const draftKey = (id: string) => `artlift.mdraft.${id}`;
const OUTBOX = 'artlift.moutbox';

export function loadDraft(id: string): Draft {
  try {
    const raw = localStorage.getItem(draftKey(id));
    return raw ? { ...emptyDraft(), ...(JSON.parse(raw) as Partial<Draft>) } : emptyDraft();
  } catch {
    return emptyDraft();
  }
}

export function saveDraft(id: string, d: Draft): boolean {
  try {
    localStorage.setItem(draftKey(id), JSON.stringify(d));
    return true;
  } catch {
    return false; // depolama dolu (çok büyük fotoğraf); form yine de ekranda durur
  }
}

export const clearDraft = (id: string) => localStorage.removeItem(draftKey(id));

/** Gönderilmeyi bekleyen tamamlanmış bakımlar (çekim yokken "Tamamla"ya basıldı). */
type Outgoing = { id: string; completedAt: string; draft: Draft; label: string };

export function outbox(): Outgoing[] {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX) ?? '[]') as Outgoing[];
  } catch {
    return [];
  }
}

function setOutbox(list: Outgoing[]) {
  localStorage.setItem(OUTBOX, JSON.stringify(list));
  window.dispatchEvent(new Event('artlift-outbox'));
}

async function dataUrlToBlob(url: string): Promise<Blob> {
  return (await fetch(url)).blob();
}

/** Tamamlama isteği: JSON "data" + fotoğraflar + imza. */
export async function sendCompletion(id: string, completedAt: string, d: Draft): Promise<{ id: string; number: string }> {
  const form = new FormData();
  form.append(
    'data',
    JSON.stringify({
      completedAt,
      answers: d.answers,
      parts: d.parts,
      note: d.note,
      signerName: d.unsigned ? '' : d.signerName,
      signatureMissingReason: d.unsigned ? d.signatureMissingReason : '',
    }),
  );
  for (const [i, p] of d.photos.entries()) form.append('photos', await dataUrlToBlob(p), `foto-${i + 1}.jpg`);
  if (!d.unsigned && d.signature) form.append('signature', await dataUrlToBlob(d.signature), 'imza.png');
  return api(`/maintenance/${id}/complete`, { method: 'POST', form });
}

/**
 * Tamamla: çevrimiçiyse hemen gönderir; ağ hatasında sıraya alır ve sonra tekrar dener.
 * Sunucu bir doğrulama hatası dönerse (ör. eksik madde) sıraya alınmaz, hata gösterilir.
 */
export async function completeOrQueue(id: string, d: Draft, label: string): Promise<{ queued: boolean; number?: string }> {
  const completedAt = new Date().toISOString();
  try {
    const r = await sendCompletion(id, completedAt, d);
    clearDraft(id);
    return { queued: false, number: r.number };
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) {
      setOutbox([...outbox().filter((o) => o.id !== id), { id, completedAt, draft: d, label }]);
      clearDraft(id);
      return { queued: true };
    }
    throw e;
  }
}

let flushing = false;
/** Bekleyenleri sırayla gönderir. Kalıcı hata alanlar (ör. zaten tamamlanmış) sıradan çıkar. */
export async function flushOutbox(): Promise<{ sent: number; failed: number }> {
  if (flushing) return { sent: 0, failed: 0 };
  flushing = true;
  let sent = 0;
  let failed = 0;
  try {
    for (const o of outbox()) {
      try {
        await sendCompletion(o.id, o.completedAt, o.draft);
        sent++;
        setOutbox(outbox().filter((x) => x.id !== o.id));
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) break; // hâlâ çekim yok
        failed++;
        if (e instanceof ApiError && e.code === 'MAINTENANCE_ALREADY_DONE') setOutbox(outbox().filter((x) => x.id !== o.id));
      }
    }
  } finally {
    flushing = false;
  }
  return { sent, failed };
}

/** Fotoğrafı en uzun kenarı 1600 px olacak şekilde JPEG'e küçültür (depolama ve çekim için). */
export async function compressImage(file: File, max = 1600, quality = 0.8): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', quality);
}

export type Position = { latitude: number; longitude: number; accuracy: number };

/** Telefonun konumu (yüksek doğruluk, 20 sn). İzin yoksa veya alınamazsa null. */
export function currentPosition(timeout = 20_000): Promise<Position | null> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout, maximumAge: 30_000 },
    );
  });
}

/** "Bina – Asansör"; asansör adı bina adıyla aynıysa tek kez yazılır. */
export function elevatorLabel(e: { name: string; building: { name: string } }): string {
  return e.name === e.building.name || e.name.startsWith(`${e.building.name} `) ? e.name : `${e.building.name} – ${e.name}`;
}
