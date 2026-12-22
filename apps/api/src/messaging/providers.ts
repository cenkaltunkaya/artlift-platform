import { Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import * as webpush from 'web-push';
import { isAllowedPushEndpoint } from '@artlift/shared';
import type { Env } from '../config/env.js';

/**
 * Bildirim sağlayıcıları (Aşama 11). Hepsi arayüz arkasındadır; anahtarlar yalnızca ortam değişkeninde.
 * Anahtar yoksa "ayarlı değil" sağlayıcı döner: sistem çalışmaya devam eder, gönderim kaydında
 * "Atlandı: sağlayıcı ayarlı değil" görünür.
 */

/** Gönderim hatası. `permanent`: tekrar denenmez (numara/adres hatalı, abonelik geçersiz). */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean,
    readonly code = '',
  ) {
    super(message);
  }
}

type FailMode = 'transient' | 'permanent' | 'gone';

// ---------- E-posta ----------

export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');

export interface EmailMessage {
  from: { name: string; email: string };
  replyTo?: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments: { filename: string; content: Buffer; contentType: string }[];
  headers: Record<string, string>;
}

/** E-posta servisinden gelen olay (geri bildirim adresi). */
export interface EmailEvent {
  messageId?: string;
  email: string;
  type: 'DELIVERED' | 'BOUNCE' | 'COMPLAINT' | 'UNSUBSCRIBE' | 'DEFERRED';
  detail?: string;
}

export interface EmailProvider {
  readonly name: 'none' | 'fake' | 'smtp' | 'brevo';
  readonly configured: boolean;
  send(m: EmailMessage): Promise<{ id?: string }>;
  /** Servisin geri bildirim gövdesini ortak olaylara çevirir. */
  parseEvents(body: unknown): EmailEvent[];
}

export class NoneEmailProvider implements EmailProvider {
  readonly name = 'none' as const;
  readonly configured = false;
  async send(): Promise<{ id?: string }> {
    throw new ProviderError('EMAIL_PROVIDER_NOT_CONFIGURED', true, 'NOT_CONFIGURED');
  }
  parseEvents() {
    return [];
  }
}

/** Geliştirme/test: göndermez, son mesajları tutar. `failNext` ile hata benzetilir. */
export class FakeEmailProvider implements EmailProvider {
  readonly name = 'fake' as const;
  configured = true;
  readonly outbox: (EmailMessage & { id: string; at: Date })[] = [];
  readonly failNext: FailMode[] = [];
  private seq = 0;

  async send(m: EmailMessage) {
    const fail = this.failNext.shift();
    if (fail) throw new ProviderError(`fake ${fail}`, fail !== 'transient', fail === 'transient' ? 'TIMEOUT' : 'REJECTED');
    const id = `fake-email-${++this.seq}`;
    this.outbox.push({ ...m, id, at: new Date() });
    if (this.outbox.length > 200) this.outbox.shift();
    return { id };
  }

  /** Ortak biçim: { events: [{ messageId, email, type, detail }] } */
  parseEvents(body: unknown): EmailEvent[] {
    const events = (body as { events?: unknown })?.events;
    if (!Array.isArray(events)) return [];
    return events
      .filter((e): e is EmailEvent => !!e && typeof (e as EmailEvent).email === 'string' && typeof (e as EmailEvent).type === 'string')
      .map((e) => ({ messageId: e.messageId, email: e.email, type: e.type, detail: e.detail }));
  }
}

/** SMTP (nodemailer). Hatalı adres bildirimi SMTP'de geri bildirim adresiyle gelmez; yalnızca anında red kalıcı sayılır. */
export class SmtpEmailProvider implements EmailProvider {
  readonly name = 'smtp' as const;
  readonly configured = true;
  private readonly transport: Transporter;

