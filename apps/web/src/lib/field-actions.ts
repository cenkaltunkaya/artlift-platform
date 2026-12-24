'use client';
import { useSyncExternalStore } from 'react';
import { api, ApiError } from './api';
import { createQueue, type OpMeta } from './offline-queue';

/**
 * Tek adımlık saha işlemlerinin çevrimdışı kuyruğu (24.12.2026, "internetsiz kullanım"): bakım başlatma, arızaya
 * varış, "Yolcular kurtarıldı", sahadan ayrılma, parça talebini geri çekme, ilk konum kaydı, araç ikmal talebi,
 * iş emrine adım / müşteri işi ekleme, muayene başlatma, yeni arıza, izin ve avans talebi.
 *
 * Her kayıt istemcide üretilen tekil `clientId` ile gider: aynı kimlikle ikinci kez gelen isteği sunucu yeni kayıt
 * açmadan ilk kaydın yanıtıyla karşılar. İşlemin yapıldığı an gövdede (`at` vb.) taşınır. Kayıtlar yazılma
 * sırasıyla gönderilir; bakım/arıza formu, kendi başlatma kaydı gitmeden gönderilmez (önce başlat, sonra tamamla).
 */
export type ActionKind =
  | 'maintenanceStart'
  | 'faultArrive'
  | 'faultCreate'
  | 'rescued'
  | 'leaveSite'
  | 'partWithdraw'
  | 'firstLocation'
  | 'restock'
  | 'workOrderStep'
  | 'workOrderTask'
  | 'inspectionStart'
  | 'leave'
  | 'advance';

export type ActionOp = {
  clientId: string;
  kind: ActionKind;
  /** API yolu (/api/v1 sonrası) */
  path: string;
  body: Record<string, unknown>;
  createdAt: string;
  /** Listede görünen ad (asansör, arıza numarası...) */
  label: string;
  /** İşlemin ilgili olduğu kayıt (bakım/arıza/iş emri kimliği): ekranlar bekleyen durumu bununla gösterir. */
  refId?: string;
  /** Çekimsizken ekranın çizileceği yerel kopya (başlatılan bakımın / varılan arızanın son bilinen hali). */
  local?: unknown;
} & OpMeta;

const EVENT = 'artlift-actions';

type SentHook = (op: ActionOp, result: unknown) => void;
const sentHooks = new Set<SentHook>();
/** Kayıt sunucuya ulaşınca çağrılır (ör. sunucu başka bir bakım kimliği döndüyse bekleyen form ona bağlanır). */
export function onActionSent(hook: SentHook) {
  sentHooks.add(hook);
}

async function send(op: ActionOp) {
  const result = await api(op.path, { method: 'POST', body: { ...op.body, clientId: op.clientId } });
  for (const hook of sentHooks) hook(op, result);
  return result;
}

export const actionQueue = createQueue<ActionOp, unknown>({ key: 'artlift.action-queue', event: EVENT, idOf: (o) => o.clientId, send });

export const newClientId = () => crypto.randomUUID();

/**
 * İşlemi önce telefona yazar, sonra göndermeyi dener. Çekim yoksa kuyrukta bekler (`queued: true`); sunucu reddederse
 * kuyruktan çıkar ve hata fırlatılır (kullanıcı ekranın başında).
 */
export async function submitAction<R = unknown>(op: Omit<ActionOp, 'clientId' | 'createdAt'> & { clientId?: string }): Promise<{ queued: true; clientId: string } | { queued: false; clientId: string; result: R }> {
  const clientId = op.clientId ?? newClientId();
  const r = await actionQueue.submit({ ...op, clientId, createdAt: new Date().toISOString() });
  return r.queued ? { queued: true, clientId } : { queued: false, clientId, result: r.result as R };
}

/** Sunucuyu hiç denemeden kuyruğa yazar (çekim olmadığı zaten biliniyor). */
export function queueAction(op: Omit<ActionOp, 'clientId' | 'createdAt'>): ActionOp {
  const full: ActionOp = { ...op, clientId: newClientId(), createdAt: new Date().toISOString() };
  actionQueue.add(full);
  return full;
}

