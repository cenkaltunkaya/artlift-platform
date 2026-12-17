import { ApiClient, type TokenStore } from '../api/client';

export class MemoryTokens implements TokenStore {
  constructor(public refresh: string | null = null) {}
  async getRefresh() {
    return this.refresh;
  }
  async setRefresh(t: string | null) {
    this.refresh = t;
  }
}

export type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
export type Handler = (c: Call) => { status: number; body?: unknown; headers?: Record<string, string> } | 'NETWORK';

export function json(status: number, body?: unknown, headers: Record<string, string> = {}) {
  return { status, body, headers };
}

/** Sahte fetch: çağrıları kaydeder, yanıtı işleyiciden üretir. */
export function fakeFetch(handler: Handler) {
  const calls: Call[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    let body: unknown = init?.body;
    if (typeof body === 'string') body = JSON.parse(body);
    const call: Call = { url: String(input), method: init?.method ?? 'GET', headers, body };
    calls.push(call);
    const r = handler(call);
    if (r === 'NETWORK') throw new TypeError('Network request failed');
    const h = new Headers({ ...(r.body === undefined ? {} : { 'content-type': 'application/json' }), ...r.headers });
    return new Response(r.body === undefined || r.status === 304 || r.status === 204 ? null : JSON.stringify(r.body), {
      status: r.status,
      headers: h,
    });
  }) as typeof fetch;
  return { fn, calls };
}

export function makeApi(handler: Handler, opts: { refresh?: string | null; hooks?: Partial<ConstructorParameters<typeof ApiClient>[0]> } = {}) {
  const tokens = new MemoryTokens(opts.refresh ?? null);
  const f = fakeFetch(handler);
  const api = new ApiClient({
    baseUrl: 'https://x.test/api/v1',
    tenant: 'artlift',
    appVersion: '1.0.0',
    platform: 'android',
    tokens,
    fetch: f.fn,
    ...opts.hooks,
  });
  return { api, tokens, calls: f.calls };
}