  constructor(env: Env) {
    this.transport = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD ?? '' } : undefined,
      connectionTimeout: 15_000,
      socketTimeout: 30_000,
    });
  }

  async send(m: EmailMessage) {
    try {
      const info = await this.transport.sendMail({
        from: { name: m.from.name, address: m.from.email },
        replyTo: m.replyTo,
        to: m.to,
        subject: m.subject,
        text: m.text,
        html: m.html,
        attachments: m.attachments.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType })),
        headers: m.headers,
      });
      return { id: String(info.messageId ?? '').replace(/^<|>$/g, '') };
    } catch (e) {
      const code = (e as { responseCode?: number }).responseCode;
      throw new ProviderError((e as Error).message.slice(0, 200), typeof code === 'number' && code >= 500, code ? String(code) : 'NETWORK');
    }
  }

  parseEvents() {
    return [];
  }
}

/**
 * HTTP e-posta servisi uyarlayıcısı (Brevo işlem e-postası API'si; AB'de barındırılır). Servis seçimi kesinleşince
 * aynı arayüzle başka bir servis (Postmark, Amazon SES vb.) eklenebilir.
 */
export class BrevoEmailProvider implements EmailProvider {
  readonly name = 'brevo' as const;
  readonly configured = true;

  constructor(private readonly apiKey: string) {}

  async send(m: EmailMessage) {
    let res: Response;
    try {
      res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': this.apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { name: m.from.name, email: m.from.email },
          to: [{ email: m.to }],
          ...(m.replyTo ? { replyTo: { email: m.replyTo } } : {}),
          subject: m.subject,
          htmlContent: m.html,
          textContent: m.text,
          headers: m.headers,
          ...(m.attachments.length ? { attachment: m.attachments.map((a) => ({ name: a.filename, content: a.content.toString('base64') })) } : {}),
        }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new ProviderError((e as Error).message.slice(0, 200), false, 'NETWORK');
    }
    const text = (await res.text()).slice(0, 300);
    if (!res.ok) throw new ProviderError(`Brevo ${res.status}: ${text}`, res.status !== 429 && res.status < 500, String(res.status));
    try {
      return { id: String((JSON.parse(text) as { messageId?: string }).messageId ?? '').replace(/^<|>$/g, '') };
    } catch {
      return {};
    }
  }

  /** Brevo geri bildirimi: { event, email, 'message-id', reason } (tek nesne veya dizi). */
  parseEvents(body: unknown): EmailEvent[] {
    const list = Array.isArray(body) ? body : [body];
    const out: EmailEvent[] = [];
    for (const raw of list) {
      const e = raw as { event?: string; email?: string; 'message-id'?: string; reason?: string };
      if (!e?.email || !e.event) continue;
      const map: Record<string, EmailEvent['type']> = {
        delivered: 'DELIVERED',
        hard_bounce: 'BOUNCE',
        invalid_email: 'BOUNCE',
        blocked: 'BOUNCE',
        spam: 'COMPLAINT',
        complaint: 'COMPLAINT',
        unsubscribed: 'UNSUBSCRIBE',
        soft_bounce: 'DEFERRED',
        deferred: 'DEFERRED',
      };
      const type = map[e.event];
      if (type) out.push({ email: e.email, type, messageId: e['message-id']?.replace(/^<|>$/g, ''), detail: e.reason?.slice(0, 200) });
    }
    return out;
  }
}

export function createEmailProvider(env: Env): EmailProvider {
  const log = new Logger('E-posta');
  if (env.EMAIL_PROVIDER === 'fake') return new FakeEmailProvider();
  if (env.EMAIL_PROVIDER === 'smtp') {
    if (env.SMTP_HOST && env.EMAIL_FROM) return new SmtpEmailProvider(env);
    log.warn('EMAIL_PROVIDER=smtp ama SMTP_HOST/EMAIL_FROM eksik; e-postalar "sağlayıcı ayarlı değil" olarak atlanacak');
  }
  if (env.EMAIL_PROVIDER === 'brevo') {
    if (env.BREVO_API_KEY && env.EMAIL_FROM) return new BrevoEmailProvider(env.BREVO_API_KEY);
    log.warn('EMAIL_PROVIDER=brevo ama BREVO_API_KEY/EMAIL_FROM eksik; e-postalar "sağlayıcı ayarlı değil" olarak atlanacak');
  }
  return new NoneEmailProvider();
}

// ---------- Anlık bildirim (web push) ----------

