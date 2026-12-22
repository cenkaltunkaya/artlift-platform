import { noteServerDate } from './server-clock';

/**
 * API istemcisi. Oturum httpOnly çerezlerde durur; erişim süresi dolunca
 * bir kez sessizce yenilenir, yenilenemezse giriş ekranına dönülür.
 */
export type ApiErrorBody = {
  code: string;
  messageKey: string;
  fields?: Record<string, string>;
  meta?: Record<string, unknown>;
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
let refreshing: Promise<boolean> | null = null;

async function refreshOnce(): Promise<boolean> {
  refreshing ??= fetch(`${BASE}/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'x-requested-with': 'artlift' },
  })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      setTimeout(() => (refreshing = null), 0);
    });
  return refreshing;
}

type Options = { method?: string; body?: unknown; form?: FormData; retry?: boolean };

export async function api<T = unknown>(path: string, opts: Options = {}): Promise<T> {
  const headers: Record<string, string> = { 'x-requested-with': 'artlift' };
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method: opts.method ?? 'GET', credentials: 'include', headers, body });
  } catch {
    throw new ApiError(0, { code: 'NETWORK', messageKey: 'errors.network' });
  }
  const isAuthCall = path.startsWith('/auth/');
  if (res.status === 401 && !isAuthCall && opts.retry !== false) {
    if (await refreshOnce()) return api<T>(path, { ...opts, retry: false });
    onSessionExpired();
  }
  noteServerDate(res.headers.get('date'));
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
    if (res.status === 401 && (await refreshOnce())) res = await go();
  } catch {
    throw new ApiError(0, { code: 'NETWORK', messageKey: 'errors.network' });
  }
  if (!res.ok) {
    const data = res.headers.get('content-type')?.includes('json') ? await res.json().catch(() => null) : null;
    throw new ApiError(res.status, data?.code ? data : { code: 'INTERNAL', messageKey: 'errors.internal' });
  }
  return res;
}

function onSessionExpired() {
  if (typeof window === 'undefined') return;
  const here = window.location.pathname + window.location.search;
  if (!window.location.pathname.startsWith('/login')) {
    window.location.assign(`/login?next=${encodeURIComponent(here)}`);
  }
}

export const post = <T = unknown>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body ?? {} });
export const patch = <T = unknown>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body });
export const put = <T = unknown>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body });
export const del = <T = unknown>(path: string) => api<T>(path, { method: 'DELETE' });
