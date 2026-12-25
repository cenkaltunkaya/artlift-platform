import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DESIGN_TOKENS, MESSAGE_MAX_ATTEMPTS, MESSAGE_RETRY_MINUTES, type MessageSkipReason } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { ENV, type Env } from '../config/env.js';
import { SMS_PROVIDER, SmsSendError, type SmsProvider } from '../auth/sms/sms.provider.js';
import { usersWithPermission } from '../contracts/common.js';
import { MaintenancePdfService } from '../maintenance/maintenance-pdf.service.js';
import { FaultPdfService } from '../faults/fault-pdf.service.js';
import { QuotePdfService } from '../quotes/quote-pdf.service.js';
import { WorkOrderPdfService } from '../work-orders/work-order-pdf.service.js';
import { AccountPdfService } from '../account/account-pdf.service.js';
import type { Message } from '../generated/prisma/client.js';
import { EMAIL_PROVIDER, PUSH_PROVIDER, ProviderError, WHATSAPP_PROVIDER, type EmailProvider, type PushProvider, type WhatsAppProvider } from './providers.js';
import { isSuppressed, notifyUsers, outboxSignal, smsUsedThisMonth, suppress, tenantInfo, type Attachment, type TenantInfo } from './outbox.js';
import { emailHtml, emailText, unsubscribeToken } from './email-html.js';
import { formatIcu, tr } from './texts.js';
import { DEVICE_NOT_REGISTERED, MOBILE_PUSH_PROVIDER, type MobilePushProvider } from './mobile-push.js';
import { registerJob, trackJob } from '../common/job-heartbeat.js';
import { isScrubbedKind, maskSecrets } from './secret-mask.js';

/** Expo makbuzu (teslim sonucu) bu kadar sonra sorulur; 24 saatten eski bilet sorulmaz. */
const RECEIPT_DELAY_MS = 15 * 60_000;
const RECEIPT_MAX_AGE_MS = 24 * 3_600_000;

/** E-posta eki en fazla ~5 MB; büyükse yalnızca bağlantı gider (metinde zaten var). */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
/** "Gönderiliyor"da takılı kalan (süreç çöktü) mesaj bu süreden sonra yeniden sıraya alınır. */
const STALE_SENDING_MS = 10 * 60_000;
const BATCH = 25;

export interface WorkerResult {
  sent: number;
  retried: number;
  failed: number;
  skipped: number;
}

type Outcome =
  | { status: 'SENT'; provider: string; providerMessageId?: string | null }
  | { status: 'SKIPPED' | 'CANCELLED'; reason: MessageSkipReason }
  | { status: 'ERROR'; permanent: boolean; error: string; code?: string };

/**
 * Giden kutusu işçisi (veritabanı tabanlı; Redis yok). Birkaç saniyede bir sıradaki mesajları alır
 * (`FOR UPDATE SKIP LOCKED`, firma bağlamında — RLS), sağlayıcıya gönderir, sonucu yazar. Geçici hatada
 * üstel bekleme ile en fazla 4 deneme; kalıcı hatada hemen "Hata". Acil mesaj gidemezse yetkiliye zil + push.
 * Testte zamanlayıcı kapalıdır; testler `run()` çağırır.
 */
