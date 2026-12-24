/*
 * Artlift service worker: anlık bildirim (push) + saha ekranlarının internetsiz açılması.
 * Strateji (docs/02-mimari.md "Web çevrimdışı çalışma"):
 * - /_next/static ve simgeler: önce önbellek (dosya adları sürümlüdür).
 * - Saha sayfaları (ana sayfa, /field, /me, /pending...): önce ağ (kısa zaman aşımı), olmazsa son saklanan sayfa.
 *   Kimlikli sayfalar (/field/<id>) tek bir şablondan çizilir. Ofis ve müşteri portalı sayfaları SAKLANMAZ.
 * - RSC (istemci gezinmesi) istekleri: önce ağ, olmazsa saklanan yanıt; o da yoksa hata döner ve Next tam sayfa
 *   gezinmesine düşer (sayfa önbellekten açılır).
 * - API GET (yalnız saha sayfalarından gelen): önce ağ, olmazsa kişinin son bilinen yanıtı. Önbellek kullanıcıya
 *   bağlıdır; giriş/çıkış/kullanıcı değişiminde tümü silinir.
 * Hata olursa her istek olağan ağ davranışına düşer: bozuk bir önbellek kullanıcıyı kilitlemez.
 * Geliştirme kipinde (/sw.js?dev=1) çevrimdışı bölüm kapalıdır; yalnız bildirim çalışır.
 */
const VERSION = 'v1';
const PREFIX = 'artlift-';
const TAG = `-${VERSION}`;
const STATIC = `${PREFIX}static${TAG}`;
const PAGES = `${PREFIX}pages${TAG}`;
const META = `${PREFIX}meta${TAG}`;
const DATA = `${PREFIX}data${TAG}-`;
const OFFLINE_ENABLED = !new URL(self.location.href).searchParams.has('dev');

const PAGE_TIMEOUT_MS = 4000;
const API_TIMEOUT_MS = 6000;
const API = '/api/v1';
const OFFLINE_PAGE = '/offline';

const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** Kimlikli sayfaların şablonu bu kimlikle ısıtılır; istenen kimlik gövdede yerine yazılır. */
const TEMPLATE_ID = '00000000-0000-4000-8000-000000000000';
const TEMPLATES = ['/field/', '/field/faults/', '/field/work-orders/'].map((base) => ({
  re: new RegExp(`^${base.replace(/\//g, '\\/')}(${ID})$`, 'i'),
  url: base + TEMPLATE_ID,
}));
/** İnternetsiz açılan sayfalar. Ofis ekranları ve müşteri portalı bilerek dışarıda. */
const PAGE_SCOPE = [/^\/$/, /^\/field(\/.*)?$/, /^\/me(\/.*)?$/, /^\/pending$/, /^\/faults\/new$/, /^\/stock\/my$/, /^\/offline$/, /^\/login$/];
/** Hiçbir koşulda saklanmayan API yolları (oturum, portal, herkese açık uçlar, dosyalar, raporlar). */
const API_DENY = [/^\/auth\//, /^\/portal(\/|$)/, /^\/public\//, /^\/reports(\/|$)/, /^\/audit(\/|$)/, /\/(pdf|files|photos|photo|export)(\/|$)/];
const AUTH_WIPE = [/^\/auth\/login$/, /^\/auth\/logout$/, /^\/auth\/view-as(\/stop)?$/];
const ASSETS = /^\/(icon[^/]*|apple-touch-icon\.png|badge-96\.png|logo[^/]*|favicon\.ico|manifest\.webmanifest)$/;

const inScope = (pathname) => PAGE_SCOPE.some((re) => re.test(pathname));

// ---------------------------------------------------------------- Kurulum ve sürüm

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      // Yeni sürüm: eski sürümün bütün önbellekleri silinir.
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith(PREFIX) && !(n.endsWith(TAG) || n.includes(`${TAG}-`))).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  ),
);

// ---------------------------------------------------------------- Küçük kalıcı kayıt (kullanıcı, derleme)

async function metaGet(key) {
  try {
    const res = await (await caches.open(META)).match(`/__meta/${key}`);
    return res ? await res.json() : null;
  } catch {
    return null;
  }
}
async function metaSet(key, value) {
  const cache = await caches.open(META);
  if (value === null) await cache.delete(`/__meta/${key}`);
  else await cache.put(`/__meta/${key}`, new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } }));
}

