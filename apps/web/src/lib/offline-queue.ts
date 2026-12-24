import { ApiError } from './api';

/**
 * Çevrimdışı gönderim kuyruklarının ortak altyapısı (24.12.2026, "Bekleyen işlemler").
 *
 * Her saha kuyruğu (bakım/arıza formu, iş emri kaydı, parça talebi, denetim, tahsilat, giriş-çıkış, harcama) kendi
 * `localStorage` anahtarında ve kendi kayıt yapısıyla durur; burası yalnızca ortak işi yapar:
 * - Depolama: telefona yazar; yer dolduysa (fotoğraflı kayıt) sığmayanı IndexedDB'de saklar, o da yoksa bellekte tutar.
 * - Gönderim: kuyruğu sırayla gönderir; aynı kayıt aynı anda iki kez gönderilmez.
 * - Hata: sunucunun reddettiği kayıt SİLİNMEZ; deneme sayısı ve sebebiyle kuyrukta kalır ("gönderilemedi").
 */

/** Sunucunun son yanıtı (kayıtla birlikte saklanır; ekranda kullanıcının dilinde gösterilir). */
export type OpError = { status: number; code: string; messageKey: string; meta?: Record<string, unknown>; at: string };

/** Kuyruk kaydına eklenen izleme alanları (hepsi isteğe bağlı: eski kayıtlar aynen okunur). */
export type OpMeta = { attempts?: number; lastError?: OpError | null; ownerId?: string };

/**
 * Hata türü:
 * - offline: sunucuya ulaşılamadı (çekim yok) → sıra durur, kayıt dokunulmadan bekler.
 * - session: oturum düşmüş → sıra durur (giriş yapılınca devam eder).
 * - transient: sunucu geçici hata verdi (5xx, zaman aşımı, hız sınırı) → kayıt bekler, kendiliğinden yeniden denenir.
 * - rejected: sunucu kaydı kabul etmedi (4xx) → "gönderilemedi"; kullanıcı "Yeniden gönder" ya da "Kaldır" der.
 */
export type FailureKind = 'offline' | 'session' | 'transient' | 'rejected';

export function classifyFailure(e: unknown): FailureKind {
  if (!(e instanceof ApiError)) return 'transient';
  if (e.status === 0) return 'offline';
  if (e.status === 401) return 'session';
  if (e.status >= 500 || e.status === 408 || e.status === 429) return 'transient';
  return 'rejected';
}

export const isRejected = (op: OpMeta) => !!op.lastError && op.lastError.status > 0 && op.lastError.status < 500 && ![401, 408, 429].includes(op.lastError.status);

function toOpError(e: unknown): OpError {
  const at = new Date().toISOString();
  if (e instanceof ApiError) return { status: e.status, code: e.code, messageKey: e.body.messageKey, meta: e.body.meta, at };
  return { status: -1, code: 'CLIENT', messageKey: 'errors.internal', at };
}

/**
 * Telefonu o an kullanan kişi. Kayıt yazılırken sahibinin kimliği eklenir; ortak telefonda başka biri giriş yaparsa
 * önceki kişinin bekleyen kaydı onun adına gönderilmez ve ona gösterilmez (sahibi yeniden girince gider).
 * Sahibi yazılmamış eski kayıtlar o anki kişinin sayılır.
 */
let ownerId: string | null = null;
export function setQueueOwner(id: string | null) {
  if (ownerId === id) return;
  ownerId = id;
  // Çizim sırasında çağrılır: dinleyenler çizim bittikten sonra haberdar edilir.
  queueMicrotask(() => emit(PENDING_EVENT));
}
const mine = (op: OpMeta) => !op.ownerId || !ownerId || op.ownerId === ownerId;

/** Bütün kuyrukların ortak "bir şey değişti" olayı (rozet, uyarı ve liste bununla yeniden çizilir). */
export const PENDING_EVENT = 'artlift-pending';
const emit = (name: string) => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(name));
};

// ---------------------------------------------------------------- IndexedDB taşma deposu

const IDB_NAME = 'artlift-offline';
const IDB_STORE = 'overflow';

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T[]> {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    } finally {
      db.close();
    }
  });
}

async function idbSet<T>(key: string, list: T[]): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      if (list.length) tx.objectStore(IDB_STORE).put(list, key);
      else tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    } finally {
      db.close();
    }
  });
}

