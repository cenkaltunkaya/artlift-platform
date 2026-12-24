'use client';
import { useSyncExternalStore } from 'react';
import { paymentOpQueue } from './account';
import { recordOpQueue } from './inspections';
import { actionQueue, type ActionKind } from './field-actions';
import { completionQueue } from './maintenance';
import { isRejected, PENDING_EVENT, type FlushOptions, type OfflineQueue, type OpError, type OpMeta } from './offline-queue';
import { partRequestOpQueue } from './part-requests';
import { assetSignQueue, attendanceOpQueue, expenseOpQueue } from './staff';
import { fieldOpQueue } from './work-orders';

/**
 * Bekleyen işlemler (24.12.2026, Cenk isteği): çekim yokken telefonda kalan bütün saha kayıtlarının tek defteri.
 * Kuyruklar kendi yapısıyla durur; burası onları tek listede toplar, tek yerden gönderir ve tekil yeniden gönderim /
 * kaldırma işlevlerini verir. Kayıtların tekil kimliği (clientId) değişmez: sunucu aynı kaydı ikinci kez yazmaz.
 */

export type PendingKind = ActionKind | 'maintenance' | 'fault' | 'workOrder' | 'partRequest' | 'inspection' | 'payment' | 'checkIn' | 'checkOut' | 'expense' | 'assetSign';
/** waiting: gönderilmeyi bekliyor · sending: şu an gönderiliyor · failed: sunucu kabul etmedi (sebebi `lastError`). */
export type PendingStatus = 'waiting' | 'sending' | 'failed';

export type PendingOp = {
  /** Listede tekil anahtar: kuyruk + kayıt kimliği. */
  key: string;
  queue: string;
  id: string;
  kind: PendingKind;
  /** Kaydın kendi adı (asansör, cari, harcama...); tür adı çeviriden eklenir. Boş olabilir (giriş-çıkış). */
  label: string;
  /** Tutar (yalnız tahsilat). */
  amount?: string;
  /** İş emri kaydının alt türü (adım, varış, malzeme...). */
  detail?: string;
  createdAt: string | null;
  attempts: number;
  lastError: OpError | null;
  status: PendingStatus;
  /** Fotoğraf/imza sayısı (kullanıcı neyin beklediğini görsün). */
  files: number;
};

type AnyQueue = OfflineQueue<OpMeta, unknown>;
type Source<Op extends OpMeta> = {
  queue: OfflineQueue<Op, unknown>;
  /** Gönderilince tazelenecek React Query anahtarları. */
  invalidate: string[];
  view: (op: Op) => Pick<PendingOp, 'kind' | 'label' | 'createdAt'> & Partial<Pick<PendingOp, 'amount' | 'detail' | 'files'>>;
};
const source = <Op extends OpMeta>(s: Source<Op>) => s as unknown as Source<OpMeta>;

/** Gönderim sırası: önce giriş-çıkış (günün başlangıcı), sonra işler, en son para ve harcama. */
const SOURCES: Source<OpMeta>[] = [
  source({
    queue: attendanceOpQueue,
    invalidate: ['attendance'],
    view: (o) => ({ kind: o.kind === 'CHECK_IN' ? 'checkIn' : 'checkOut', label: '', createdAt: o.at }),
  }),
  // Tek adımlık saha işlemleri (başlatma, varış, yeni arıza...) formlardan ÖNCE gider: önce başlat, sonra tamamla.
  source({
    queue: actionQueue,
    invalidate: ['maintenance', 'faults', 'work-order', 'work-orders', 'inspections', 'leave', 'advances', 'part-requests', 'stock', 'dashboard'],
    view: (o) => ({ kind: o.kind, label: o.label, createdAt: o.createdAt }),
  }),
  source({
    queue: completionQueue,
    invalidate: ['maintenance', 'faults', 'dashboard'],
    view: (o) => ({
      kind: o.kind === 'fault' ? 'fault' : 'maintenance',
      label: o.label,
      createdAt: o.completedAt,
      files: o.draft.photos.length + (o.draft.signature ? 1 : 0),
    }),
  }),
  source({
    queue: fieldOpQueue,
    invalidate: ['work-order', 'work-orders'],
    view: (o) => ({ kind: 'workOrder', label: o.label, detail: o.kind, createdAt: o.occurredAt, files: o.photos?.length ?? 0 }),
  }),
  source({
    queue: partRequestOpQueue,
    invalidate: ['faults', 'part-requests'],
    view: (o) => ({ kind: 'partRequest', label: o.label, createdAt: o.requestedAt, files: o.photos.length }),
  }),
  source({
    queue: recordOpQueue,
    invalidate: ['inspections'],
    view: (o) => ({ kind: 'inspection', label: o.label, createdAt: o.createdAt, files: o.photos.length }),
  }),
  source({
    queue: paymentOpQueue,
    invalidate: ['payments', 'account'],
    view: (o) => ({ kind: 'payment', label: o.customerName, amount: o.body.amount, createdAt: o.createdAt }),
  }),
  source({
    queue: expenseOpQueue,
    invalidate: ['expenses', 'approvals', 'approval-inbox'],
    view: (o) => ({ kind: 'expense', label: o.label, createdAt: o.createdAt, files: o.photos.length }),
  }),
  source({
    queue: assetSignQueue,
    invalidate: ['assets', 'asset-assignments', 'asset-assignment'],
    view: (o) => ({ kind: 'assetSign', label: o.label, createdAt: o.createdAt, files: 1 }),
  }),
];

