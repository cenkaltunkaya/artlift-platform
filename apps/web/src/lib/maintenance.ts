'use client';
import type { Checklist, CheckResult, FaultCause, LocationStatus, MaintenanceStatus, RunState, StockUnit } from '@artlift/shared';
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
  /** Bakım planlama: ofisin verdiği gün (YYYY-AA-GG); yoksa null. */
  plannedDate: string | null;
  /** Bitmedi; planlanan günü veya kendi ayı geçti. */
  overdue: boolean;
  /** Önceki aydan kalan, yapılmamış bakım (içinde bulunulan ayın listesinde görünür). */
  carriedOver?: boolean;
  /** O ayki sorumlu: yapan > devralan > asansör kartındaki teknisyen. */
  responsible: { id: string; firstName: string; lastName: string } | null;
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
      managerName?: string | null;
      managerPhone?: string | null;
      customer: { id: string; name: string };
    };
  };
};

export type MaintenanceDetail = MaintenanceRow & {
  qrSkipReason: string;
  /** Ar-Ge tur 6 kalanları: QR'sız başlatma ofis izniyle yapıldıysa (yalnız ofis görünümü). */
  qrPermission?: import('./faults').QrPermissionInfo | null;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  checklist: Checklist | null;
  answers: Record<string, CheckResult> | null;
  parts: FieldPartView[];
  note: string;
  photoFileIds: string[];
  signatureFileId: string | null;
  signerName: string;
  managerInformed: boolean;
  managerSmsAt: string | null;
  price?: number | null;
  receivedAt: string | null;
};

/**
 * Formdaki parça: listeden seçildiyse materialId (stoktan düşer); elle yazıldıysa yalnızca ad
 * (ofiste "kayıtsız parça" görünür). Taslakta ve gönderim kuyruğunda aynı biçimde saklanır.
 */
export type FieldPartView = { materialId?: string | null; name: string; quantity: number; unit?: StockUnit | null };

/** Saha kaydı türü: bakım veya arıza (taslak ve gönderim kuyruğu ortak). */
export type FieldKind = 'maintenance' | 'fault';

/** Telefonda tutulan taslak: çekim olmasa da form kaybolmaz. */
export type Draft = {
  answers: Record<string, CheckResult>; // bakım kontrol listesi
  faultyItems: string[]; // arızada sorunlu bulunan maddeler
  runState: RunState | null;
  cause: FaultCause | null;
  parts: FieldPartView[];
  note: string;
  photos: string[]; // data URL (küçültülmüş JPEG)
  signature: string | null; // data URL (PNG); isteğe bağlı
  signerName: string;
  managerInformed: boolean;
  /** Ek istekler 1: onay bekleyen parça talebi varken "yine de kapat" (yalnız arıza) */
  closeWithPendingParts?: boolean;
  /** Ek istekler 1: kapatma formuna eklenmiş onaylı parça taleplerinin kimlikleri (bir kez eklensin) */
  approvedPrefill?: string[];
};

export const emptyDraft = (): Draft => ({ answers: {}, faultyItems: [], runState: null, cause: null, parts: [], note: '', photos: [], signature: null, signerName: '', managerInformed: false });

const draftKey = (kind: FieldKind, id: string) => (kind === 'maintenance' ? `artlift.mdraft.${id}` : `artlift.fdraft.${id}`);
const OUTBOX = 'artlift.moutbox';

export function loadDraft(id: string, kind: FieldKind = 'maintenance'): Draft {
  try {
    const raw = localStorage.getItem(draftKey(kind, id));
    return raw ? { ...emptyDraft(), ...(JSON.parse(raw) as Partial<Draft>) } : emptyDraft();
  } catch {
    return emptyDraft();
  }
}

export function saveDraft(id: string, d: Draft, kind: FieldKind = 'maintenance'): boolean {
  try {
    localStorage.setItem(draftKey(kind, id), JSON.stringify(d));
    return true;
  } catch {
    return false; // depolama dolu (çok büyük fotoğraf); form yine de ekranda durur
  }
}

export const clearDraft = (id: string, kind: FieldKind = 'maintenance') => localStorage.removeItem(draftKey(kind, id));

/** Gönderilmeyi bekleyen tamamlanmış kayıtlar (çekim yokken "Tamamla"ya basıldı). */
type Outgoing = { id: string; kind?: FieldKind; completedAt: string; draft: Draft; label: string };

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

/** Tamamlama isteği: JSON "data" + fotoğraflar + (varsa) imza. */
export async function sendCompletion(kind: FieldKind, id: string, completedAt: string, d: Draft): Promise<{ id: string; number: string }> {
  const signed = Boolean(d.signature);
  const common = { completedAt, parts: d.parts, note: d.note, signerName: signed ? d.signerName : '', managerInformed: d.managerInformed };
  const data =
    kind === 'maintenance' ? { ...common, answers: d.answers } : { ...common, faultyItems: d.faultyItems, runState: d.runState, cause: d.cause, closeWithPendingParts: Boolean(d.closeWithPendingParts) };
  const form = new FormData();
  form.append('data', JSON.stringify(data));
  for (const [i, p] of d.photos.entries()) form.append('photos', await dataUrlToBlob(p), `foto-${i + 1}.jpg`);
  if (signed) form.append('signature', await dataUrlToBlob(d.signature!), 'imza.png');
  return api(`/${kind === 'maintenance' ? 'maintenance' : 'faults'}/${id}/complete`, { method: 'POST', form });
}

/**
 * Tamamla: çevrimiçiyse hemen gönderir; ağ hatasında sıraya alır ve sonra tekrar dener.
 * Sunucu bir doğrulama hatası dönerse (ör. eksik madde) sıraya alınmaz, hata gösterilir.
 */
export async function completeOrQueue(id: string, d: Draft, label: string, kind: FieldKind = 'maintenance'): Promise<{ queued: boolean; number?: string }> {
  const completedAt = new Date().toISOString();
  try {
    const r = await sendCompletion(kind, id, completedAt, d);
    clearDraft(id, kind);
    return { queued: false, number: r.number };
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) {
      setOutbox([...outbox().filter((o) => o.id !== id), { id, kind, completedAt, draft: d, label }]);
      clearDraft(id, kind);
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
        await sendCompletion(o.kind ?? 'maintenance', o.id, o.completedAt, o.draft);
        sent++;
        setOutbox(outbox().filter((x) => x.id !== o.id));
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) break; // hâlâ çekim yok
        failed++;
        if (e instanceof ApiError && (e.code === 'MAINTENANCE_ALREADY_DONE' || e.code === 'FAULT_CLOSED')) setOutbox(outbox().filter((x) => x.id !== o.id));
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
