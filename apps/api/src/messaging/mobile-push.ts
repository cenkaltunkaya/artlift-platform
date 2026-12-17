import { Logger } from '@nestjs/common';
import type { Env } from '../config/env.js';
import { ProviderError } from './providers.js';

/**
 * Aşama 14 — mobil uygulama bildirimi (ADR-0006: Expo Push Service). Arayüz arkasındadır: Expo'dan çıkmak gerekirse
 * yalnız sağlayıcı sınıfı değişir (cihaz `native_token`'ı da saklanıyor). Sunucuda Google/Apple kütüphanesi yok;
 * Expo'nun HTTP API'si doğrudan çağrılır (ek bağımlılık yok).
 *
 * Expo "bilet" (ticket) döner; asıl teslim sonucu ("makbuz", receipt) ~15 dk sonra toplu sorgulanır.
 * `DeviceNotRegistered`: uygulama kaldırılmış / token geçersiz → cihazın token'ı boşaltılır.
 */

export const MOBILE_PUSH_PROVIDER = Symbol('MOBILE_PUSH_PROVIDER');

export interface MobilePushMessage {
  /** Expo push token (ExponentPushToken[...]) */
  to: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  /** Kişinin okunmamış zil bildirimi sayısı (uygulama simgesindeki rakam). */
  badge?: number;
  /** Android bildirim kanalı (kategoriyle birebir; bkz. packages/shared androidChannelFor). */
  channelId: string;
  priority: 'default' | 'high';
  /** iOS: active / time-sensitive / critical (critical yalnız Apple kritik uyarı izni varsa). */
  interruptionLevel?: 'active' | 'time-sensitive' | 'critical';
  /** Kritik uyarıda kritik ses; diğerlerinde varsayılan ses. */
  sound: 'default' | { critical: true; name: 'default'; volume: number };
  ttlSeconds: number;
}

export type MobilePushReceipt = { status: 'ok' } | { status: 'error'; error?: string; message?: string };

/** Kalıcı hata: cihaz kayıtlı değil (token boşaltılır). */
export const DEVICE_NOT_REGISTERED = 'DeviceNotRegistered';

export interface MobilePushProvider {
  readonly name: 'none' | 'fake' | 'expo';
  readonly configured: boolean;
  /** Bilet kimliği döner. Cihaz kayıtlı değilse ProviderError(code 'DeviceNotRegistered', kalıcı). */
  send(m: MobilePushMessage): Promise<{ ticketId: string }>;
  /** Teslim sonuçları (bilet kimliği → sonuç). Sonucu henüz hazır olmayan bilet yanıtta yer almaz. */
  getReceipts(ids: string[]): Promise<Record<string, MobilePushReceipt>>;
}

export class NoneMobilePushProvider implements MobilePushProvider {
  readonly name = 'none' as const;
  readonly configured = false;
  async send(): Promise<{ ticketId: string }> {
    throw new ProviderError('MOBILE_PUSH_PROVIDER_NOT_CONFIGURED', true, 'NOT_CONFIGURED');
  }
  async getReceipts() {
    return {};
  }
}

/** Test/geliştirme: göndermez, son mesajları tutar. `failNext` ile hata, `receiptErrors` ile makbuz hatası benzetilir. */
export class FakeMobilePushProvider implements MobilePushProvider {
  readonly name = 'fake' as const;
  configured = true;
  readonly outbox: (MobilePushMessage & { ticketId: string; at: Date })[] = [];
  readonly failNext: ('transient' | 'unregistered')[] = [];
  /** Bilet kimliği → makbuz hatası (ör. DeviceNotRegistered). Listede olmayan bilet "ok". */
  readonly receiptErrors = new Map<string, string>();
  private seq = 0;

  async send(m: MobilePushMessage) {
    const fail = this.failNext.shift();
    if (fail === 'unregistered')
      throw new ProviderError('fake DeviceNotRegistered', true, DEVICE_NOT_REGISTERED);
    if (fail) throw new ProviderError('fake transient', false, 'TIMEOUT');
    const ticketId = `fake-ticket-${++this.seq}`;
    this.outbox.push({ ...m, ticketId, at: new Date() });
    if (this.outbox.length > 200) this.outbox.shift();
    return { ticketId };
  }