const sourceOf = (queue: string) => SOURCES.find((s) => s.queue.key === queue);

/** Bütün kuyruklardaki kayıtlar: önce gönderilemeyenler, sonra eskiden yeniye. */
export function pendingOps(): PendingOp[] {
  const all = SOURCES.flatMap((s) =>
    s.queue.list().map((op): PendingOp => {
      const id = s.queue.idOf(op);
      const v = s.view(op);
      return {
        key: `${s.queue.key}:${id}`,
        queue: s.queue.key,
        id,
        files: 0,
        ...v,
        attempts: op.attempts ?? 0,
        lastError: op.lastError ?? null,
        status: s.queue.isSending(id) ? 'sending' : isRejected(op) ? 'failed' : 'waiting',
      };
    }),
  );
  const time = (o: PendingOp) => (o.createdAt ? new Date(o.createdAt).getTime() : 0);
  return all.sort((a, b) => Number(b.status === 'failed') - Number(a.status === 'failed') || time(a) - time(b));
}

export type PendingFlush = {
  sent: number;
  /** Bu turda sunucunun reddettiği (listede "gönderilemedi" olarak kalan) kayıt sayısı. */
  rejected: number;
  /** Geçici sunucu hatası alan (kendiliğinden yeniden denenecek) kayıt sayısı. */
  retrying: number;
  offline: boolean;
  /** Tazelenecek React Query anahtarları. */
  invalidate: string[];
};

async function flushSources(list: { s: Source<OpMeta>; opts: FlushOptions }[]): Promise<PendingFlush> {
  const out: PendingFlush = { sent: 0, rejected: 0, retrying: 0, offline: false, invalidate: [] };
  const keys = new Set<string>();
  for (const { s, opts } of list) {
    const r = await (s.queue as AnyQueue).flush(opts);
    out.sent += r.sent.length;
    out.rejected += r.failed.filter((f) => f.kind === 'rejected').length;
    out.retrying += r.failed.filter((f) => f.kind !== 'rejected').length;
    // Reddedilen kaydın da ekranı tazelensin (ör. iş başkasınca kapatılmış).
    if (r.sent.length || r.failed.length) for (const k of s.invalidate) keys.add(k);
    if (r.offline) {
      out.offline = true;
      break; // çekim yok: diğer kuyrukları denemeye gerek yok
    }
  }
  out.invalidate = [...keys];
  return out;
}

let running: Promise<PendingFlush> | null = null;
/**
 * Bütün kuyrukları sırayla gönderir. Aynı anda tek tur çalışır: tur sürerken gelen çağrı aynı turun sonucunu bekler.
 * `includeRejected`: sunucunun reddettikleri de yeniden denenir ("Hepsini şimdi gönder"); kendiliğinden gönderimde denenmez.
 */
export function flushAllPending(opts: { includeRejected?: boolean } = {}): Promise<PendingFlush> {
  if (running && !opts.includeRejected) return running;
  const start = () => flushSources(SOURCES.map((s) => ({ s, opts })));
  const p = (running ? running.then(start, start) : start()).finally(() => {
    if (running === p) running = null;
  });
  running = p;
  return p;
}

/** Tek kaydı yeniden gönderir (satırdaki "Yeniden gönder"). */
export async function resendPending(op: Pick<PendingOp, 'queue' | 'id'>): Promise<PendingFlush> {
  const s = sourceOf(op.queue);
  if (!s) return { sent: 0, rejected: 0, retrying: 0, offline: false, invalidate: [] };
  return flushSources([{ s, opts: { only: op.id } }]);
}

/** Kaydı telefondan kaldırır (kullanıcı onayladıktan sonra). Sunucuya hiçbir şey gitmez. */
export function discardPending(op: Pick<PendingOp, 'queue' | 'id'>) {
  sourceOf(op.queue)?.queue.remove(op.id);
}

// ---------------------------------------------------------------- React

const EMPTY: PendingOp[] = [];
let cache: PendingOp[] = EMPTY;
let listening = false;
const subscribers = new Set<() => void>();
const refresh = () => {
  cache = pendingOps();
  for (const cb of subscribers) cb();
};
function subscribe(cb: () => void) {
  subscribers.add(cb);
  if (!listening) {
    listening = true;
    window.addEventListener(PENDING_EVENT, refresh);
    window.addEventListener('storage', refresh); // başka sekmede değişti
    refresh();
  }
  return () => {
    subscribers.delete(cb);
  };
}

/** Bekleyen işlemler; kuyruklardan biri değişince yeniden çizilir. */
export function usePendingOps(): PendingOp[] {
  return useSyncExternalStore(subscribe, () => cache, () => EMPTY);
}

const subscribeOnline = (cb: () => void) => {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
};
/** Tarayıcı çevrimiçi mi (yalnız ipucu: "çevrimiçi" görünüp sunucuya ulaşamayabilir; asıl karar gönderim sonucudur). */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}
