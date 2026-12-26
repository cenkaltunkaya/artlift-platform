'use client';
import type { Checklist, CheckResult, FaultCause, LocationStatus, MaintenanceStatus, RunState, StockUnit } from '@artlift/shared';
import { useEffect, useState } from 'react';
import { api, ApiError } from './api';
import { assertStartSent, onActionSent, withLocalStart, pendingStart, queueAction, type ActionOp } from './field-actions';
import { createQueue, kvGet, kvSet, type OpMeta } from './offline-queue';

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
  /** Denetim 24.12.2026 (backend-saha-14): ofis bu bakımı "yapılmadı" diye kapattı (gerekçesiyle). */
  skippedAt?: string | null;
  skipReason?: string;
  /** O ayki sorumlu: yapan > devralan > asansör kartındaki teknisyen. */
  responsible: { id: string; firstName: string; lastName: string } | null;
  elevator: {
    id: string;
    code: string;
    name: string;
    type: string;
    driveType?: string | null;
    labelColor?: 'GREEN' | 'BLUE' | 'YELLOW' | 'RED' | 'NONE';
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

/**
 * Taslak iki yerde durur (24.12.2026): fotoğraf ve imza büyük depoda (IndexedDB), geri kalanı `localStorage`'da
 * (form ilk çizimde beklemeden gelsin). `localStorage` birkaç fotoğrafta doluyordu; artık fotoğraf sayısı depoyu doldurmaz.
 */
type Heavy = Pick<Draft, 'photos' | 'signature'>;
const heavyKey = (kind: FieldKind, id: string) => `draft:${kind}:${id}`;

/** Taslağın hemen okunabilen bölümü (eski sürümün `localStorage`'a yazdığı fotoğraflı taslak da aynen okunur). */
export function loadDraft(id: string, kind: FieldKind = 'maintenance'): Draft {
  try {
    const raw = localStorage.getItem(draftKey(kind, id));
    return raw ? { ...emptyDraft(), ...(JSON.parse(raw) as Partial<Draft>) } : emptyDraft();
  } catch {
    return emptyDraft();
  }
}

/** Taslağın fotoğrafları ve imzası (büyük depodan). Yoksa null. */
export const loadDraftFiles = (id: string, kind: FieldKind = 'maintenance') => kvGet<Heavy>(heavyKey(kind, id));

let saving: Promise<unknown> = Promise.resolve();
/** Taslağı telefona yazar. false: fotoğraflar saklanamadı (depo dolu ya da kapalı); form yine de ekranda durur. Yazmalar sırayla yapılır. */
export function saveDraft(id: string, d: Draft, kind: FieldKind = 'maintenance'): Promise<boolean> {
  const next = saving.then(() => writeDraft(id, d, kind));
  saving = next.catch(() => undefined);
  return next;
}

async function writeDraft(id: string, d: Draft, kind: FieldKind): Promise<boolean> {
  const heavy: Heavy = { photos: d.photos, signature: d.signature };
  const hasFiles = d.photos.length > 0 || !!d.signature;
  const inDb = await kvSet(heavyKey(kind, id), hasFiles ? heavy : null);
  try {
    // Büyük depo yazıldıysa küçük depoda fotoğrafsız kopya durur; yazılamadıysa eskisi gibi tamamı denenir.
    localStorage.setItem(draftKey(kind, id), JSON.stringify(inDb ? { ...d, photos: [], signature: null } : d));
    return true;
  } catch {
    try {
      localStorage.setItem(draftKey(kind, id), JSON.stringify({ ...d, photos: [], signature: null }));
    } catch {
      return false;
    }
    return inDb || !hasFiles;
  }
}

/**
 * Form taslağı: ilk çizimde küçük depodaki bölüm gelir, fotoğraflar ve imza büyük depodan eklenir; her değişiklik
 * telefona yazılır (uygulama kapansa veya çekim gitse de form kaybolmaz). Fotoğraflar okunmadan yazılmaz.
 */
export function useFieldDraft(id: string, kind: FieldKind = 'maintenance', prepare: (d: Draft) => Draft = (d) => d) {
  const [draft, setDraft] = useState<Draft>(() => prepare(loadDraft(id, kind)));
  const [ready, setReady] = useState(false);
  const [storageFull, setStorageFull] = useState(false);
  useEffect(() => {
    let alive = true;
    void loadDraftFiles(id, kind).then((f) => {
      if (!alive) return;
      if (f) setDraft((d) => ({ ...d, photos: d.photos.length ? d.photos : (f.photos ?? []), signature: d.signature ?? f.signature ?? null }));
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [id, kind]);
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void saveDraft(id, draft, kind).then((ok) => alive && setStorageFull(!ok));
    return () => {
      alive = false;
    };
  }, [id, kind, draft, ready]);
  return { draft, setDraft, storageFull };
}

export const clearDraft = (id: string, kind: FieldKind = 'maintenance') => {
  try {
    localStorage.removeItem(draftKey(kind, id));
  } catch {
    /* depolama kapalı */
  }
  void kvSet(heavyKey(kind, id), null);
};

/** Gönderilmeyi bekleyen tamamlanmış kayıtlar (çekim yokken "Tamamla"ya basıldı). */
export type Outgoing = { id: string; kind?: FieldKind; completedAt: string; draft: Draft; label: string } & OpMeta;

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
 * Bakım/arıza formunun tekil kimliği yoktur; sunucu ikinci gönderimi "zaten tamamlanmış" diye reddeder. Kayıttaki
 * tamamlanma saati bizim gönderdiğimizle aynıysa form aslında ulaşmıştır (yanıt yolda kaybolmuş): gönderilmiş sayılır.
 * Başkası tamamladıysa kayıt silinmez; "gönderilemedi" olarak listede kalır.
 */
async function completionReached(o: Outgoing, e: ApiError): Promise<boolean> {
  if (e.code !== 'MAINTENANCE_ALREADY_DONE' && e.code !== 'FAULT_CLOSED') return false;
  const kind = o.kind ?? 'maintenance';
  const rec = await api<{ completedAt?: string | null; resolvedAt?: string | null }>(`/${kind === 'maintenance' ? 'maintenance' : 'faults'}/${o.id}`);
  const at = kind === 'maintenance' ? rec.completedAt : rec.resolvedAt;
  return !!at && new Date(at).getTime() === new Date(o.completedAt).getTime();
}

/** Bakım ve arıza formu kuyruğu ("Bekleyen işlemler" bunu da listeler). */
export const completionQueue = createQueue<Outgoing, { id: string; number: string }>({
  key: 'artlift.moutbox',
  event: 'artlift-outbox',
  idOf: (o) => o.id,
  send: (o) => {
    // Çekimsizken başlatılan işin formu, başlatma kaydı gitmeden gönderilmez (önce başlat, sonra tamamla).
    assertStartSent(o.id);
    return sendCompletion(o.kind ?? 'maintenance', o.id, o.completedAt, o.draft);
  },
  alreadyApplied: completionReached,
});

export const outbox = (): Outgoing[] => completionQueue.list();

/**
 * Tamamla: çevrimiçiyse hemen gönderir; ağ hatasında sıraya alır ve sonra tekrar dener.
 * Sunucu bir doğrulama hatası dönerse (ör. eksik madde) sıraya alınmaz, hata gösterilir.
 */
export async function completeOrQueue(id: string, d: Draft, label: string, kind: FieldKind = 'maintenance'): Promise<{ queued: boolean; number?: string }> {
  const completedAt = new Date().toISOString();
  try {
    assertStartSent(id);
    const r = await sendCompletion(kind, id, completedAt, d);
    clearDraft(id, kind);
    return { queued: false, number: r.number };
  } catch (e) {
    // Başlatma kaydı hâlâ telefonda bekliyorsa (çekim az önce geldi) form da sıraya girer.
    if (e instanceof ApiError && (e.status === 0 || e.code === 'WAITS_START')) {
      // Önce taslak silinir: fotoğraflar telefonda iki kez yer tutmasın (taslak + kuyruk), kuyruğa yer açılsın.
      clearDraft(id, kind);
      completionQueue.add({ id, kind, completedAt, draft: d, label });
      return { queued: true };
    }
    throw e;
  }
}

/** Bekleyenleri sırayla gönderir. Sunucunun reddettiği kayıt silinmez; "Bekleyen işlemler"de sebebiyle kalır. */
export async function flushOutbox(): Promise<{ sent: number; failed: number }> {
  const r = await completionQueue.flush();
  return { sent: r.sent.length, failed: r.failed.length };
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

/** Kırmızı etiketli asansörde bakım başlatılamaz (Ayarlar > Bakım ayarları'ndaki anahtar açıkken; sunucuyla aynı kural). */
export const maintenanceBlocked = (m: Pick<MaintenanceRow, 'status' | 'elevator'>, cfg: { redLabelBlocked?: boolean } | undefined) =>
  m.status === 'PLANNED' && m.elevator.labelColor === 'RED' && cfg?.redLabelBlocked === true;

/** "Bina – Asansör"; asansör adı bina adıyla aynıysa tek kez yazılır. */
export function elevatorLabel(e: { name: string; building: { name: string } }): string {
  return e.name === e.building.name || e.name.startsWith(`${e.building.name} `) ? e.name : `${e.building.name} – ${e.name}`;
}


// ---------------------------------------------------------------- Çekimsizken başlatma (24.12.2026)

/**
 * Çekim yokken bakım başlatma: asansör kişinin bu ayki listesinde (telefondaki son kopya) varsa bakım yerelde
 * "başladı" sayılır, başlatma isteği yapıldığı an (`at`) ile kuyruğa girer ve form telefondaki kontrol listesiyle açılır.
 * null: asansör telefonda yok ya da bakımı zaten bitmiş (çekim gerekir). 'red': kırmızı etiket, bakım başlatılamaz.
 */
export async function startMaintenanceOffline(
  input: { code: string; method: 'QR' | 'MANUAL'; qrSkipReason: string; location: unknown; confirmOpenFault?: boolean },
  me: { id: string; firstName: string; lastName: string },
): Promise<{ id: string; resumed: boolean } | 'red' | null> {
  const mine = await api<{ items: MaintenanceRow[] }>('/maintenance/mine?');
  const code = input.code.trim().toUpperCase();
  // Sunucuyla aynı sıra: önce önceki aydan kalan, sonra bu ayın bakımı.
  const row = mine.items.filter((m) => m.elevator.code.toUpperCase() === code && m.status !== 'COMPLETED').sort((a, b) => a.period.localeCompare(b.period))[0];
  if (!row) return null;
  if (row.status === 'IN_PROGRESS' || pendingStart(row.id)) return { id: row.id, resumed: true };
  const cfg = await api<{ checklist: Checklist; redLabelBlocked?: boolean }>('/settings/maintenance');
  // Sunucudaki kural çekimsizken de geçerli: form boşuna doldurulmasın.
  if (maintenanceBlocked(row, cfg)) return 'red';
  const at = new Date().toISOString();
  const local: MaintenanceDetail = {
    ...row,
    status: 'IN_PROGRESS',
    startedAt: at,
    startMethod: input.method,
    performedBy: me,
    qrSkipReason: input.qrSkipReason,
    latitude: null,
    longitude: null,
    accuracyM: null,
    checklist: cfg.checklist,
    answers: null,
    parts: [],
    note: '',
    photoFileIds: [],
    signatureFileId: null,
    signerName: '',
    managerInformed: false,
    managerSmsAt: null,
    receivedAt: null,
  };
  queueAction({
    kind: 'maintenanceStart',
    path: '/maintenance/start',
    body: { code: input.code, method: input.method, qrSkipReason: input.qrSkipReason, location: input.location, at, ...(input.confirmOpenFault ? { confirmOpenFault: true } : {}) },
    label: elevatorLabel(row.elevator),
    refId: row.id,
    local,
  });
  return { id: row.id, resumed: false };
}

/**
 * Bakım ayrıntısı. Başlatma kaydı telefonda bekliyorsa (çekimsiz başlatıldı) ekran yerel kopyadan çizilir; sunucu
 * bakımı henüz "planlandı" görse de form açık kalır.
 */
export const fetchMaintenance = (id: string) =>
  withLocalStart(id, () => api<MaintenanceDetail>(`/maintenance/${id}`), (m) => m.status === 'PLANNED');

// Sunucu başlatmayı başka bir bakım kaydına yazdıysa (ör. önceki aydan kalan), bekleyen form ve taslak ona bağlanır.
onActionSent((op: ActionOp, result) => {
  if (op.kind !== 'maintenanceStart' && op.kind !== 'faultArrive') return;
  const id = (result as { id?: string } | null)?.id;
  if (!id || !op.refId || id === op.refId) return;
  const kind: FieldKind = op.kind === 'maintenanceStart' ? 'maintenance' : 'fault';
  const waiting = completionQueue.list().find((o) => o.id === op.refId && (o.kind ?? 'maintenance') === kind);
  if (waiting) {
    completionQueue.remove(op.refId);
    completionQueue.add({ ...waiting, id });
  }
});