  async getReceipts(ids: string[]) {
    const out: Record<string, MobilePushReceipt> = {};
    for (const id of ids) {
      const error = this.receiptErrors.get(id);
      out[id] = error ? { status: 'error', error, message: error } : { status: 'ok' };
    }
    return out;
  }
}

type ExpoTicket =
  { status: 'ok'; id: string } | { status: 'error'; message?: string; details?: { error?: string } };

/** Expo Push Service (https://docs.expo.dev/push-notifications/sending-notifications/). */
export class ExpoMobilePushProvider implements MobilePushProvider {
  readonly name = 'expo' as const;
  readonly configured = true;
  private readonly base = 'https://exp.host/--/api/v2/push';

  constructor(private readonly accessToken: string | undefined) {}

  private headers() {
    return {
      accept: 'application/json',
      'accept-encoding': 'gzip, deflate',
      'content-type': 'application/json',
      ...(this.accessToken ? { authorization: `Bearer ${this.accessToken}` } : {}),
    };
  }

  private async post(path: string, body: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(`${this.base}/${path}`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new ProviderError((e as Error).message.slice(0, 200), false, 'NETWORK');
    }
    const text = await res.text();
    if (!res.ok)
      throw new ProviderError(
        `Expo ${res.status}: ${text.slice(0, 200)}`,
        res.status !== 429 && res.status < 500,
        String(res.status),
      );
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ProviderError('Expo: geçersiz yanıt', false, 'BAD_RESPONSE');
    }
  }

  async send(m: MobilePushMessage) {
    const message = {
      to: m.to,
      title: m.title,
      body: m.body,
      data: m.data,
      ...(m.badge === undefined ? {} : { badge: m.badge }),
      channelId: m.channelId,
      priority: m.priority,
      ...(m.interruptionLevel ? { interruptionLevel: m.interruptionLevel } : {}),
      sound: m.sound,
      ttl: m.ttlSeconds,
    };
    const json = (await this.post('send', [message])) as {
      data?: ExpoTicket[] | ExpoTicket;
      errors?: { message?: string }[];
    };
    const ticket = Array.isArray(json.data) ? json.data[0] : json.data;
    if (!ticket)
      throw new ProviderError(
        `Expo: ${json.errors?.[0]?.message ?? 'bilet yok'}`.slice(0, 200),
        false,
        'BAD_RESPONSE',
      );
    if (ticket.status === 'ok') return { ticketId: ticket.id };
    const code = ticket.details?.error ?? 'REJECTED';
    // DeviceNotRegistered ve hatalı token kalıcıdır; MessageRateExceeded geçicidir.
    throw new ProviderError((ticket.message ?? code).slice(0, 200), code !== 'MessageRateExceeded', code);
  }

  async getReceipts(ids: string[]) {
    if (!ids.length) return {};
    const json = (await this.post('getReceipts', { ids })) as {
      data?: Record<string, { status: 'ok' | 'error'; message?: string; details?: { error?: string } }>;
    };
    const out: Record<string, MobilePushReceipt> = {};
    for (const [id, r] of Object.entries(json.data ?? {}))
      out[id] =
        r.status === 'ok'
          ? { status: 'ok' }
          : { status: 'error', error: r.details?.error, message: r.message };
    return out;
  }
}

export function createMobilePushProvider(env: Env): MobilePushProvider {
  if (env.MOBILE_PUSH_PROVIDER === 'fake') return new FakeMobilePushProvider();
  if (env.MOBILE_PUSH_PROVIDER === 'expo') {
    if (!env.EXPO_ACCESS_TOKEN)
      new Logger('Uygulama bildirimi').warn(
        'MOBILE_PUSH_PROVIDER=expo ama EXPO_ACCESS_TOKEN boş; Expo "push güvenliği" açıksa gönderim reddedilir',
      );
    return new ExpoMobilePushProvider(env.EXPO_ACCESS_TOKEN || undefined);
  }
  return new NoneMobilePushProvider();
}