/**
 * Büyük kayıtlar için genel anahtar-değer deposu (IndexedDB): fotoğraflı form taslakları burada durur
 * (`localStorage` birkaç fotoğrafta dolar). Depo yoksa (gizli sekme) `kvSet` false döner.
 */
export async function kvGet<T>(key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    } finally {
      db.close();
    }
  });
}

export async function kvSet(key: string, value: unknown | null): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      if (value === null) tx.objectStore(IDB_STORE).delete(key);
      else tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    } finally {
      db.close();
    }
  });
}

/** Telefonda kalan yer (tarayıcı bildirirse). low: boş yer az; fotoğraflı kayıtlar sığmayabilir. */
export async function storageStatus(): Promise<{ state: 'ok' | 'low' | 'unknown'; persisted: boolean }> {
  try {
    const persisted = (await navigator.storage?.persisted?.()) ?? false;
    const est = await navigator.storage?.estimate?.();
    if (!est?.quota) return { state: 'unknown', persisted };
    const free = est.quota - (est.usage ?? 0);
    return { state: free < 50 * 1024 * 1024 || (est.usage ?? 0) / est.quota > 0.8 ? 'low' : 'ok', persisted };
  } catch {
    return { state: 'unknown', persisted: false };
  }
}

// ---------------------------------------------------------------- Kuyruk

export type FlushResult<Op, R> = {
  sent: { op: Op; result: R }[];
  /** Bu turda sunucudan hata alan kayıtlar (kuyrukta kalırlar). */
  failed: { op: Op; error: unknown; kind: FailureKind }[];
  /** Sunucuya ulaşılamadığı için tur yarıda kaldı. */
  offline: boolean;
};

export type FlushOptions = {
  /** Yalnız bu kayıt (satırdaki "Yeniden gönder"). */
  only?: string;
  /** Sunucunun reddettiği kayıtlar da yeniden denensin ("Hepsini şimdi gönder"). Kendiliğinden gönderimde denenmezler. */
  includeRejected?: boolean;
};

export type OfflineQueue<Op extends OpMeta, R> = {
  key: string;
  idOf: (op: Op) => string;
  /** Telefondaki kayıtlar (yazılma sırasıyla). */
  list: () => Op[];
  /** Kaydı kuyruğa yazar (aynı kimlik varsa yerine). */
  add: (op: Op) => void;
  remove: (id: string) => void;
  /** Önce kuyruğa yazar, sonra gönderir. Çekim yoksa `queued: true`; sunucu reddederse kuyruktan çıkar ve hata fırlatır (form ekranda durur). */
  submit: (op: Op) => Promise<{ queued: true } | { queued: false; result: R }>;
  flush: (opts?: FlushOptions) => Promise<FlushResult<Op, R>>;
  isSending: (id: string) => boolean;
  /** IndexedDB'ye taşmış kayıtlar belleğe alındı. */
  ready: Promise<void>;
};

type Config<Op, R> = {
  /** `localStorage` anahtarı (mevcut kuyrukların anahtarları değişmez). */
  key: string;
  /** Kuyruğun kendi değişiklik olayı (mevcut ekranlar bunu dinler). */
  event: string;
  idOf: (op: Op) => string;
  send: (op: Op) => Promise<R>;
  /**
   * Sunucu "bu iş zaten yapılmış" dediğinde (tekil kimliği olmayan bakım/arıza formu): kayıt gerçekten bu gönderimin
   * sonucuysa true döner ve kayıt gönderilmiş sayılır; başkası yaptıysa false → "gönderilemedi" olarak kalır.
   */
  alreadyApplied?: (op: Op, e: ApiError) => Promise<boolean>;
};

const sending = new Set<string>();