/** Önbelleğin sahibi (kişi kimliği). undefined: henüz okunmadı. */
let user;
async function currentUser() {
  if (user === undefined) user = await metaGet('user');
  return user;
}
async function wipeData() {
  user = null;
  await metaSet('user', null);
  const names = await caches.keys();
  await Promise.all(names.filter((n) => n.startsWith(`${PREFIX}data`)).map((n) => caches.delete(n)));
}
/** /me yanıtından önbellek sahibini belirler; kişi değiştiyse öncekinin verisi silinir. Müşteri için veri saklanmaz. */
async function adoptUser(me) {
  const roles = Array.isArray(me && me.roles) ? me.roles : [];
  const customer = roles.length > 0 && roles.every((r) => r && r.side === 'CUSTOMER');
  const id = !customer && me && me.user && typeof me.user.id === 'string' ? me.user.id : null;
  if ((await currentUser()) === id) return id;
  await wipeData();
  if (id) {
    user = id;
    await metaSet('user', id);
  }
  return id;
}

// ---------------------------------------------------------------- Yardımcılar

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
const isHtml = (res) => (res.headers.get('content-type') || '').includes('text/html');
const isJson = (res) => (res.headers.get('content-type') || '').includes('json');
const pageKey = (url) => url.origin + url.pathname;

async function staticFirst(request) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(request, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) await cache.put(request, res.clone());
  return res;
}

async function assetRevalidate(event, request) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(request, { ignoreVary: true });
  const fresh = fetch(request).then((res) => {
    if (res.ok) void cache.put(request, res.clone());
    return res;
  });
  if (!hit) return fresh;
  event.waitUntil(fresh.catch(() => undefined));
  return hit;
}

/** Saklanan sayfa: tam eşleşme, yoksa kimlikli sayfanın şablonu (kimlik gövdede değiştirilir). */
async function cachedPage(url) {
  const cache = await caches.open(PAGES);
  const hit = await cache.match(pageKey(url), { ignoreVary: true });
  if (hit) return hit;
  for (const t of TEMPLATES) {
    const m = t.re.exec(url.pathname);
    if (!m) continue;
    const tpl = await cache.match(url.origin + t.url, { ignoreVary: true });
    if (!tpl) return null;
    const body = (await tpl.text()).split(TEMPLATE_ID).join(m[1].toLowerCase());
    // Başlıklar (içerik güvenlik politikası ve tek kullanımlık anahtarı) gövdeyle birlikte saklandığı için tutarlıdır.
    return new Response(body, { status: 200, headers: tpl.headers });
  }
  return null;
}

async function offlinePage(url) {
  const hit = await (await caches.open(PAGES)).match(url.origin + OFFLINE_PAGE, { ignoreVary: true });
  return hit || Response.error();
}

async function pageNetworkFirst(event, request, url) {
  const cache = await caches.open(PAGES);
  const network = fetch(request).then(async (res) => {
    if (res.ok && !res.redirected && isHtml(res)) await cache.put(pageKey(url), res.clone());
    return res;
  });
  try {
    const res = await withTimeout(network, PAGE_TIMEOUT_MS);
    if (res.status >= 500) return (await cachedPage(url)) || res;
    return res;
  } catch (e) {
    const hit = await cachedPage(url);
    if (hit) {
      event.waitUntil(network.catch(() => undefined));
      return hit;
    }
    // Zaman aşımıysa ağ yanıtı beklenir; ağ yoksa "internet yok" sayfası.
    try {
      return await network;
    } catch {
      return offlinePage(url);
    }
  }
}

async function rscNetworkFirst(event, request) {
  const cache = await caches.open(PAGES);
  const network = fetch(request).then(async (res) => {
    if (res.ok && !res.redirected && (res.headers.get('content-type') || '').includes('text/x-component')) await cache.put(request, res.clone());
    return res;
  });
  try {
    return await withTimeout(network, PAGE_TIMEOUT_MS);
  } catch {
    const hit = await cache.match(request);
    if (hit) {
      event.waitUntil(network.catch(() => undefined));
      return hit;
    }
    // Saklı yanıt yok: hata döner, Next tam sayfa gezinmesine düşer ve sayfa önbellekten açılır.
    return Response.error();
  }
}

