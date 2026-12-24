'use client';
import { useSyncExternalStore } from 'react';
import { toast } from 'sonner';

/**
 * Web çevrimdışı çalışma (24.12.2026, Cenk isteği): service worker kaydı, önbellek ısıtma ve "internet yok" durumu.
 * Strateji ve kapsam: docs/02-mimari.md "Web çevrimdışı çalışma"; önbelleğin kendisi `public/sw.js`.
 */

const PROD = process.env.NODE_ENV === 'production';
/** Geliştirme kipinde service worker yalnız bildirim içindir (çevrimdışı bölüm kapalı). */
export const SW_URL = PROD ? '/sw.js' : '/sw.js?dev=1';
export const OFFLINE_ENABLED = PROD;
/** Yayın kimliği: değişince eski sayfalar ve betikler silinip yeniden indirilir. */
const BUILD = process.env.NEXT_PUBLIC_BUILD_ID ?? 'dev';
const WARM_KEY = 'artlift.offline.warm';

/** Kimlikli sayfaların şablonu (sw.js ile aynı): /field/<id> gibi sayfalar tek şablondan çizilir. */
const TEMPLATE_ID = '00000000-0000-4000-8000-000000000000';
/** İnternetsiz açılması gereken saha sayfaları (sw.js'teki kapsamla uyumlu olmalı). */
export const OFFLINE_PAGES = [
  '/',
  '/offline',
  '/pending',
  '/field',
  `/field/${TEMPLATE_ID}`,
  '/field/scan',
  '/field/faults',
  `/field/faults/${TEMPLATE_ID}`,
  '/faults/new',
  '/field/work-orders',
  `/field/work-orders/${TEMPLATE_ID}`,
  '/field/inspections',
  '/field/inspections/new',
  '/field/payments',
  '/field/payments/new',
  '/stock/my',
  '/me',
  '/me/leave',
  '/me/leave/new',
  '/me/advances',
  '/me/expenses',
  '/me/expenses/new',
  '/me/timesheet',
  '/me/assets',
  '/me/account',
  '/me/documents',
  '/me/performance',
  '/login',
];

export const swSupported = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

/** Service worker'ı kaydeder (her sayfada; yoksa internetsiz yenileme çalışmaz). Hata sessizce geçilir. */
export async function registerOfflineWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!OFFLINE_ENABLED || !swSupported()) return null;
  try {
    return await navigator.serviceWorker.register(SW_URL, { scope: '/' });
  } catch {
    return null;
  }
}

/** Service worker'a mesaj yollar ve yanıtını bekler (yanıt gelmezse null). */
export async function swMessage<T = { ok: boolean }>(msg: Record<string, unknown>, timeoutMs = 120_000): Promise<T | null> {
  if (!OFFLINE_ENABLED || !swSupported()) return null;
  try {
    // `ready`, kayıt hiç yapılamadıysa (gizli pencere, engelli tarayıcı) sonsuza dek bekler: süre onu da kapsar.
    // Yoksa "Çıkış yap" oturumu kapatır ama giriş sayfasına geçemezdi.
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), timeoutMs))]);
    const worker = reg?.active;
    if (!worker) return null;
    return await new Promise<T | null>((resolve) => {
      const ch = new MessageChannel();
      const timer = setTimeout(() => resolve(null), timeoutMs);
      ch.port1.onmessage = (e) => {
        clearTimeout(timer);
        resolve(e.data as T);
      };
      worker.postMessage(msg, [ch.port2]);
    });
  } catch {
    return null;
  }
}

/** Çıkışta ve kullanıcı değişiminde: kişiye bağlı çevrimdışı veri önbelleği silinir (ortak telefon). */
export async function clearOfflineData(): Promise<void> {
  try {
    localStorage.removeItem(WARM_KEY);
  } catch {
    /* depolama kapalı */
  }
  // Hiç kayıt yoksa silinecek önbellek de yoktur: beklenmez.
  const registered = swSupported() ? await navigator.serviceWorker.getRegistration().catch(() => undefined) : undefined;
  if (!registered) return;
  await swMessage({ type: 'logout' }, 5000);
}

