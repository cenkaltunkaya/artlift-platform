'use client';

/**
 * Uygulama içi gezinme yığını (Cenk 22.12, "geri beni Tekliflere atıyor" videosu).
 *
 * Kural: "‹ Geri" (üst çubuk, sayfadaki geri düğmesi, soldan çekme) kullanıcıyı bu sayfaya hangi sayfadan geldiyse
 * oraya, kaldığı yere (süzgeç, sekme, kaydırma) döndürür.
 * - Aynı sayfada yapılan işlemler (pasife al, arşivle, kaydet, sekme/süzgeç değiştir, yenile) hedefi değiştirmez.
 * - Form kaydedilip ayrıntıya geçildiyse geri, formdan önceki sayfaya döner (kaydedilmiş forma değil).
 * - Bir sayfaya döngüyle yeniden gelindiyse (cari > bina > aynı cari) geri, o sayfaya ilk gelinen yere döner.
 * - Sayfa doğrudan adresle / bildirimden açıldıysa uygulama içi geçmiş yoktur: sayfanın sabit üst sayfası kullanılır.
 *
 * Tarayıcı geçmişinin birebir kopyası sessionStorage'da tutulur (her kayıt = bir geçmiş adımı). Geri dönüş
 * `history.go(-n)` ile yapılır: geçmiş büyümez, sayfa kaldığı yerden açılır. Next yönlendiricisi geçmişi
 * `history.pushState/replaceState` ile değiştirdiği için bu ikisi izlenir; tarayıcı geri/ileri `popstate` ile.
 */

export type NavEntry = {
  /** Adres (yol + sorgu; # yok). */
  url: string;
  /** Sayfanın başlığı (h1): geri etiketi için. */
  label?: string;
  /** Kaydedilmiş form: geri dönüşte atlanır. */
  done?: boolean;
  /** Geri tuşu bekçisi (adımlı form adımı, açık menü/alt pencere): aynı sayfanın ek geçmiş adımı; geri hedefi olmaz. */
  guard?: string;
  /** Sahibi (pencere/menü) kapanmış bekçi: yok sayılır; geri tuşu üstünden atlar (bkz. retireGuard). */
  stale?: boolean;
};
type State = { entries: NavEntry[]; pos: number };

const KEY = 'artlift.navStack';
const MAX = 60;
/** Uygulama dışı sayfalar (giriş, şifre, herkese açık bağlantılar) geri hedefi olamaz. */
const OUTSIDE = /^\/(login|register|forgot-password|reset-password|change-password|two-factor-setup|q|unsubscribe|anket|hesap-silme|f)(\/|$)/;

export const pathOf = (url: string) => url.split(/[?#]/)[0] || '/';
const isForm = (url: string) => /\/(new|edit)$/.test(pathOf(url));
const here = () => location.pathname + location.search;
const norm = (u: string | URL) => {
  const x = new URL(u, location.href);
  return x.pathname + x.search;
};

let state: State = { entries: [], pos: -1 };
let version = 0;
let installed = false;
let popCount = 0;
/** Bir sonraki popstate kullanıcının değil bizim hareketimizdir (sahipsiz adımı atlama ya da geri alma): yeniden atlanmaz. */
let ownMove = false;
let ownTimer: number | undefined;
function moveBy(delta: number) {
  ownMove = true;
  window.clearTimeout(ownTimer);
  // Geçmişin başındaysa tarayıcı popstate göndermez; işaret sonraki gerçek geri tuşuna kalmasın.
  ownTimer = window.setTimeout(() => (ownMove = false), 500);
  window.history.go(delta);
}
let lastAnchor: { path: string; at: number } | null = null;
let rawPush: History['pushState'] | null = null;
const listeners = new Set<() => void>();

function save() {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* depolama kapalı: bellekte devam */
  }
}
function emit() {
  version++;
  save();
  listeners.forEach((l) => l());
}

/** Sayfa başlığı: h1'in kendi metni (rozetler hariç), yoksa tüm metni. */
function headingText(): string | undefined {
  const h = document.querySelector('#main h1');
  if (!h) return undefined;
  let own = '';
  h.childNodes.forEach((n) => {
    if (n.nodeType === Node.TEXT_NODE) own += n.textContent;
  });
  const text = (own.trim() || h.textContent || '').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 60) : undefined;
}
function captureLabel() {
  const cur = state.entries[state.pos];
  if (!cur || pathOf(cur.url) !== location.pathname) return;
  const label = headingText();
  if (label && label !== cur.label) {
    cur.label = label;
    save();
  }
}