const apiKey = (url) => url.origin + url.pathname + (url.search.length > 1 ? url.search : '');
function cachedCopy(res) {
  const headers = new Headers(res.headers);
  headers.set('x-artlift-cached', '1');
  return new Response(res.body, { status: res.status, headers });
}

async function apiCacheable(event, request, path) {
  if (API_DENY.some((re) => re.test(path))) return false;
  if (request.headers.get('x-artlift-warm') === '1') return true;
  try {
    const client = event.clientId ? await self.clients.get(event.clientId) : null;
    return !!client && inScope(new URL(client.url).pathname);
  } catch {
    return false;
  }
}

async function apiNetworkFirst(event, request, url, path) {
  const key = apiKey(url);
  const fromCache = async () => {
    const id = await currentUser();
    if (!id) return null;
    const hit = await (await caches.open(DATA + id)).match(key, { ignoreVary: true });
    return hit ? cachedCopy(hit) : null;
  };
  // İstemci "ağ yok, saklananı ver" dedi (oturum yenilenemedi).
  if (request.headers.get('x-artlift-offline') === '1') return (await fromCache()) || Response.error();
  const network = fetch(request).then(async (res) => {
    if (res.ok && res.status === 200 && isJson(res)) {
      let id;
      if (path === '/me') id = await adoptUser(await res.clone().json());
      else id = await currentUser();
      if (id) await (await caches.open(DATA + id)).put(key, res.clone());
    }
    return res;
  });
  try {
    return await withTimeout(network, API_TIMEOUT_MS);
  } catch {
    const hit = await fromCache();
    if (hit) {
      event.waitUntil(network.catch(() => undefined));
      return hit;
    }
    return network;
  }
}

/** Oturum değiştiren istekler: yanıt ne olursa olsun kişiye bağlı çevrimdışı veri silinir (ortak telefon). */
async function authPassThrough(request) {
  try {
    return await fetch(request);
  } finally {
    await wipeData().catch(() => undefined);
  }
}

// ---------------------------------------------------------------- İstekler

self.addEventListener('fetch', (event) => {
  if (!OFFLINE_ENABLED) return;
  const request = event.request;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;
  const safe = (work) => event.respondWith(work().catch(() => fetch(request)));

  if (request.method !== 'GET') {
    if (request.method === 'POST' && path.startsWith(`${API}/auth/`) && AUTH_WIPE.some((re) => re.test(path.slice(API.length)))) {
      event.respondWith(authPassThrough(request));
    }
    return;
  }
  if (path.startsWith('/_next/static/')) return safe(() => staticFirst(request));
  if (ASSETS.test(path)) return safe(() => assetRevalidate(event, request));
  if (path.startsWith(`${API}/`)) {
    const apiPath = path.slice(API.length);
    return event.respondWith(
      (async () => {
        let cacheable = false;
        try {
          cacheable = await apiCacheable(event, request, apiPath);
        } catch {
          cacheable = false;
        }
        if (!cacheable) return fetch(request);
        return apiNetworkFirst(event, request, url, apiPath);
      })(),
    );
  }
  if (path.startsWith('/api/') || path.startsWith('/f/') || path.startsWith('/_next/')) return;
  const rsc = request.headers.get('rsc') === '1' || url.searchParams.has('_rsc');
  if (rsc) {
    if (inScope(path)) event.respondWith(rscNetworkFirst(event, request));
    return;
  }
  if (request.mode === 'navigate') {
    if (inScope(path)) return event.respondWith(pageNetworkFirst(event, request, url).catch(() => fetch(request)));
    // Kapsam dışı sayfa (ofis, portal): saklanmaz; ağ yoksa "bu sayfa internet ister" sayfası gösterilir.
    return event.respondWith(fetch(request).catch(() => offlinePage(url)));
  }
});

// ---------------------------------------------------------------- Isıtma ve temizlik (sayfadan gelen mesajlar)

