import { noteServerDate } from '../lib/server-clock';

/**
 * Mobil API istemcisi (mimari M.2, M.7; ADR-0003, ADR-0006).
 * - Her istekte `X-Client: mobile`, `X-Tenant`, `X-App-Version`, `X-App-Platform`; oturum `Authorization: Bearer`.
 * - Erişim token'ı yalnız bellekte; yenileme token'ı güvenli depoda (TokenStore).
 * - Yenileme TEK UÇUŞ: aynı anda 401 alan istekler tek yenileme bekler (dönüşümlü token).
 * - 401 SESSION_WIPE → `onSessionWipe` (telefondaki iş verisi silinir). Diğer 401 → `onSessionExpired` (yalnız yeniden giriş).
 * - 426 APP_UPDATE_REQUIRED → `onUpdateRequired` (güncelleme ekranı).
 * Saf modül: React Native'e bağımlı değil (testte sahte fetch verilir).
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
    this.name = 'ApiError';
  }
  get code() {
    return this.body.code;
  }
  /** Ağ hatası / zaman aşımı (sunucuya ulaşılamadı). */
  get isNetwork() {
    return this.status === 0;
  }
}

export interface TokenStore {
  getRefresh(): Promise<string | null>;
  setRefresh(token: string | null): Promise<void>;
}

export type UpdateRequiredMeta = { minVersion: string; storeUrl: string };

export interface ApiClientOptions {
  baseUrl: string;
  tenant: string;
  appVersion: string;
  platform: 'ios' | 'android' | 'web';
  tokens: TokenStore;
  fetch?: typeof fetch;
  timeoutMs?: number;
  onSessionWipe?: () => void | Promise<void>;
  onSessionExpired?: () => void | Promise<void>;
  onUpdateRequired?: (meta: UpdateRequiredMeta) => void;
}

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  form?: FormData;
  headers?: Record<string, string>;
  /** false: oturumsuz istek (Bearer eklenmez, 401'de yenileme denenmez). */
  auth?: boolean;
  timeoutMs?: number;
};

export type RawResponse<T = unknown> = { status: number; headers: Headers; data: T | null };

export type LoginInput = { phone: string; password: string; totp?: string };
export type LoginResult = { accessToken: string; refreshToken: string; mustChangePassword: boolean };

type RefreshOutcome = 'OK' | 'WIPE' | 'EXPIRED' | 'NETWORK';

const NETWORK_ERROR: ApiErrorBody = { code: 'NETWORK', messageKey: 'errors.network' };
const INTERNAL_ERROR: ApiErrorBody = { code: 'INTERNAL', messageKey: 'errors.internal' };