export const pendingActions = (kind?: ActionKind, refId?: string): ActionOp[] => actionQueue.list().filter((o) => (!kind || o.kind === kind) && (!refId || o.refId === refId));

/** Bu kaydın (bakım/arıza) başlatma/varış işlemi hâlâ telefonda bekliyor mu? */
export const pendingStart = (refId: string): ActionOp | undefined => actionQueue.list().find((o) => (o.kind === 'maintenanceStart' || o.kind === 'faultArrive') && o.refId === refId);

/**
 * Form, başlatma kaydı gitmeden gönderilmez. Geçici hata sayılır: sıra bozulmaz, başlatma gidince form kendiliğinden
 * gider; başlatma reddedildiyse form da listede sebebiyle bekler.
 */
export function assertStartSent(refId: string) {
  if (pendingStart(refId)) throw new ApiError(503, { code: 'WAITS_START', messageKey: 'pendingOps.waitsStart' });
}

let cache: ActionOp[] = [];
const EMPTY: ActionOp[] = [];
function subscribe(cb: () => void) {
  const update = () => {
    cache = actionQueue.list();
    cb();
  };
  update();
  window.addEventListener(EVENT, update);
  window.addEventListener('storage', update);
  return () => {
    window.removeEventListener(EVENT, update);
    window.removeEventListener('storage', update);
  };
}
/** Bekleyen tek adımlık işlemler; değiştikçe yeniden çizilir. */
export function usePendingActions(): ActionOp[] {
  return useSyncExternalStore(subscribe, () => cache, () => EMPTY);
}

export const isNetworkError = (e: unknown) => e instanceof ApiError && e.status === 0;

// ---------------------------------------------------------------- Telefondaki saha paketi

/** GET /field/sync yanıtının web'in kullandığı bölümü (fiyat/maliyet içermez; bkz. API `sync.views.ts`). */
export type FieldPackage = {
  templates: { faultChecklist: unknown };
  elevators: { id: string; code: string; name: string; type: string; buildingId: string; runState: string; archived: boolean }[];
  buildings: { id: string; name: string; region: string | null; city: string | null; district: string | null; address: string | null; latitude: number | null; longitude: number | null; managerName: string | null; managerPhone: string | null }[];
};

/** Kişinin saha paketi (asansörleri ve binaları). Çekim yokken telefondaki son kopya gelir. */
export const fieldPackage = () => api<FieldPackage>('/field/sync');

/**
 * Kayıt ayrıntısı (bakım/arıza): başlatma/varış kaydı telefonda bekliyorsa ekran yerel kopyadan çizilir; sunucu kaydı
 * henüz başlamamış görse de form açık kalır.
 */
export async function withLocalStart<T>(id: string, load: () => Promise<T>, notStarted: (remote: T) => boolean): Promise<T> {
  const local = pendingStart(id)?.local as T | undefined;
  try {
    const remote = await load();
    return local && notStarted(remote) ? local : remote;
  } catch (e) {
    if (local && isNetworkError(e)) return local;
    throw e;
  }
}

/** Telefondaki saha paketinden asansör arama (çekim yokken "Yeni arıza" asansör seçimi). Koda, ada ve bina adına bakar. */
export async function packageElevators(query: string) {
  const pkg = await fieldPackage();
  const q = query.trim().toLocaleLowerCase('tr');
  const buildings = new Map(pkg.buildings.map((b) => [b.id, b]));
  return pkg.elevators
    .filter((e) => !e.archived && buildings.has(e.buildingId))
    .map((e) => ({ ...e, building: { ...buildings.get(e.buildingId)!, customer: { id: '', name: '' } } }))
    .filter((e) => !q || [e.code, e.name, e.building.name, e.building.address ?? ''].some((x) => x.toLocaleLowerCase('tr').includes(q)));
}
