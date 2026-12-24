import { noteNetwork } from './offline';
import { noteServerDate } from './server-clock';

/**
 * API istemcisi. Oturum httpOnly çerezlerde durur; erişim süresi dolunca
 * bir kez sessizce yenilenir, yenilenemezse giriş ekranına dönülür.
 * İnternet yokken (24.12.2026): oturum yenilenemese de giriş ekranına ATILMAZ; okuma istekleri telefondaki son
 * bilinen yanıtla (service worker önbelleği) karşılanır, yazma istekleri `NETWORK` hatası verir (kuyruğa girer).
 */
export type ApiErrorBody = {
  code: string;
  messageKey: string;
  fields?: Record<string, string>;
  meta?: Record<string, unknown>;
  /** Beklenmeyen sunucu hatasında (500) hata numarası; kullanıcı aradığında kayıtta bu numarayla bulunur. */
  errorId?: string;
};

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: ApiErrorBody,
  ) {
    super(body.code);
  }
  get code() {
    return this.body.code;
  }
}

const BASE = '/api/v1';
/** Sunucuya başarılı bir yazma (POST/PATCH/PUT/DELETE) yapıldı. */
export const WRITE_EVENT = 'artlift-write';
/** ok: yenilendi · denied: sunucu oturumu reddetti (giriş gerekir) · offline: sunucuya ulaşılamadı (oturum durur). */
type RefreshResult = 'ok' | 'denied' | 'offline';
let refreshing: Promise<RefreshResult> | null = null;

async function refreshOnce(): Promise<RefreshResult> {
  refreshing ??= fetch(`${BASE}/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'x-requested-with': 'artlift' },
  })
    .then((r): RefreshResult => (r.ok ? 'ok' : r.status === 401 || r.status === 403 ? 'denied' : 'offline'))
    .catch((): RefreshResult => 'offline')
    .finally(() => {
      setTimeout(() => (refreshing = null), 0);
    });
  return refreshing;
}

const NETWORK_ERROR = () => new ApiError(0, { code: 'NETWORK', messageKey: 'errors.network' });

type Options = { method?: string; body?: unknown; form?: FormData; retry?: boolean; /** Çevrimdışı ısıtma: yanıt hangi sayfadan istenirse istensin telefonda saklanır. */ warm?: boolean; /** Yalnız telefondaki kopya (oturum yenilenemedi). */ cachedOnly?: boolean };

export async function api<T = unknown>(path: string, opts: Options = {}): Promise<T> {
  const headers: Record<string, string> = { 'x-requested-with': 'artlift' };
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const method = opts.method ?? 'GET';
  if (opts.warm) headers['x-artlift-warm'] = '1';
  if (opts.cachedOnly) headers['x-artlift-offline'] = '1';
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method, credentials: 'include', headers, body });
  } catch {
    noteNetwork(false);
    throw NETWORK_ERROR();
  }
  // Yanıt telefondaki kopyadan geldiyse sunucuya ulaşılamamıştır ("internet yok" şeridi).
  const cached = res.headers.get('x-artlift-cached') === '1';
  noteNetwork(!cached);
  const isAuthCall = path.startsWith('/auth/');
  if (res.ok && isAuthCall) loggedOut = path === '/auth/logout';
  if (res.status === 401 && !isAuthCall && opts.retry !== false) {
    const r = await refreshOnce();
    if (r === 'ok') return api<T>(path, { ...opts, retry: false });
    if (r === 'offline') {
      // Oturum yenilenemedi çünkü sunucuya ulaşılamıyor: kullanıcı giriş ekranına atılmaz.
      noteNetwork(false);
      if (method === 'GET' && !opts.cachedOnly) return api<T>(path, { ...opts, retry: false, cachedOnly: true });
      throw NETWORK_ERROR();
    }
    onSessionExpired();
  }
  // Sunucu saati yalnız gerçek yanıttan okunur (telefondaki kopyanın tarihi eskidir).
  if (!cached) noteServerDate(res.headers.get('date'));
  // Başarılı her yazma işlemi duyurulur: ana sayfa sayıları gibi özetler bir sonraki açılışta tazelenir.
  if (res.ok && method !== 'GET' && !isAuthCall && typeof window !== 'undefined') window.dispatchEvent(new Event(WRITE_EVENT));
  if (res.status === 204) return undefined as T;
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    throw new ApiError(res.status, data?.code ? data : { code: 'INTERNAL', messageKey: 'errors.internal' });
  }
  return data as T;
}

/**
 * Dosya (PDF vb.) isteği: oturum çerezleriyle; erişim süresi dolmuşsa bir kez sessizce yenileyip tekrar dener.
 * Hata durumunda `ApiError` atar (bağlantı yoksa `NETWORK`).
 */
export async function fetchFile(url: string): Promise<Response> {
  const go = () => fetch(url, { credentials: 'include', headers: { 'x-requested-with': 'artlift' } });
  let res: Response;
  try {
    res = await go();
    if (res.status === 401 && (await refreshOnce()) === 'ok') res = await go();
  } catch {
    throw new ApiError(0, { code: 'NETWORK', messageKey: 'errors.network' });
  }
  if (!res.ok) {
    const data = res.headers.get('content-type')?.includes('json') ? await res.json().catch(() => null) : null;
    throw new ApiError(res.status, data?.code ? data : { code: 'INTERNAL', messageKey: 'errors.internal' });
  }
  return res;
}

/**
 * Oturum düştüğünde giriş sayfasına atmadan önce araya girebilen dinleyici (hiz-erisilebilirlik-12): ekranda
 * yazılmakta olan form varsa sayfa değişmez, "Oturumunuz kapandı" penceresi açılır. true dönerse yönlendirme yapılmaz.
 */
let sessionExpiredHandler: (() => boolean) | null = null;
export function setSessionExpiredHandler(fn: (() => boolean) | null) {
  sessionExpiredHandler = fn;
}

/** Giriş sayfasına gider; giriş yapınca aynı sayfaya dönülür. */
export function goToLogin() {
  if (typeof window === 'undefined') return;
  const here = window.location.pathname + window.location.search;
  if (!window.location.pathname.startsWith('/login')) {
    window.location.assign(`/login?next=${encodeURIComponent(here)}`);
  }
}

/**
 * Kişi "Çıkış yap" dedi: arkada kalan bir istek (ör. menü sayaçları) 401 alınca "oturum düştü" sayılmaz. Yoksa giriş
 * sayfası ikinci kez, öncekinin sayfasına dönüş adresiyle yüklenirdi (ortak telefon). Yeni girişte sıfırlanır.
 */
let loggedOut = false;

function onSessionExpired() {
  if (typeof window === 'undefined' || loggedOut) return;
  if (sessionExpiredHandler?.()) return;
  goToLogin();
}

export const post = <T = unknown>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body ?? {} });
export const patch = <T = unknown>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body });
export const put = <T = unknown>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body });
export const del = <T = unknown>(path: string) => api<T>(path, { method: 'DELETE' });