@Injectable()
export class MessageWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Giden kutusu');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<WorkerResult> | null = null;
  private readonly kick = () => void this.runSafe();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
    @Inject(PUSH_PROVIDER) private readonly push: PushProvider,
    @Inject(WHATSAPP_PROVIDER) private readonly whatsapp: WhatsAppProvider,
    @Inject(MOBILE_PUSH_PROVIDER) private readonly mobilePush: MobilePushProvider,
    private readonly maintenancePdf: MaintenancePdfService,
    private readonly faultPdf: FaultPdfService,
    private readonly quotePdf: QuotePdfService,
    private readonly workOrderPdf: WorkOrderPdfService,
    private readonly accountPdf: AccountPdfService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    registerJob('messages', this.env.MESSAGE_WORKER_INTERVAL_SECONDS * 1000);
    this.timer = setInterval(this.kick, this.env.MESSAGE_WORKER_INTERVAL_SECONDS * 1000);
    outboxSignal.on('kick', this.kick);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    outboxSignal.off('kick', this.kick);
  }

  private async runSafe() {
    if (this.running) return;
    try {
      await trackJob('messages', () => this.run());
    } catch (e) {
      this.logger.error((e as Error).message);
    }
  }

  /** Sırası gelmiş tüm mesajları gönderir (tüm firmalar). `now`: testte zamanı ileri almak için. */
  run(now = new Date()): Promise<WorkerResult> {
    if (this.running) return this.running.then(() => this.run(now));
    this.running = this.runOnce(now).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async runOnce(now: Date): Promise<WorkerResult> {
    const result: WorkerResult = { sent: 0, retried: 0, failed: 0, skipped: 0 };
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const t of tenants) {
      for (let round = 0; round < 40; round++) {
        const batch = await this.claim(t.id, now);
        if (!batch.length) break;
        for (const m of batch) await this.process(t.id, m, now, result);
      }
      await this.checkReceipts(t.id, now).catch((e) => this.logger.error(`Uygulama bildirimi makbuzları: ${(e as Error).message}`));
    }
    return result;
  }

  /**
   * Aşama 14: Expo makbuzları (teslim sonucu) gönderimden 15 dk sonra toplu sorulur (mesaj işçisiyle aynı zamanlayıcı).
   * Ulaştı → DELIVERED; hata → UNDELIVERED. DeviceNotRegistered: cihazın token'ı boşaltılır, bildirim durumu
   * NOT_ASKED olur (telefon açılınca yeniden kaydolur).
   */
  private async checkReceipts(tenantId: string, now: Date) {
    if (!this.mobilePush.configured) return;
    const pending = await this.prisma.tx(tenantId, (tx) =>
      tx.message.findMany({
        where: { channel: 'APP', status: 'SENT', providerMessageId: { not: null }, sentAt: { lte: new Date(now.getTime() - RECEIPT_DELAY_MS), gte: new Date(now.getTime() - RECEIPT_MAX_AGE_MS) } },
        select: { id: true, to: true, providerMessageId: true },
        orderBy: { sentAt: 'asc' },
        take: 300,
      }),
    );
    if (!pending.length) return;
    const receipts = await this.mobilePush.getReceipts(pending.map((p) => p.providerMessageId!));
    await this.prisma.tx(tenantId, async (tx) => {
      for (const p of pending) {
        const r = receipts[p.providerMessageId!];
        if (!r) continue;
        if (r.status === 'ok') {
          await tx.message.update({ where: { id: p.id }, data: { status: 'DELIVERED', deliveredAt: now } });
          continue;
        }
        await tx.message.update({ where: { id: p.id }, data: { status: 'UNDELIVERED', error: (r.error ?? r.message ?? 'ERROR').slice(0, 300) } });
        if (r.error === DEVICE_NOT_REGISTERED) await tx.mobileDevice.updateMany({ where: { id: p.to }, data: { pushToken: null, pushStatus: 'NOT_ASKED' } });
      }
    });
  }

  private claim(tenantId: string, now: Date): Promise<Message[]> {
    return this.prisma.tx(tenantId, async (tx) => {
      await tx.message.updateMany({ where: { status: 'SENDING', updatedAt: { lt: new Date(now.getTime() - STALE_SENDING_MS) } }, data: { status: 'QUEUED', nextAttemptAt: now } });
      const rows = await tx.$queryRaw<{ id: string }[]>`
        UPDATE message SET status = 'SENDING', attempts = attempts + 1, updated_at = ${now}
        WHERE id IN (
          SELECT id FROM message WHERE status = 'QUEUED' AND next_attempt_at <= ${now}
          ORDER BY urgent DESC, next_attempt_at, id LIMIT ${BATCH} FOR UPDATE SKIP LOCKED
        ) RETURNING id`;
      if (!rows.length) return [];
      return tx.message.findMany({ where: { id: { in: rows.map((r) => r.id) } }, orderBy: [{ urgent: 'desc' }, { id: 'asc' }] });
    });
  }

  private async process(tenantId: string, m: Message, now: Date, result: WorkerResult) {
    let outcome: Outcome;
    try {
      outcome = await this.deliver(tenantId, m, now);
    } catch (e) {
      outcome = this.classify(e);
    }
    const data = (m.data ?? {}) as Record<string, unknown>;
    // guvenlik-01: şifre kodu / sıfırlama bağlantısı gönderim bitince (gitti, süresi doldu, kalıcı hata) kayıttan da silinir.
    const scrub = isScrubbedKind(m.kind) ? { body: maskSecrets(m.body) } : {};
    if (outcome.status === 'SENT') {
      result.sent++;
      await this.prisma.tx(tenantId, (tx) =>
        tx.message.update({ where: { id: m.id }, data: { status: 'SENT', sentAt: now, provider: outcome.provider, providerMessageId: outcome.providerMessageId || null, error: null, ...scrub } }),
      );
      if (m.channel === 'SMS') await this.checkSmsLimit(tenantId, now).catch((e) => this.logger.error(`SMS sınırı denetimi: ${(e as Error).message}`));
      return;
    }
    if (outcome.status === 'SKIPPED' || outcome.status === 'CANCELLED') {
      result.skipped++;
      await this.prisma.tx(tenantId, (tx) => tx.message.update({ where: { id: m.id }, data: { status: outcome.status as 'SKIPPED', skipReason: outcome.reason, ...scrub } }));
      return;
    }
    const err = outcome as Extract<Outcome, { status: 'ERROR' }>;
    const final = err.permanent || m.attempts >= MESSAGE_MAX_ATTEMPTS;
    const wait = MESSAGE_RETRY_MINUTES[Math.min(m.attempts - 1, MESSAGE_RETRY_MINUTES.length - 1)]!;
    const alert = m.urgent && m.channel !== 'PUSH' && m.channel !== 'APP' && !data.alerted;
    if (final) result.failed++;
    else result.retried++;
    this.logger.warn(`${m.kind} ${m.channel} gönderilemedi (deneme ${m.attempts}${final ? ', son' : ''}): ${err.error}`);
    await this.prisma.tx(tenantId, async (tx) => {
      await tx.message.update({
        where: { id: m.id },
        data: {
          status: final ? 'FAILED' : 'QUEUED',
          nextAttemptAt: final ? m.nextAttemptAt : new Date(now.getTime() + wait * 60_000),
          error: err.error.slice(0, 300),
          ...(final ? scrub : {}),
          ...(alert ? { data: { ...data, alerted: true } } : {}),
        },
      });
      // E-posta anında kalıcı reddedildiyse (adres yok) o adrese yeni otomatik e-posta denenmez.
      if (final && err.permanent && m.channel === 'EMAIL' && err.code !== 'NOT_CONFIGURED' && m.to) await suppress(tx, tenantId, m.to, 'BOUNCE', err.error);
      if (alert) await this.alertUrgentFailure(tx, tenantId, m);
    });
  }

  private classify(e: unknown): Outcome {
    if (e instanceof ProviderError) return { status: 'ERROR', permanent: e.permanent, error: e.message, code: e.code };
    if (e instanceof SmsSendError) return { status: 'ERROR', permanent: e.status !== 429 && e.status < 500, error: `${e.status} ${e.detail}`.trim() };
    return { status: 'ERROR', permanent: false, error: (e as Error)?.message ?? 'ERROR' };
  }

  private async deliver(tenantId: string, m: Message, now: Date): Promise<Outcome> {
    if (m.expiresAt && m.expiresAt < now) return { status: 'CANCELLED', reason: 'EXPIRED' };
    switch (m.channel) {
      case 'SMS': {
        const r = await this.sms.send(m.to, m.body);
        return { status: 'SENT', provider: this.sms.name, providerMessageId: r?.id ?? null };
      }
      case 'EMAIL':
        return this.deliverEmail(tenantId, m);
      case 'PUSH':
        return this.deliverPush(tenantId, m);
      case 'APP':
        return this.deliverApp(tenantId, m, now);
      case 'WHATSAPP':
        if (!this.whatsapp.configured) return { status: 'SKIPPED', reason: 'WHATSAPP_DISABLED' };
        return { status: 'SKIPPED', reason: 'WHATSAPP_DISABLED' };
    }
  }

  private origin(t: TenantInfo) {
    return t.domains[0] ? `https://${t.domains[0]}` : this.env.WEB_ORIGINS.split(',')[0]!.trim();
  }

  private async deliverEmail(tenantId: string, m: Message): Promise<Outcome> {
    if (!this.email.configured) return { status: 'SKIPPED', reason: 'PROVIDER_NOT_CONFIGURED' };
    const { t, suppressed } = await this.prisma.tx(tenantId, async (tx) => ({ t: await tenantInfo(tx, tenantId), suppressed: await isSuppressed(tx, m.to) }));
    if (suppressed) return { status: 'SKIPPED', reason: 'EMAIL_SUPPRESSED' };
    const attachments: { filename: string; content: Buffer; contentType: string }[] = [];
    let note: string | null = null;
    for (const a of (m.attachments ?? []) as Attachment[]) {
      const pdf = await this.render(tenantId, a);
      if (attachments.reduce((n, x) => n + x.content.length, 0) + pdf.buffer.length > MAX_ATTACHMENT_BYTES) {
        note = tr(m.locale, 'messageTemplates.parts.attachmentTooLarge') ?? null;
        continue;
      }
      attachments.push({ filename: pdf.filename, content: pdf.buffer, contentType: 'application/pdf' });
    }
    const origin = this.origin(t);
    const customerFacing = m.audience === 'CUSTOMER';
    const token = customerFacing ? unsubscribeToken(this.env.ENCRYPTION_KEY, tenantId, m.to) : null;
    const unsubscribe = token ? { text: tr(m.locale, 'messageTemplates.parts.unsubscribe') ?? '', url: `${origin}/unsubscribe/${token}` } : null;
    const footer = formatIcu(tr(m.locale, 'messageTemplates.parts.emailFooter') ?? '', { company: t.companyName });
    const senderName = t.messaging.senderName || t.companyName;
    const replyTo = t.messaging.replyToEmail || t.email || undefined;
    const headers: Record<string, string> = { 'X-Artlift-Message': m.id };
    if (token) {
      headers['List-Unsubscribe'] = `<${(this.env.PUBLIC_API_ORIGIN || origin).replace(/\/$/, '')}/api/v1/public/email/unsubscribe/${token}>`;
      headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    }
    const r = await this.email.send({
      from: { name: senderName, email: this.env.EMAIL_FROM || 'bildirim@artlift.com.tr' },
      replyTo,
      to: m.to,
      subject: m.subject ?? t.companyName,
      text: emailText({ body: m.body, footer, unsubscribe, note }),
      html: emailHtml({ body: m.body, company: t.companyName, color: DESIGN_TOKENS.light.brand, footer, unsubscribe, note }),
      attachments,
      headers,
    });
    return { status: 'SENT', provider: this.email.name, providerMessageId: r.id ?? null };
  }

  /** E-posta eki: müşteriye giden PDF'ler (fiyat/maliyet/iç not içermeyen müşteri belgeleri). */
  private render(tenantId: string, a: Attachment): Promise<{ buffer: Buffer; filename: string }> {
    switch (a.type) {
      case 'MAINTENANCE':
        return this.maintenancePdf.renderInternal(tenantId, a.id);
      case 'FAULT':
        return this.faultPdf.renderInternal(tenantId, a.id);
      case 'QUOTE':
        return this.quotePdf.render(tenantId, a.id);
      case 'WORK_ORDER':
        return this.workOrderPdf.renderInternal(tenantId, a.id);
      case 'RECEIPT':
        return this.accountPdf.receipt(tenantId, { id: a.id });
      case 'STATEMENT':
        return this.accountPdf.statement(tenantId, a.id, a.from, a.to);
    }
  }

  private async deliverPush(tenantId: string, m: Message): Promise<Outcome> {
    if (!this.push.configured) return { status: 'SKIPPED', reason: 'PROVIDER_NOT_CONFIGURED' };
    const sub = await this.prisma.tx(tenantId, (tx) => tx.pushSubscription.findUnique({ where: { id: m.to } }));
    if (!sub || sub.revokedAt) return { status: 'SKIPPED', reason: 'SUBSCRIPTION_REVOKED' };
    const payload = ((m.data ?? {}) as { payload?: unknown }).payload ?? { title: m.subject, body: m.body };
    try {
      await this.push.send({ endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth }, JSON.stringify(payload), { urgent: m.urgent, ttlSeconds: m.urgent ? 3600 : 86_400 });
    } catch (e) {
      if (e instanceof ProviderError && e.code === 'GONE') {
        // Süresi dolmuş/iptal edilmiş abonelik temizlenir (silinmez, iptal edilir).
        await this.prisma.tx(tenantId, (tx) => tx.pushSubscription.update({ where: { id: sub.id }, data: { revokedAt: new Date(), revokeReason: 'GONE' } }));
      }
      throw e;
    }
    return { status: 'SENT', provider: this.push.name };
  }

  /**
   * Aşama 14: uygulama bildirimi (Expo). Yalnız oturumu açık, izinli ve token'ı olan cihaza. Rozet: kişinin gönderim
   * anındaki okunmamış zil sayısı. Android kanalı kategoriden; acilde yüksek öncelik; iOS'ta "zamana duyarlı", cihazda
   * kritik uyarı izni varsa mahsur kalmada kritik uyarı + kritik ses.
   */
  private async deliverApp(tenantId: string, m: Message, now: Date): Promise<Outcome> {
    if (!this.mobilePush.configured) return { status: 'SKIPPED', reason: 'PROVIDER_NOT_CONFIGURED' };
    const ctx = await this.prisma.tx(tenantId, async (tx) => {
      const d = await tx.mobileDevice.findUnique({ where: { id: m.to } });
      if (!d || d.revokedAt || !d.pushToken || d.pushStatus !== 'GRANTED' || !d.sessionId || d.userId !== m.recipientUserId) return null;
      const s = await tx.session.findUnique({ where: { id: d.sessionId }, select: { revokedAt: true, expiresAt: true, userId: true } });
      if (!s || s.revokedAt || s.expiresAt < now || s.userId !== d.userId) return null;
      const badge = await tx.notification.count({ where: { userId: d.userId, readAt: null } });
      return { device: d, badge };
    });
    if (!ctx) return { status: 'SKIPPED', reason: 'SUBSCRIPTION_REVOKED' };
    const payload = (((m.data ?? {}) as { payload?: Record<string, unknown> }).payload ?? {}) as Record<string, unknown>;
    const type = String(payload.type ?? '');
    const critical = type === 'fault.trapped' && ctx.device.platform === 'IOS' && ctx.device.criticalAlerts;
    try {
      const r = await this.mobilePush.send({
        to: ctx.device.pushToken!,
        title: String(payload.title ?? m.subject ?? ''),
        body: m.body,
        data: { url: payload.url ?? '/', notificationId: payload.notificationId ?? null, type },
        badge: ctx.badge,
        channelId: String(payload.channelId ?? 'office_alerts'),
        priority: m.urgent ? 'high' : 'default',
        interruptionLevel: critical ? 'critical' : m.urgent ? 'time-sensitive' : 'active',
        sound: critical ? { critical: true, name: 'default', volume: 1 } : 'default',
        ttlSeconds: m.urgent ? 3600 : 86_400,
      });
      return { status: 'SENT', provider: this.mobilePush.name, providerMessageId: r.ticketId };
    } catch (e) {
      if (e instanceof ProviderError && e.code === DEVICE_NOT_REGISTERED) {
        await this.prisma.tx(tenantId, (tx) => tx.mobileDevice.update({ where: { id: ctx.device.id }, data: { pushToken: null, pushStatus: 'NOT_ASKED' } }));
      }
      throw e;
    }
  }

  /** Acil mesaj (mahsur kalma, nöbet, şifre kodu, ekip yolda) gidemedi: yetkililere zil + push. */
  private async alertUrgentFailure(tx: Tx, tenantId: string, m: Message) {
    const t = await tenantInfo(tx, tenantId);
    const recipients = (await usersWithPermission(tx, 'message.settings')).filter((id) => id !== m.recipientUserId || m.channel !== 'PUSH');
    const what = tr(t.defaultLocale, `messages.kind.${m.kind}`) ?? m.kind;
    const masked = m.to.length > 4 ? `***${m.to.slice(-4)}` : m.to;
    await notifyUsers(tx, tenantId, recipients, 'message.urgent_failed', { messageId: m.id, kind: m.kind, what, channel: m.channel, to: masked, refType: m.refType, refId: m.refId });
  }

  /** Aylık SMS sınırı: %80 ve %100'de yetkiliye bir kez uyarı (sınır "uyarı" ise gönderim sürer). */
  private async checkSmsLimit(tenantId: string, now: Date) {
    await this.prisma.tx(tenantId, async (tx) => {
      const t = await tenantInfo(tx, tenantId);
      const limit = t.messaging.smsMonthlyLimit;
      if (!limit) return;
      const used = await smsUsedThisMonth(tx, now);
      const percent = Math.floor((used.segments * 100) / limit);
      const reached = [80, 100].filter((p) => percent >= p);
      if (!reached.length) return;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms_limit:${tenantId}`}))`;
      for (const p of reached) {
        const key = `${used.month}:${p}`;
        const exists = await tx.notification.count({ where: { type: 'message.sms_limit', data: { path: ['key'], equals: key } } });
        if (exists) continue;
        const recipients = await usersWithPermission(tx, 'message.settings');
        await notifyUsers(tx, tenantId, recipients, 'message.sms_limit', { key, percent: p, used: used.segments, limit, month: used.month });
      }
    });
  }
}