let warming: Promise<boolean> | null = null;
/**
 * Saha sayfalarını arka planda indirir (çevrimiçiyken, yayın başına bir kez). Bitince `<html data-offline-ready>`
 * işaretlenir. Aynı anda tek ısıtma çalışır.
 */
export function warmOfflinePages(): Promise<boolean> {
  if (!OFFLINE_ENABLED || !swSupported()) return Promise.resolve(false);
  warming ??= (async () => {
    const build = await swMessage<{ ok: boolean; changed: boolean }>({ type: 'build', id: BUILD }, 10_000);
    if (!build?.ok) return false;
    let done = false;
    try {
      done = !build.changed && localStorage.getItem(WARM_KEY) === BUILD;
    } catch {
      /* depolama kapalı: her açılışta ısıtılır */
    }
    if (!done) {
      const r = await swMessage<{ ok: boolean; count: number }>({ type: 'warm', pages: OFFLINE_PAGES });
      // Sayfaların çoğu indiyse hazır sayılır; eksik kalan sonraki açılışta tamamlanır.
      if (!r?.ok || r.count < OFFLINE_PAGES.length - 2) return false;
      try {
        localStorage.setItem(WARM_KEY, BUILD);
      } catch {
        /* depolama kapalı */
      }
    }
    document.documentElement.dataset.offlineReady = '1';
    return true;
  })().finally(() => {
    warming = null;
  });
  return warming;
}

/** Telefonun deposu tarayıcı tarafından kendiliğinden silinmesin (izin verilirse). */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    return (await navigator.storage.persisted()) || (await navigator.storage.persist());
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- "İnternet yok" durumu

/** Son API isteği sunucuya ulaşamadı (ya da yanıt telefondaki kopyadan geldi). */
let unreachable = false;
const listeners = new Set<() => void>();
const notify = () => {
  for (const cb of listeners) cb();
};

/** API istemcisi her istekten sonra bildirir: sunucuya ulaşıldı mı? */
export function noteNetwork(reached: boolean) {
  if (unreachable === !reached) return;
  unreachable = !reached;
  queueMicrotask(notify);
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

export const isOffline = () => typeof navigator !== 'undefined' && (navigator.onLine === false || unreachable);

/** İnternet yok mu: tarayıcı çevrimdışı diyor ya da son istek sunucuya ulaşamadı. */
export function useOffline(): boolean {
  return useSyncExternalStore(subscribe, isOffline, () => false);
}

// ---------------------------------------------------------------- Gezinmede kaybolmayan bildirim

const FLASH_KEY = 'artlift.flash';
const FLASH_MS = 15_000;

/**
 * "Kayıt telefonda saklandı" bildirimi. İnternet yokken sayfa geçişi tam sayfa yüklemedir (önbellekten); bildirim
 * yeni sayfada bir kez daha gösterilir, yoksa kullanıcı görmeden kaybolurdu.
 */
export function offlineToast(text: string) {
  toast.warning(text);
  try {
    sessionStorage.setItem(FLASH_KEY, JSON.stringify({ text, at: Date.now(), href: window.location.href }));
  } catch {
    /* depolama kapalı */
  }
}

/** Sayfa yeni yüklendiyse (tam sayfa gezinmesi) az önceki bildirimi gösterir. */
export function showFlash() {
  try {
    const raw = sessionStorage.getItem(FLASH_KEY);
    if (!raw) return;
    const f = JSON.parse(raw) as { text: string; at: number };
    // Bu sayfa açıldıktan sonra yazılmış bildirim bir sonraki sayfanındır (açılır açılmaz kaydedince yitmesin).
    if (f.at >= performance.timeOrigin) return;
    sessionStorage.removeItem(FLASH_KEY);
    if (Date.now() - f.at < FLASH_MS) toast.warning(f.text);
  } catch {
    /* bozuk kayıt: yok sayılır */
  }
}

/** İstemci gezinmesi başarıyla bittiyse (sayfa yeniden yüklenmedi) bekleyen bildirim silinir: iki kez gösterilmez. */
export function dropFlash() {
  try {
    sessionStorage.removeItem(FLASH_KEY);
  } catch {
    /* depolama kapalı */
  }
}