function push(url: string) {
  const cur = state.entries[state.pos];
  // Formdan tıklama dışı (kaydet sonrası) çıkış: form "kullanıldı", geri dönüşte atlanır.
  if (cur && isForm(cur.url) && pathOf(cur.url) !== pathOf(url)) {
    const byLink = lastAnchor && lastAnchor.path === pathOf(url) && Date.now() - lastAnchor.at < 15_000;
    if (!byLink) {
      cur.done = true;
      // Adımlı formun bekçi adımının altındaki asıl form adımı da kullanılmış sayılır.
      for (let i = state.pos - 1; i >= 0 && pathOf(state.entries[i]!.url) === pathOf(cur.url); i--) state.entries[i]!.done = true;
    }
  }
  state.entries = state.entries.slice(0, state.pos + 1);
  state.entries.push({ url });
  if (state.entries.length > MAX) state.entries = state.entries.slice(-MAX);
  state.pos = state.entries.length - 1;
  lastAnchor = null;
  emit();
}
function replace(url: string) {
  if (state.pos < 0) return push(url);
  const cur = state.entries[state.pos]!;
  if (pathOf(cur.url) === pathOf(url)) cur.url = url; // süzgeç/sekme değişti: aynı sayfa
  else {
    // Adımlı formun bekçi adımı değiştiriliyorsa (kaydet → ayrıntı) altındaki asıl form adımı kullanılmış sayılır.
    if (cur.guard) for (let i = state.pos - 1; i >= 0 && pathOf(state.entries[i]!.url) === pathOf(cur.url); i--) state.entries[i]!.done = true;
    state.entries[state.pos] = { url };
  }
  emit();
}
function reset(url: string) {
  state = { entries: [{ url }], pos: 0 };
  emit();
}

function onPop() {
  popCount++;
  // DOM hâlâ eski sayfada: başlığını al.
  captureLabel();
  const url = here();
  const { entries, pos } = state;
  const same = (i: number) => entries[i]?.url === url;
  const samePath = (i: number) => !!entries[i] && pathOf(entries[i]!.url) === location.pathname;
  let next = -1;
  if (same(pos - 1)) next = pos - 1;
  else if (same(pos + 1)) next = pos + 1;
  else if (samePath(pos)) next = pos; // yalnız # değişti
  else {
    for (let i = pos - 1; i >= 0 && next < 0; i--) if (samePath(i)) next = i;
    for (let i = pos + 1; i < entries.length && next < 0; i++) if (samePath(i)) next = i;
  }
  if (next < 0) return reset(url);
  const back = next < pos;
  // Kapanmış pencerelerin bekçi adımları yokmuş gibi: geri tuşunun gerçek hedefi, onlar atlanınca bir önceki adımdır.
  const target = back ? liveIndex(liveIndex(pos) - 1) : next;
  const skipping = back && !ownMove && (!!entries[pos]?.stale || !!entries[next]!.stale);
  ownMove = false;
  state.pos = next;
  entries[next]!.url = url;
  emit();
  if (skipping && target < next) {
    let i = target;
    // Hedef kullanılmış bir formsa (canlı bekçi değilse) o da atlanır.
    while (i > 0 && entries[i]!.done && !entries[i]!.guard) i--;
    return moveBy(i - next);
  }
  // Tarayıcının kendi geri hareketi kaydedilmiş bir forma düştüyse formu atla.
  if (back && entries[next]!.done) {
    let i = next - 1;
    while (i >= 0 && entries[i]!.done) i--;
    if (i >= 0) history.go(i - next);
  }
}