const STATIC_REF = /\/_next\/static\/[^"'\\\s<>)]+/g;

async function cacheStatic(urls) {
  const cache = await caches.open(STATIC);
  for (const u of urls) {
    try {
      if (await cache.match(u, { ignoreVary: true })) continue;
      const res = await fetch(u);
      if (!res.ok) continue;
      await cache.put(u, res.clone());
      if (u.endsWith('.css')) {
        // Stil dosyasının çağırdığı yazı tipleri
        const css = await res.text();
        const fonts = [...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1].replace(/["']/g, '')).filter((x) => !x.startsWith('data:'));
        await cacheStatic(fonts.map((f) => new URL(f, new URL(u, self.location.origin)).pathname));
      }
    } catch {
      /* tek dosya alınamadı: sıradaki */
    }
  }
}

/** Saha sayfalarını ve gereken betik/stil dosyalarını önceden indirir (çevrimiçiyken, arka planda). */
async function warm(pages) {
  const cache = await caches.open(PAGES);
  let ok = 0;
  for (const p of pages) {
    try {
      const url = new URL(p, self.location.origin);
      if (url.origin !== self.location.origin || !inScope(url.pathname)) continue;
      const res = await fetch(url.pathname, { credentials: 'include', headers: { accept: 'text/html' } });
      if (!res.ok || res.redirected || !isHtml(res)) continue;
      await cache.put(pageKey(url), res.clone());
      const html = await res.text();
      await cacheStatic([...new Set(html.match(STATIC_REF) || [])]);
      ok += 1;
    } catch {
      /* ağ gitti: kalanlar sonraki açılışta */
    }
  }
  return ok;
}

self.addEventListener('message', (event) => {
  const data = event.data || {};
  const reply = (msg) => {
    if (event.ports && event.ports[0]) event.ports[0].postMessage(msg);
  };
  if (!OFFLINE_ENABLED) return reply({ ok: false });
  if (data.type === 'logout') {
    event.waitUntil(wipeData().then(() => reply({ ok: true })));
  } else if (data.type === 'build') {
    // Yeni yayın: eski sayfalar ve betikler silinir (ardından sayfa yeniden ısıtır).
    event.waitUntil(
      (async () => {
        const prev = await metaGet('build');
        const changed = prev !== data.id;
        if (changed) {
          if (prev !== null) await Promise.all([caches.delete(PAGES), caches.delete(STATIC)]);
          await metaSet('build', data.id);
        }
        reply({ ok: true, changed });
      })(),
    );
  } else if (data.type === 'warm') {
    event.waitUntil(warm(Array.isArray(data.pages) ? data.pages : []).then((count) => reply({ ok: true, count })));
  }
});

// ---------------------------------------------------------------- Anlık bildirim

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Artlift';
  const options = {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    tag: data.tag || undefined,
    // Acil (mahsur kalma) bildirimi kullanıcı dokunana kadar ekranda kalır ve tekrar ses/titreşim verir.
    renotify: !!(data.urgent && data.tag),
    requireInteraction: !!data.urgent,
    vibrate: data.urgent ? [400, 150, 400, 150, 400] : [200],
    data: { url: typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

/**
 * Tarayıcı bildirim kaydını kendiliğinden yeniledi (denetim 24.12.2026, web-kod-19): yeni adres sunucuya yazılır,
 * yoksa bildirimler (acil/mahsur dahil) sessizce kesilirdi. Oturum süresi dolmuşsa (401) uygulama bir sonraki
 * açılışta eşitler (lib/push.ts syncPushOnOpen).
 */
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const old = event.oldSubscription || null;
        let sub = event.newSubscription || (await self.registration.pushManager.getSubscription());
        if (!sub && old && old.options && old.options.applicationServerKey) {
          sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: old.options.applicationServerKey });
        }
        if (!sub) return;
        const j = sub.toJSON();
        const send = (path, body) =>
          fetch(`${API}${path}`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', 'x-requested-with': 'artlift' }, body: JSON.stringify(body) });
        const res = await send('/me/push/subscriptions', { endpoint: j.endpoint, keys: j.keys });
        if (res.ok && old && old.endpoint && old.endpoint !== j.endpoint) await send('/me/push/subscriptions/remove', { endpoint: old.endpoint });
      } catch {
        /* ağ yok: uygulama açılınca eşitlenir */
      }
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of all) {
        if (new URL(c.url).origin === self.location.origin && 'focus' in c) {
          await c.focus();
          if ('navigate' in c) return c.navigate(url);
          return;
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