export function createQueue<Op extends OpMeta, R = unknown>(cfg: Config<Op, R>): OfflineQueue<Op, R> {
  const { key, idOf } = cfg;
  /** `localStorage`'a sığmayan kayıtlar (IndexedDB'de de durur; o da yoksa yalnız bu oturumda). */
  let memory: Op[] = [];

  const stored = (): Op[] => {
    try {
      const v = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown;
      return Array.isArray(v) ? (v as Op[]) : [];
    } catch {
      return [];
    }
  };
  /** Telefondaki bütün kayıtlar (başka kullanıcınınkiler dahil); yazarken bu liste korunur. */
  const all = (): Op[] => {
    if (typeof window === 'undefined') return [];
    const s = stored();
    return [...s, ...memory.filter((m) => !s.some((x) => idOf(x) === idOf(m)))];
  };
  const list = (): Op[] => all().filter(mine);
  const changed = () => {
    emit(cfg.event);
    emit(PENDING_EVENT);
  };
  const write = (next: Op[]) => {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      if (memory.length) {
        memory = [];
        void idbSet<Op>(key, []);
      }
    } catch {
      // Depolama dolu (çok fotoğraf): önceden yazılmış olanlar yerinde kalır, sığmayanlar IndexedDB'ye taşar.
      const before = new Set(stored().map(idOf));
      const fits = next.filter((o) => before.has(idOf(o)));
      try {
        localStorage.setItem(key, JSON.stringify(fits));
        memory = next.filter((o) => !before.has(idOf(o)));
      } catch {
        memory = next; // depolama hiç yazılamıyor (gizli sekme)
      }
      void idbSet<Op>(key, memory);
    }
    changed();
  };
  const add = (op: Op) => write([...all().filter((o) => idOf(o) !== idOf(op)), ownerId && !op.ownerId ? { ...op, ownerId } : op]);
  const remove = (id: string) => write(all().filter((o) => idOf(o) !== id));
  const patch = (id: string, p: OpMeta) => write(all().map((o) => (idOf(o) === id ? { ...o, ...p } : o)));

  const ready: Promise<void> =
    typeof window === 'undefined'
      ? Promise.resolve()
      : idbGet<Op>(key).then((saved) => {
          if (!saved.length) return;
          const have = new Set(all().map(idOf));
          memory = [...memory, ...saved.filter((o) => !have.has(idOf(o)))];
          changed();
        });

  const token = (id: string) => `${key}:${id}`;
  const isSending = (id: string) => sending.has(token(id));
  const setSending = (id: string, on: boolean) => {
    if (on) sending.add(token(id));
    else sending.delete(token(id));
    emit(PENDING_EVENT);
  };

  const submit: OfflineQueue<Op, R>['submit'] = async (op) => {
    const id = idOf(op);
    add(op);
    setSending(id, true);
    try {
      const result = await cfg.send(op);
      remove(id);
      return { queued: false, result };
    } catch (e) {
      if (classifyFailure(e) === 'offline') return { queued: true };
      // Kullanıcı formun başında: hata formda gösterilir, taslak durur; kuyrukta ikinci kopya bırakılmaz.
      remove(id);
      throw e;
    } finally {
      setSending(id, false);
    }
  };

  const run = async (opts: FlushOptions): Promise<FlushResult<Op, R>> => {
    await ready;
    const out: FlushResult<Op, R> = { sent: [], failed: [], offline: false };
    for (const snapshot of list()) {
      const id = idOf(snapshot);
      if (opts.only && id !== opts.only) continue;
      // Kayıt bu arada gönderilmiş/kaldırılmış olabilir (başka sekme, formun kendi gönderimi): güncel halini al.
      const op = list().find((o) => idOf(o) === id);
      if (!op || isSending(id)) continue;
      if (!opts.only && !opts.includeRejected && isRejected(op)) continue;
      setSending(id, true);
      try {
        const result = await cfg.send(op);
        remove(id);
        out.sent.push({ op, result });
      } catch (e) {
        const kind = classifyFailure(e);
        if (kind === 'offline' || kind === 'session') {
          out.offline = kind === 'offline';
          break;
        }
        if (kind === 'rejected' && cfg.alreadyApplied && e instanceof ApiError && (await cfg.alreadyApplied(op, e).catch(() => false))) {
          remove(id);
          out.sent.push({ op, result: undefined as R });
          continue;
        }
        patch(id, { attempts: (op.attempts ?? 0) + 1, lastError: toOpError(e) });
        out.failed.push({ op, error: e, kind });
      } finally {
        setSending(id, false);
      }
    }
    return out;
  };

  // Aynı kuyrukta turlar art arda çalışır (sıra bozulmaz, çift gönderim olmaz); çağrı kaybolmaz.
  let tail: Promise<unknown> = Promise.resolve();
  const flush = (opts: FlushOptions = {}) => {
    const next = tail.then(() => run(opts));
    tail = next.catch(() => undefined);
    return next;
  };

  return { key, idOf, list, add, remove, submit, flush, isSending, ready };
}