/** Yığını kurar (bir kez). Sayfa açılışında: yenileme / geri-ileri ise eski yığın sürer, yeni açılışta sıfırlanır. */
export function installNavStack() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const url = here();
  let restored: State | null = null;
  try {
    restored = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as State | null;
  } catch {
    restored = null;
  }
  const nav = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
  const kept = nav?.type === 'reload' || nav?.type === 'back_forward';
  if (kept && restored && Array.isArray(restored.entries) && restored.entries[restored.pos]) {
    state = restored;
    const cur = state.entries[state.pos]!;
    if (pathOf(cur.url) !== location.pathname) {
      const i = state.entries.findLastIndex((e) => pathOf(e.url) === location.pathname);
      if (i >= 0) state.pos = i;
      else state = { entries: [{ url }], pos: 0 };
    }
    // Sayfa yenilendi: açık pencere ve form adımı kalmadı, eski bekçi adımları artık kimsenin değil.
    for (const e of state.entries) if (e.guard) e.stale = true;
    state.entries[state.pos]!.url = url;
    save();
  } else {
    state = { entries: [{ url }], pos: 0 };
    save();
  }

  const h = window.history;
  const origPush = h.pushState;
  rawPush = origPush;
  const origReplace = h.replaceState;
  h.pushState = function (data: unknown, unused: string, u?: string | URL | null) {
    const before = here();
    origPush.call(h, data, unused, u);
    if (u == null) return;
    const after = norm(u);
    if (after !== before) push(after);
  };
  h.replaceState = function (data: unknown, unused: string, u?: string | URL | null) {
    const before = here();
    origReplace.call(h, data, unused, u);
    if (u == null) return;
    const after = norm(u);
    if (after !== before) replace(after);
  };
  window.addEventListener('popstate', onPop);
  // Bağlantıya tıklama: hangi adrese kullanıcı kendi isteğiyle gittiğini ve çıkılan sayfanın başlığını kaydeder.
  document.addEventListener(
    'click',
    (e) => {
      captureLabel();
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (a && a.origin === location.origin) lastAnchor = { path: a.pathname, at: Date.now() };
    },
    true,
  );
  // Başlık veriler gelince değişir; kısa aralıkla güncel tutulur.
  let timer: number | undefined;
  new MutationObserver(() => {
    window.clearTimeout(timer);
    timer = window.setTimeout(captureLabel, 250);
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
}

const GUARD_FLAG = '__artliftGuard';

/**
 * Geri tuşu bekçisi (denetim 24.12.2026, ekran-telefon-01/02): aynı adrese ek bir geçmiş adımı ekler. Telefonun geri
 * tuşu (ya da kenardan çekme) bu adımı tüketir; sayfa değişmez, dinleyen bileşen (adımlı form, açık menü) kendi işini
 * yapar. Yığında `guard` + `done` olarak durur: geri hedefi olmaz, üstünden atlanır; sayım birebir kalır.
 */
export function pushGuard(id: string) {
  if (typeof window === 'undefined') return;
  const cur = state.entries[state.pos];
  // Az önce kapanan pencerenin bekçi adımı duruyorsa yenisi eklenmez, o kullanılır (geçmiş büyümez).
  if (cur?.stale && cur.guard && pathOf(cur.url) === location.pathname) {
    state.entries[state.pos] = { url: here(), done: true, guard: id };
    return emit();
  }
  const h = window.history;
  (rawPush ?? h.pushState).call(h, { ...(h.state as object | null), [GUARD_FLAG]: true }, '');
  if (state.pos < 0) return;
  state.entries = state.entries.slice(0, state.pos + 1);
  state.entries.push({ url: here(), done: true, guard: id });
  state.pos = state.entries.length - 1;
  emit();
}
/**
 * Pencere kapandı (kaydet, vazgeç, ×): bekçi adımı geçmişten silinmez, yalnız "sahipsiz" sayılır. Kapanışla birlikte
 * başlayan bir sayfa geçişiyle yarışacak `history.back()` atılmaz; sonraki geri tuşu bu adımın üstünden atlar (`onPop`).
 */
export function retireGuard(id: string) {
  let hit = false;
  for (const e of state.entries)
    if (e.guard === id && !e.stale) {
      e.stale = true;
      hit = true;
    }
  if (hit) emit();
}
/** Sahipsiz bekçileri atlayarak i ya da altındaki ilk gerçek adım (-1: yok). */
function liveIndex(i: number) {
  while (i >= 0 && state.entries[i]?.stale) i--;
  return i;
}
/** En üstteki adım bu bileşenin (kapanmış) bekçisiyse geçmişten geri alır; sayfa ve diğer pencereler etkilenmez. */
export function dropGuard(id: string) {
  const cur = state.entries[state.pos];
  if (cur?.guard !== id || pathOf(cur.url) !== location.pathname) return;
  moveBy(-1);
}

/** Şu an bir bekçi adımının (id verilirse o bileşenin bekçisinin) üstünde miyiz? Sahipsiz bekçiler sayılmaz. */
export function onGuard(id?: string) {
  const cur = state.entries[liveIndex(state.pos)];
  return !!cur?.guard && (id === undefined || cur.guard === id) && pathOf(cur.url) === location.pathname;
}

/** Az önce (1 sn) uygulama içi bir bağlantıya tıklandı mı (sayfa geçişi yolda)? */
export const recentLinkClick = () => !!lastAnchor && Date.now() - lastAnchor.at < 1000;

export function subscribeNav(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
export const navVersion = () => version;
export const popsSoFar = () => popCount;

/**
 * Bu sayfanın uygulama içi geri hedefi: geçmişte, bu sayfaya ilk gelinen adımdan önceki, kaydedilmiş form
 * olmayan, uygulama içi sayfa. Yoksa null (sabit üst sayfa kullanılır).
 */
export function backEntry(): (NavEntry & { delta: number }) | null {
  const { entries, pos } = state;
  const cur = entries[pos];
  if (!cur || typeof window === 'undefined' || pathOf(cur.url) !== location.pathname) return null;
  const path = pathOf(cur.url);
  let first = pos;
  for (let i = pos - 1; i >= 0; i--) if (pathOf(entries[i]!.url) === path) first = i;
  for (let i = first - 1; i >= 0; i--) {
    const e = entries[i]!;
    if (e.done || OUTSIDE.test(pathOf(e.url)) || pathOf(e.url) === path) continue;
    return { ...e, delta: i - pos };
  }
  return null;
}

/** Testler ve teşhis için. */
export const navStackSnapshot = () => ({ ...state, entries: state.entries.map((e) => ({ ...e })) });