export const PUSH_PROVIDER = Symbol('PUSH_PROVIDER');

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushProvider {
  readonly name: 'none' | 'fake' | 'webpush';
  readonly configured: boolean;
  /** Tarayıcının abone olurken kullanacağı VAPID açık anahtarı. */
  readonly publicKey: string | null;
  /** Abonelik geçersizse ProviderError(code 'GONE'). */
  send(target: PushTarget, payload: string, opts: { urgent: boolean; ttlSeconds: number }): Promise<void>;
}

export class NonePushProvider implements PushProvider {
  readonly name = 'none' as const;
  readonly configured = false;
  readonly publicKey = null;
  async send(): Promise<void> {
    throw new ProviderError('PUSH_PROVIDER_NOT_CONFIGURED', true, 'NOT_CONFIGURED');
  }
}

export class FakePushProvider implements PushProvider {
  readonly name = 'fake' as const;
  configured = true;
  readonly publicKey = 'BFakeVapidPublicKeyForTestsOnly0000000000000000000000000000000000000000000000000000000';
  readonly outbox: { endpoint: string; payload: Record<string, unknown>; urgent: boolean; at: Date }[] = [];
  readonly failNext: FailMode[] = [];

  async send(target: PushTarget, payload: string, opts: { urgent: boolean }) {
    const fail = this.failNext.shift();
    if (fail === 'gone') throw new ProviderError('fake gone', true, 'GONE');
    if (fail) throw new ProviderError(`fake ${fail}`, fail === 'permanent', 'REJECTED');
    this.outbox.push({ endpoint: target.endpoint, payload: JSON.parse(payload) as Record<string, unknown>, urgent: opts.urgent, at: new Date() });
    if (this.outbox.length > 200) this.outbox.shift();
  }
}

export class WebPushProvider implements PushProvider {
  readonly name = 'webpush' as const;
  readonly configured = true;

  constructor(
    readonly publicKey: string,
    private readonly privateKey: string,
    private readonly subject: string,
  ) {}

  async send(target: PushTarget, payload: string, opts: { urgent: boolean; ttlSeconds: number }) {
    // Eski (izin listesinden önce kaydedilmiş) abonelik de iç ağa istek attıramasın: kalıcı hata, abonelik silinir.
    if (!isAllowedPushEndpoint(target.endpoint)) throw new ProviderError('SUBSCRIPTION_GONE', true, 'GONE');
    try {
      await webpush.sendNotification({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }, payload, {
        vapidDetails: { subject: this.subject, publicKey: this.publicKey, privateKey: this.privateKey },
        TTL: opts.ttlSeconds,
        urgency: opts.urgent ? 'high' : 'normal',
        timeout: 15_000,
      });
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) throw new ProviderError('SUBSCRIPTION_GONE', true, 'GONE');
      throw new ProviderError((e as Error).message.slice(0, 200), typeof status === 'number' && status >= 400 && status < 500 && status !== 429, status ? String(status) : 'NETWORK');
    }
  }
}

export function createPushProvider(env: Env): PushProvider {
  if (env.PUSH_PROVIDER === 'fake') return new FakePushProvider();
  if (env.PUSH_PROVIDER === 'none') return new NonePushProvider();
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) return new WebPushProvider(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT);
  return new NonePushProvider();
}

// ---------- WhatsApp (yer tutucu) ----------

export const WHATSAPP_PROVIDER = Symbol('WHATSAPP_PROVIDER');

/**
 * WhatsApp Business (Meta) — altyapıda yeri ayrıldı; gerçek gönderim Meta doğrulaması ve şablon onaylarından
 * sonra ayrı iş olarak yazılacak. Şimdilik her zaman "ayarlı değil".
 */
export interface WhatsAppProvider {
  readonly name: 'none';
  readonly configured: boolean;
  send(phone: string, template: string, params: string[]): Promise<{ id?: string }>;
}

export class DisabledWhatsAppProvider implements WhatsAppProvider {
  readonly name = 'none' as const;
  readonly configured = false;
  async send(): Promise<{ id?: string }> {
    throw new ProviderError('WHATSAPP_NOT_CONFIGURED', true, 'NOT_CONFIGURED');
  }
}