export class ApiClient {
  private access: string | null = null;
  private refreshing: Promise<RefreshOutcome> | null = null;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly o: ApiClientOptions) {
    this.fetchImpl = o.fetch ?? ((...args) => fetch(...args));
  }

  get hasAccessToken() {
    return !!this.access;
  }

  setAccessToken(token: string | null) {
    this.access = token;
  }

  /**
   * Resim isteği başlıkları (profil fotoğrafı; `Image source.headers`). Fotoğraf ucu da giriş ister: Bearer ve firma
   * başlığı gider, JSON `accept` gitmez. Token henüz yoksa (açılışta yenileme bitmeden) Bearer'sız döner.
   */
  imageHeaders(): Record<string, string> {
    const { accept: _accept, ...h } = this.headers();
    return h;
  }

  private headers(extra?: Record<string, string>, withAuth = true): Record<string, string> {
    const h: Record<string, string> = {
      accept: 'application/json',
      'x-client': 'mobile',
      'x-tenant': this.o.tenant,
      'x-app-version': this.o.appVersion,
      'x-app-platform': this.o.platform,
      'x-requested-with': 'artlift',
      ...extra,
    };
    if (withAuth && this.access) h.authorization = `Bearer ${this.access}`;
    return h;
  }

  private async send(path: string, opts: RequestOptions, withAuth: boolean): Promise<Response> {
    const headers = this.headers(opts.headers, withAuth);
    let body: BodyInit | undefined;
    if (opts.form) body = opts.form;
    else if (opts.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    const ctrl = typeof AbortController === 'undefined' ? null : new AbortController();
    const ms = opts.timeoutMs ?? this.o.timeoutMs ?? 30_000;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
    try {
      const res = await this.fetchImpl(`${this.o.baseUrl}${path}`, {
        method: opts.method ?? 'GET',
        headers,
        body,
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
      // Ar-Ge tur 8: sunucu saati (arıza hedef süresi sayacı).
      noteServerDate(res.headers?.get?.('date'));
      return res;
    } catch {
      throw new ApiError(0, NETWORK_ERROR);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private static async parse(res: Response): Promise<unknown> {
    if (res.status === 204 || res.status === 304) return null;
    const type = res.headers.get('content-type') ?? '';
    if (!type.includes('json')) return null;
    try {
      return await res.json();
    } catch {
      return null;
    }
  }

  private static errorBody(data: unknown): ApiErrorBody {
    if (data && typeof data === 'object' && typeof (data as { code?: unknown }).code === 'string') {
      const d = data as ApiErrorBody;
      return { ...d, messageKey: d.messageKey ?? `errors.${d.code.toLowerCase()}` };
    }
    return INTERNAL_ERROR;
  }

  /** Tek uçuşlu yenileme: aynı anda çağıranlar aynı sonucu bekler. */
  refresh(): Promise<RefreshOutcome> {
    this.refreshing ??= this.doRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async doRefresh(): Promise<RefreshOutcome> {
    const token = await this.o.tokens.getRefresh();
    if (!token) return 'EXPIRED';
    let res: Response;
    try {
      res = await this.send('/auth/refresh', { method: 'POST', body: { refreshToken: token } }, false);
    } catch {
      return 'NETWORK';
    }
    const data = await ApiClient.parse(res);
    if (res.ok) {
      const t = data as LoginResult;
      this.access = t.accessToken;
      await this.o.tokens.setRefresh(t.refreshToken);
      return 'OK';
    }
    if (res.status >= 500 || res.status === 408 || res.status === 429) return 'NETWORK';
    const body = ApiClient.errorBody(data);
    this.access = null;
    if (body.code === 'SESSION_WIPE') {
      await this.o.onSessionWipe?.();
      return 'WIPE';
    }
    // Süresi dolmuş / iptal edilmiş oturum: yalnız yeniden giriş istenir, telefondaki veri SİLİNMEZ.
    await this.o.tokens.setRefresh(null);
    await this.o.onSessionExpired?.();
    return 'EXPIRED';
  }

  /** Ham yanıt (ETag/304 gibi başlıklar gerekenler için). 2xx ve 304 dışı yanıtlar ApiError fırlatır. */
  async raw<T = unknown>(path: string, opts: RequestOptions = {}): Promise<RawResponse<T>> {
    const withAuth = opts.auth !== false;
    if (withAuth && !this.access) {
      const r = await this.refresh();
      if (r === 'WIPE') throw new ApiError(401, { code: 'SESSION_WIPE', messageKey: 'errors.session_wipe' });
      if (r === 'NETWORK') throw new ApiError(0, NETWORK_ERROR);
      if (r === 'EXPIRED') throw new ApiError(401, { code: 'UNAUTHORIZED', messageKey: 'errors.unauthorized' });
    }
    let res = await this.send(path, opts, withAuth);
    if (res.status === 401 && withAuth) {
      const first = ApiClient.errorBody(await ApiClient.parse(res));
      if (first.code === 'SESSION_WIPE') {
        this.access = null;
        await this.o.onSessionWipe?.();
        throw new ApiError(401, first);
      }
      const r = await this.refresh();
      if (r === 'OK') res = await this.send(path, opts, true);
      else if (r === 'WIPE') throw new ApiError(401, { code: 'SESSION_WIPE', messageKey: 'errors.session_wipe' });
      else if (r === 'NETWORK') throw new ApiError(0, NETWORK_ERROR);
      else throw new ApiError(401, first);
    }
    const data = await ApiClient.parse(res);
    if (res.ok || res.status === 304) return { status: res.status, headers: res.headers, data: data as T | null };
    const body = ApiClient.errorBody(data);
    if (res.status === 426 && body.code === 'APP_UPDATE_REQUIRED') {
      const meta = (body.meta ?? {}) as Partial<UpdateRequiredMeta>;
      this.o.onUpdateRequired?.({ minVersion: String(meta.minVersion ?? ''), storeUrl: String(meta.storeUrl ?? '') });
    }
    if (res.status === 401 && body.code === 'SESSION_WIPE') {
      this.access = null;
      await this.o.onSessionWipe?.();
    }
    throw new ApiError(res.status, body);
  }

  async request<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
    return (await this.raw<T>(path, opts)).data as T;
  }

  get<T = unknown>(path: string) {
    return this.request<T>(path);
  }
  post<T = unknown>(path: string, body?: unknown) {
    return this.request<T>(path, { method: 'POST', body: body ?? {} });
  }
  put<T = unknown>(path: string, body: unknown) {
    return this.request<T>(path, { method: 'PUT', body });
  }

  /** Telefon + şifre (+ iki adımlı kod). İki adım gerekiyorsa 401 TOTP_REQUIRED fırlatır. */
  async login(input: LoginInput): Promise<LoginResult> {
    const r = await this.request<LoginResult>('/auth/login', { method: 'POST', body: input, auth: false });
    this.access = r.accessToken;
    await this.o.tokens.setRefresh(r.refreshToken);
    return r;
  }

  /** Sunucuda oturumu kapatır (çekim yoksa sessizce geçer) ve token'ları siler. */
  async logout(): Promise<void> {
    const token = await this.o.tokens.getRefresh();
    try {
      if (token) await this.send('/auth/logout', { method: 'POST', body: { refreshToken: token } }, false);
    } catch {
      /* çekim yok: oturum sunucuda süresi dolunca kapanır */
    }
    this.access = null;
    await this.o.tokens.setRefresh(null);
  }

  /** Yerel temizlik (SESSION_WIPE): sunucuya gitmeden token'ları unutur. */
  async forget(): Promise<void> {
    this.access = null;
    await this.o.tokens.setRefresh(null);
  }
}
