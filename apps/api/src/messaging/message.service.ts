import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { z } from 'zod';
import {
  EDITABLE_MESSAGE_KINDS,
  isOptionalKind,
  kindDef,
  LOCALES,
  localParts,
  maskPhone,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORY_KEYS,
  smsLength,
  fillTemplate,
  TEMPLATE_SAMPLE,
  validateTemplate,
  type MessageKind,
  type MessageListQuery,
  type MessagingSettings,
  type NotificationCategory,
  messagingSettingsSchema,
  pushSubscriptionSchema,
  updatePreferencesSchema,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { ENV, type Env } from '../config/env.js';
import { AppError, Errors } from '../common/errors.js';
import type { AuthContext, TenantContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SMS_PROVIDER, type SmsProvider } from '../auth/sms/sms.provider.js';
import type { Prisma } from '../generated/prisma/client.js';
import { EMAIL_PROVIDER, PUSH_PROVIDER, type EmailProvider, type PushProvider } from './providers.js';
import { enqueue, suppress, tenantInfo, type EnqueueInput } from './outbox.js';
import { verifyUnsubscribeToken } from './email-html.js';
import { activeDevices, canReceiveApp, formFactorOf } from './app-push.js';
import { defaultTemplate } from './texts.js';
import { isSecretKind, visibleBody } from './secret-mask.js';

const { company: _company, ...sampleWithoutCompany } = TEMPLATE_SAMPLE;

/** Aynı mesajın elle yeniden gönderiminde "az önce gönderildi" uyarısı süresi. */
const RESEND_GUARD_MS = 10 * 60_000;

const maskTo = (channel: string, to: string) => (channel === 'SMS' || channel === 'WHATSAPP' ? (to.startsWith('+') ? maskPhone(to) : to) : to);

type MessageRow = Prisma.MessageGetPayload<object>;

/** Mesaj geçmişi satırı (ofis ekranı). Gövde yalnızca ayrıntıda döner. */
function listView(m: MessageRow, customers: Map<string, string>) {
  return {
    id: m.id,
    createdAt: m.createdAt,
    channel: m.channel,
    kind: m.kind,
    urgent: m.urgent,
    audience: m.audience,
    to: m.channel === 'PUSH' ? '' : m.to,
    recipientUserId: m.recipientUserId,
    customer: m.customerId ? { id: m.customerId, name: customers.get(m.customerId) ?? '' } : null,
    buildingId: m.buildingId,
    ref: m.refType && m.refId ? { type: m.refType, id: m.refId } : null,
    status: m.status,
    skipReason: m.skipReason,
    holdReason: m.status === 'QUEUED' ? m.holdReason : null,
    notBefore: m.notBefore,
    attempts: m.attempts,
    nextAttemptAt: m.status === 'QUEUED' ? m.nextAttemptAt : null,
    sentAt: m.sentAt,
    deliveredAt: m.deliveredAt,
    error: m.error,
    segments: m.segments,
    resendOfId: m.resendOfId,
  };
}

/**
 * Mesaj geçmişi, yeniden gönderme, SMS kullanımı, firma mesaj ayarları ve metinleri, kişisel tercihler,
 * anlık bildirim abonelikleri, e-posta abonelikten çıkış ve servis geri bildirimleri (Aşama 11).
 */
@Injectable()
export class MessageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
    @Inject(PUSH_PROVIDER) private readonly push: PushProvider,
  ) {}

  enqueue(tx: Tx, tenantId: string, input: EnqueueInput) {
    return enqueue(tx, tenantId, input);
  }

  // ---------- Mesaj geçmişi ----------

  list(auth: AuthContext, q: MessageListQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.MessageWhereInput = {};
      if (q.channel) where.channel = q.channel;
      if (q.status) where.status = q.status;
      if (q.kind) where.kind = q.kind;
      if (q.customerId) where.customerId = q.customerId;
      if (q.refType) where.refType = q.refType;
      if (q.refId) where.refId = q.refId;
      if (q.recipient) where.to = { contains: q.recipient.replace(/\s+/g, ''), mode: 'insensitive' };
      if (q.from || q.to)
        where.createdAt = {
          ...(q.from ? { gte: new Date(`${q.from}T00:00:00+03:00`) } : {}),
          ...(q.to ? { lt: new Date(new Date(`${q.to}T00:00:00+03:00`).getTime() + 86_400_000) } : {}),
        };
      if (q.cursor) where.id = { lt: q.cursor };
      const rows = await tx.message.findMany({ where, orderBy: { id: 'desc' }, take: q.limit + 1 });
      const page = rows.slice(0, q.limit);
      const customerIds = [...new Set(page.map((r) => r.customerId).filter((x): x is string => !!x))];
      const customers = new Map((await tx.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
      return { items: page.map((m) => listView(m, customers)), nextCursor: rows.length > q.limit ? page.at(-1)!.id : null };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const m = await tx.message.findUnique({ where: { id } });
      if (!m) throw Errors.notFound();
      const customers = new Map(m.customerId ? [[m.customerId, (await tx.customer.findUnique({ where: { id: m.customerId }, select: { name: true } }))?.name ?? '']] : []);
      return { ...listView(m, customers), subject: m.subject, body: visibleBody(m.kind, m.body), locale: m.locale, provider: m.provider, attachments: m.attachments, resendable: !m.expiresAt && !isSecretKind(m.kind) };
    });
  }

  /**
   * Elle yeniden gönderme (ulaşmayan veya hatalı mesaj): yeni bir mesaj satırı yazılır. Aynı alıcıya aynı tür mesaj
   * son 10 dakikada gönderildiyse onay (`confirm`) istenir. Süreli mesajlar (şifre kodu) yeniden gönderilmez.
   */
  async resend(auth: AuthContext, id: string, confirm: boolean, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const m = await tx.message.findUnique({ where: { id } });
      if (!m) throw Errors.notFound();
      // guvenlik-01: kod / şifre bağlantısı taşıyan mesaj panelden yeniden gönderilemez (kişi kendisi yeniden ister).
      if (!['FAILED', 'UNDELIVERED'].includes(m.status) || m.expiresAt || m.channel === 'PUSH' || !m.to || isSecretKind(m.kind)) throw Errors.conflict('MESSAGE_NOT_RESENDABLE');
      if (!confirm) {
        const recent = await tx.message.findFirst({
          where: { channel: m.channel, to: m.to, kind: m.kind, refId: m.refId, status: { in: ['QUEUED', 'SENDING', 'SENT', 'DELIVERED'] }, createdAt: { gte: new Date(Date.now() - RESEND_GUARD_MS) } },
          select: { id: true, createdAt: true },
        });
        if (recent) throw new AppError(HttpStatus.CONFLICT, 'MESSAGE_RECENTLY_SENT', { meta: { messageId: recent.id, at: recent.createdAt } });
      }
      const created = await tx.message.create({
        data: {
          tenantId: auth.tenantId,
          channel: m.channel,
          kind: m.kind,
          urgent: m.urgent,
          audience: m.audience,
          recipientUserId: m.recipientUserId,
          customerId: m.customerId,
          buildingId: m.buildingId,
          to: m.to,
          locale: m.locale,
          subject: m.subject,
          body: m.body,
          data: m.data as Prisma.InputJsonValue,
          attachments: m.attachments as Prisma.InputJsonValue,
          refType: m.refType,
          refId: m.refId,
          segments: m.segments,
          resendOfId: m.id,
          createdById: auth.userId,
        },
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'message.resend', entityType: 'message', entityId: created.id, before: { messageId: m.id, status: m.status }, after: { channel: m.channel, kind: m.kind, to: maskTo(m.channel, m.to) }, ip });
      return { id: created.id, status: created.status };
    });
  }

  /** Bu ayın (veya verilen ayın) SMS sayısı, olay türüne göre dağılım, sınır ve sağlayıcı bakiyesi. */
  /** Denetim 24.12.2026 (urun-10): kanalların kurulu olup olmadığı (yalnız evet/hayır). */
  channelStatus() {
    return { email: { configured: this.email.configured } };
  }

  async usage(auth: AuthContext, month?: string) {
    const now = new Date();
    const m = month ?? localParts(now).date.slice(0, 7);
    const start = new Date(`${m}-01T00:00:00+03:00`);
    const [y, mo] = m.split('-').map(Number) as [number, number];
    const end = new Date(`${mo === 12 ? y + 1 : y}-${String(mo === 12 ? 1 : mo + 1).padStart(2, '0')}-01T00:00:00+03:00`);
    const r = await this.prisma.tx(auth.tenantId, async (tx) => {
      const t = await tenantInfo(tx, auth.tenantId);
      const rows = await tx.message.groupBy({
        by: ['kind'],
        where: { channel: 'SMS', status: { in: ['SENT', 'DELIVERED', 'UNDELIVERED'] }, sentAt: { gte: start, lt: end } },
        _count: { _all: true },
        _sum: { segments: true },
      });
      const emails = await tx.message.count({ where: { channel: 'EMAIL', status: { in: ['SENT', 'DELIVERED'] }, sentAt: { gte: start, lt: end } } });
      return { t, rows, emails };
    });
    const segments = r.rows.reduce((n, x) => n + (x._sum.segments ?? 0), 0);
    const limit = r.t.messaging.smsMonthlyLimit;
    const balance = this.sms.balance ? await this.sms.balance().catch(() => null) : null;
    return {
      month: m,
      sms: {
        messages: r.rows.reduce((n, x) => n + x._count._all, 0),
        segments,
        limit,
        limitAction: r.t.messaging.smsLimitAction,
        percent: limit ? Math.floor((segments * 100) / limit) : null,
        byKind: r.rows.map((x) => ({ kind: x.kind, messages: x._count._all, segments: x._sum.segments ?? 0 })).sort((a, b) => b.segments - a.segments),
        provider: this.sms.name,
        balance,
      },
      email: { sent: r.emails, provider: this.email.name, configured: this.email.configured },
      push: { provider: this.push.name, configured: this.push.configured },
    };
  }

  // ---------- Firma mesaj ayarları ----------

  async settings(tenantId: string): Promise<MessagingSettings> {
    return this.prisma.tx(tenantId, async (tx) => (await tenantInfo(tx, tenantId)).messaging);
  }

  async updateSettings(auth: AuthContext, input: z.output<typeof messagingSettingsSchema>, ip: string) {
    const before = await this.settings(auth.tenantId);
    await this.prisma.client.$executeRaw`
      UPDATE tenant SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{messaging}', ${JSON.stringify(input)}::jsonb, true), updated_at = now()
      WHERE id = ${auth.tenantId}::uuid`;
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'settings.messaging', entityType: 'tenant', entityId: auth.tenantId, before, after: input, ip }),
    );
    return this.settings(auth.tenantId);
  }

  // ---------- Mesaj metinleri ----------

  /** Düzenlenebilir müşteri mesajları: her tür × kanal × dil için geçerli metin, varsayılan, değişkenler, SMS uzunluğu. */
  templates(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const custom = await tx.messageTemplate.findMany({ where: { archivedAt: null } });
      const disabled = new Set((await tenantInfo(tx, auth.tenantId)).disabledKinds);
      const key = (k: string, c: string, l: string) => `${k}|${c}|${l}`;
      const map = new Map(custom.map((t) => [key(t.kind, t.channel, t.locale), t]));
      const items = [];
      for (const kind of EDITABLE_MESSAGE_KINDS) {
        const def = kindDef(kind);
        for (const channel of def.channels) {
          for (const locale of LOCALES) {
            const d = defaultTemplate(kind, channel, locale)!;
            const c = map.get(key(kind, channel, locale));
            const body = c?.body ?? d.body;
            items.push({
              kind,
              channel,
              locale,
              subject: channel === 'EMAIL' ? (c?.subject ?? d.subject) : null,
              body,
              isDefault: !c,
              version: c?.version ?? 0,
              updatedAt: c?.updatedAt ?? null,
              defaultSubject: d.subject,
              defaultBody: d.body,
              variables: def.vars,
              requiredVariables: def.required,
              sms: channel === 'SMS' ? this.smsInfo(body) : null,
              /** Firma bu mesajı kapatabilir mi ve şu an açık mı. */
              optional: def.optional === true,
              enabled: !disabled.has(kind),
            });
          }
        }
      }
      return items;
    });
  }

  private smsInfo(body: string) {
    const l = smsLength(fillTemplate(body, TEMPLATE_SAMPLE));
    return { previewText: l.text, chars: l.chars, segments: l.segments, encoding: l.encoding, singleLimit: l.singleLimit };
  }

  private assertTemplateTarget(kind: string, channel: string, locale: string): asserts kind is MessageKind {
    if (!EDITABLE_MESSAGE_KINDS.includes(kind as MessageKind) || !['SMS', 'EMAIL'].includes(channel) || !(LOCALES as readonly string[]).includes(locale)) throw Errors.notFound();
    if (!kindDef(kind as MessageKind).channels.includes(channel as 'SMS')) throw Errors.notFound();
  }

  preview(kind: MessageKind, channel: 'SMS' | 'EMAIL', t: { subject?: string | null; body: string }) {
    const issues = validateTemplate(kind, channel, t);
    return {
      issues,
      subject: channel === 'EMAIL' && t.subject ? fillTemplate(t.subject, TEMPLATE_SAMPLE) : null,
      body: fillTemplate(t.body, TEMPLATE_SAMPLE),
      sms: channel === 'SMS' ? this.smsInfo(t.body) : null,
    };
  }

  /** Metni kaydeder: değişken beyaz listesi ve silinemeyen bağlantı denetlenir; değişiklik işlem geçmişine yazılır. */
  async saveTemplate(auth: AuthContext, kind: string, channel: string, locale: string, t: { subject?: string | null; body: string }, ip: string) {
    this.assertTemplateTarget(kind, channel, locale);
    const issues = validateTemplate(kind, channel as 'SMS', t);
    if (issues.length) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'TEMPLATE_INVALID', { meta: { issues } });
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.messageTemplate.findFirst({ where: { kind, channel, locale, archivedAt: null } });
      const subject = channel === 'EMAIL' ? (t.subject ?? null) : null;
      if (before) await tx.messageTemplate.update({ where: { id: before.id }, data: { subject, body: t.body, version: { increment: 1 }, updatedById: auth.userId } });
      else await tx.messageTemplate.create({ data: { tenantId: auth.tenantId, kind, channel, locale, subject, body: t.body, updatedById: auth.userId } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'message.template_update',
        entityType: 'message_template',
        entityId: before?.id ?? null,
        before: before ? { subject: before.subject, body: before.body } : { default: true },
        after: { kind, channel, locale, subject, body: t.body },
        ip,
      });
    });
    return (await this.templates(auth)).find((x) => x.kind === kind && x.channel === channel && x.locale === locale)!;
  }

  /**
   * Kapatılabilir mesajı aç/kapat (ör. ofisin açtığı arızada "arızanız alındı" SMS'i). Kapalıyken mesaj gönderilmez,
   * mesaj geçmişine "Atlandı: firma bu mesajı kapattı" yazılır. Değişiklik işlem geçmişine yazılır.
   */
  async setKindEnabled(auth: AuthContext, kind: string, enabled: boolean, ip: string) {
    if (!isOptionalKind(kind)) throw Errors.notFound();
    const before = await this.prisma.tx(auth.tenantId, async (tx) => (await tenantInfo(tx, auth.tenantId)).disabledKinds);
    const next = enabled ? before.filter((k) => k !== kind) : [...new Set([...before, kind])];
    await this.prisma.client.$executeRaw`
      UPDATE tenant SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{messageKinds}', ${JSON.stringify({ disabled: next })}::jsonb, true), updated_at = now()
      WHERE id = ${auth.tenantId}::uuid`;
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'message.kind_toggle', entityType: 'tenant', entityId: auth.tenantId, before: { kind, enabled: !before.includes(kind) }, after: { kind, enabled }, ip }),
    );
    return { kind, enabled };
  }

  /** "Varsayılana dön": firmanın metni arşivlenir (silinmez). */
  async resetTemplate(auth: AuthContext, kind: string, channel: string, locale: string, ip: string) {
    this.assertTemplateTarget(kind, channel, locale);
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.messageTemplate.findFirst({ where: { kind, channel, locale, archivedAt: null } });
      if (!before) return;
      await tx.messageTemplate.update({ where: { id: before.id }, data: { archivedAt: new Date() } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'message.template_reset', entityType: 'message_template', entityId: before.id, before: { subject: before.subject, body: before.body }, after: { default: true }, ip });
    });
    return (await this.templates(auth)).find((x) => x.kind === kind && x.channel === channel && x.locale === locale)!;
  }

  /** "Kendime deneme gönder": verilen (veya kayıtlı) metin örnek değerlerle isteği yapanın telefonuna/e-postasına. */
  async testTemplate(auth: AuthContext, kind: string, channel: string, locale: string, t: { subject?: string | null; body: string } | null, ip: string) {
    this.assertTemplateTarget(kind, channel, locale);
    if (t) {
      const issues = validateTemplate(kind, channel as 'SMS', t);
      if (issues.length) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'TEMPLATE_INVALID', { meta: { issues } });
    }
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const current = t ?? (await tx.messageTemplate.findFirst({ where: { kind, channel, locale, archivedAt: null } })) ?? defaultTemplate(kind, channel as 'SMS', locale)!;
      const [r] = await enqueue(tx, auth.tenantId, {
        kind,
        channels: [channel as 'SMS' | 'EMAIL'],
        target: { type: 'USER', userId: auth.userId },
        params: sampleWithoutCompany,
        template: { subject: current.subject ?? null, body: current.body },
        urgent: true,
        ref: { type: 'template_test', id: auth.userId },
        createdById: auth.userId,
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'message.template_test', entityType: 'message', entityId: r?.id ?? null, after: { kind, channel, locale, status: r?.status }, ip });
      return { id: r?.id ?? null, status: r?.status, skipReason: r?.skipReason ?? null, to: r ? maskTo(channel, r.to) : '' };
    });
  }

  // ---------- Elle e-posta (ofis) ----------

  /** Ekstreyi carinin e-postasına PDF ekli gönderir; mesaj geçmişine yazılır, cari kartında görünür. */
  async emailStatement(auth: AuthContext, customerId: string, from: string | undefined, to: string | undefined, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await tx.customer.findUnique({ where: { id: customerId }, select: { id: true, name: true, email: true } });
      if (!c) throw Errors.notFound();
      if (!c.email) throw Errors.conflict('CUSTOMER_NO_EMAIL');
      const t = await tenantInfo(tx, auth.tenantId);
      const fmt = (d: string) => d.split('-').reverse().join('.');
      const period = from || to ? `${from ? fmt(from) : '…'} – ${to ? fmt(to) : fmt(localParts(new Date()).date)}` : fmt(localParts(new Date()).date);
      const [r] = await enqueue(tx, auth.tenantId, {
        kind: 'STATEMENT',
        channels: ['EMAIL'],
        target: { type: 'CUSTOMER', customerId },
        params: { customer: c.name, period },
        attachments: [{ type: 'STATEMENT', id: customerId, from, to }],
        ref: { type: 'customer', id: customerId },
        manual: true,
        createdById: auth.userId,
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'account.statement_email', entityType: 'customer', entityId: customerId, after: { to: r?.to, status: r?.status, skipReason: r?.skipReason, from, until: to, company: t.companyName }, ip });
      return { id: r?.id ?? null, status: r?.status, skipReason: r?.skipReason ?? null, to: r?.to ?? '' };
    });
  }

  /** Teklif PDF'ini e-postayla gönderir (elle; aday cariye de gider). Bina yöneticisi e-postası, yoksa carinin e-postası. */
  async emailQuote(auth: AuthContext, quoteId: string, origin: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const q = await tx.quote.findUnique({ where: { id: quoteId }, select: { id: true, number: true, revision: true, status: true, customerId: true, buildingId: true, customer: { select: { name: true } }, building: { select: { name: true } } } });
      if (!q) throw Errors.notFound();
      if (q.status === 'DRAFT' || q.status === 'CANCELLED') throw Errors.conflict('QUOTE_NOT_SENT');
      const number = q.revision ? `${q.number} / Rev.${q.revision}` : q.number;
      const [r] = await enqueue(tx, auth.tenantId, {
        kind: 'QUOTE_SENT',
        channels: ['EMAIL'],
        target: q.buildingId ? { type: 'BUILDING_MANAGER', buildingId: q.buildingId } : { type: 'CUSTOMER', customerId: q.customerId },
        params: { building: q.building?.name ?? q.customer.name, number, link: `${origin}/portal/quotes/${q.id}` },
        attachments: [{ type: 'QUOTE', id: q.id }],
        ref: { type: 'quote', id: q.id },
        manual: true,
        createdById: auth.userId,
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'quote.email', entityType: 'quote', entityId: q.id, after: { to: r?.to, status: r?.status, skipReason: r?.skipReason }, ip });
      return { id: r?.id ?? null, status: r?.status, skipReason: r?.skipReason ?? null, to: r?.to ?? '' };
    });
  }

  // ---------- Kişisel bildirim tercihleri ----------

  private async side(tx: Tx, userId: string): Promise<'COMPANY' | 'CUSTOMER'> {
    const company = await tx.roleAssignment.count({ where: { userId, role: { side: 'COMPANY', archivedAt: null } } });
    return company ? 'COMPANY' : 'CUSTOMER';
  }

  preferences(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const side = await this.side(tx, auth.userId);
      const saved = await tx.notificationPreference.findMany({ where: { userId: auth.userId } });
      // Mesai hatırlatmaları yalnız "Günü başlat / bitir" kullanan personelde listelenir.
      // Ar-Ge tur 8: "Hedef süre aşıldı" yalnız arıza atayan veya arıza üstlenen personelde listelenir.
      const shown = (c: NotificationCategory) =>
        NOTIFICATION_CATEGORIES[c].side === side &&
        (c !== 'ATTENDANCE_REMINDERS' || auth.permissions.has('attendance.record')) &&
        (c !== 'FAULT_OVERDUE' || auth.permissions.has('fault.assign') || auth.permissions.has('fault.claim')) &&
        // Ar-Ge tur 11: "Görev hatırlatmaları" yalnız görevleri gören personelde.
        (c !== 'TASK_REMINDERS' || auth.permissions.has('task.read'));
      const items = NOTIFICATION_CATEGORY_KEYS.filter(shown).map((category) => {
        const def = NOTIFICATION_CATEGORIES[category];
        const p = saved.find((s) => s.category === category && s.channel === def.channel);
        return { category, channel: def.channel, enabled: def.locked ? true : (p?.enabled ?? true), locked: def.locked };
      });
      const push = side === 'COMPANY' ? await tx.pushSubscription.count({ where: { userId: auth.userId, revokedAt: null } }) : 0;
      return { side, items, pushSubscriptions: push };
    });
  }

  /** Yalnızca kendi tercihleri; acil kategoriler kapatılamaz, karşı tarafın kategorisi değiştirilemez. */
  async updatePreferences(auth: AuthContext, input: z.output<typeof updatePreferencesSchema>, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const side = await this.side(tx, auth.userId);
      for (const i of input.items) {
        const def = NOTIFICATION_CATEGORIES[i.category as NotificationCategory];
        if (def.side !== side || def.channel !== i.channel) throw Errors.badRequest('VALIDATION');
        if (def.locked && !i.enabled) throw Errors.badRequest('PREFERENCE_LOCKED');
      }
      for (const i of input.items) {
        await tx.notificationPreference.upsert({
          where: { tenantId_userId_category_channel: { tenantId: auth.tenantId, userId: auth.userId, category: i.category, channel: i.channel } },
          update: { enabled: i.enabled },
          create: { tenantId: auth.tenantId, userId: auth.userId, category: i.category, channel: i.channel, enabled: i.enabled },
        });
      }
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'me.notification_preferences', entityType: 'user', entityId: auth.userId, after: { items: input.items }, ip });
    });
    return this.preferences(auth);
  }

  // ---------- Anlık bildirim abonelikleri ----------

  async pushConfig(auth: AuthContext) {
    const subs = await this.prisma.tx(auth.tenantId, (tx) => tx.pushSubscription.count({ where: { userId: auth.userId, revokedAt: null } }));
    return { configured: this.push.configured, publicKey: this.push.publicKey, subscriptions: subs };
  }

  /** Abonelik kaydı (yalnızca personel; portal kullanıcılarına anlık bildirim Aşama 14'te). Aynı tarayıcı tekrar abone olursa güncellenir. */
  async subscribe(auth: AuthContext, input: z.output<typeof pushSubscriptionSchema>, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      if ((await this.side(tx, auth.userId)) !== 'COMPANY') throw new AppError(HttpStatus.FORBIDDEN, 'PUSH_NOT_AVAILABLE');
      const existing = await tx.pushSubscription.findUnique({ where: { tenantId_endpoint: { tenantId: auth.tenantId, endpoint: input.endpoint } } });
      const userAgent = (input.userAgent ?? '').slice(0, 300);
      const data = { userId: auth.userId, p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent, formFactor: formFactorOf(userAgent), lastSeenAt: new Date(), revokedAt: null, revokeReason: null };
      const sub = existing
        ? await tx.pushSubscription.update({ where: { id: existing.id }, data })
        : await tx.pushSubscription.create({ data: { tenantId: auth.tenantId, endpoint: input.endpoint, ...data } });
      if (!existing || existing.revokedAt || existing.userId !== auth.userId)
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'push.subscribe', entityType: 'push_subscription', entityId: sub.id, after: { userAgent: data.userAgent }, ip });
      return { id: sub.id };
    });
  }

  async unsubscribe(auth: AuthContext, endpoint: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const sub = await tx.pushSubscription.findUnique({ where: { tenantId_endpoint: { tenantId: auth.tenantId, endpoint } } });
      if (!sub || sub.userId !== auth.userId || sub.revokedAt) return;
      await tx.pushSubscription.update({ where: { id: sub.id }, data: { revokedAt: new Date(), revokeReason: 'USER' } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'push.unsubscribe', entityType: 'push_subscription', entityId: sub.id, ip });
    });
  }

  /**
   * Ofis: personelden kimin anlık bildirimi açık (web abonelik sayısı, son görülme). Aşama 14: + uygulama ("Telefonlar"
   * listesi): sürüm, platform, son görülme, bildirim durumu (ON / OFF / UNSUPPORTED), kritik uyarı ve rahatsız etme
   * izni, telefonda bekleyen kayıt sayısı. Token'lar dönmez.
   */
  pushStatus(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.pushSubscription.groupBy({ by: ['userId'], where: { revokedAt: null }, _count: { _all: true }, _max: { lastSeenAt: true } });
      const devices = await tx.mobileDevice.findMany({
        where: { revokedAt: null },
        select: { id: true, userId: true, platform: true, appVersion: true, lastSeenAt: true, pushStatus: true, criticalAlerts: true, dndOverride: true, pendingCount: true, oldestPendingAt: true },
        orderBy: { lastSeenAt: 'desc' },
      });
      const live = new Map((await activeDevices(tx, [...new Set(devices.map((d) => d.userId))])).map((d) => [d.id, d]));
      const byUser = new Map<string, typeof devices>();
      for (const d of devices) byUser.set(d.userId, [...(byUser.get(d.userId) ?? []), d]);
      const app = (userId: string) => {
        const list = byUser.get(userId);
        if (!list?.length) return null;
        const latest = list[0]!;
        const on = list.some((d) => live.has(d.id) && canReceiveApp(live.get(d.id)!));
        const unsupported = list.every((d) => d.pushStatus === 'UNSUPPORTED');
        const oldest = list.map((d) => d.oldestPendingAt).filter((x): x is Date => !!x).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
        return {
          devices: list.length,
          platform: latest.platform,
          appVersion: latest.appVersion,
          lastSeenAt: latest.lastSeenAt,
          pushStatus: on ? ('ON' as const) : unsupported ? ('UNSUPPORTED' as const) : ('OFF' as const),
          criticalAlerts: list.some((d) => d.criticalAlerts),
          dndOverride: list.some((d) => d.dndOverride),
          pendingCount: list.reduce((n, d) => n + d.pendingCount, 0),
          oldestPendingAt: oldest,
        };
      };
      const userIds = [...new Set([...rows.map((r) => r.userId), ...byUser.keys()])];
      const web = new Map(rows.map((r) => [r.userId, r]));
      return userIds.map((userId) => ({ userId, subscriptions: web.get(userId)?._count._all ?? 0, lastSeenAt: web.get(userId)?._max.lastSeenAt ?? null, app: app(userId) }));
    });
  }

  /** Ayarlar > Mesajlar: uygulama bildirimi açık bina yöneticisi sayısı (SMS tasarrufunu görmek için). */
  async appManagerCount(tenantId: string): Promise<number> {
    return this.prisma.tx(tenantId, async (tx) => {
      const managers = await tx.user.findMany({
        where: { status: 'ACTIVE', archivedAt: null, roleAssignments: { some: { role: { side: 'CUSTOMER', archivedAt: null, permissions: { some: { permission: 'portal.approve' } } } } } },
        select: { id: true },
      });
      const devices = (await activeDevices(tx, managers.map((m) => m.id))).filter(canReceiveApp);
      return new Set(devices.map((d) => d.userId)).size;
    });
  }

  // ---------- E-posta: abonelikten çıkış, servis geri bildirimi, engel listesi ----------

  async unsubscribeInfo(tenant: TenantContext, token: string) {
    const email = verifyUnsubscribeToken(this.env.ENCRYPTION_KEY, tenant.id, token);
    if (!email) throw Errors.badRequest('INVALID_LINK');
    const done = await this.prisma.tx(tenant.id, (tx) => tx.emailSuppression.count({ where: { email, reason: 'UNSUBSCRIBE', liftedAt: null } }));
    const [user, domain] = email.split('@') as [string, string];
    return { email: `${user.slice(0, 2)}***@${domain}`, company: tenant.name, unsubscribed: done > 0 };
  }

  /** Tek tıkla abonelikten çıkış: o adrese otomatik e-posta gitmez; cari kartında görünür. */
  async unsubscribeEmail(tenant: TenantContext, token: string, ip: string) {
    const email = verifyUnsubscribeToken(this.env.ENCRYPTION_KEY, tenant.id, token);
    if (!email) throw Errors.badRequest('INVALID_LINK');
    await this.prisma.tx(tenant.id, async (tx) => {
      await suppress(tx, tenant.id, email, 'UNSUBSCRIBE', 'link');
      await this.audit.log(tx, { tenantId: tenant.id, action: 'email.unsubscribe', entityType: 'email', entityId: null, after: { email }, ip });
    });
    return { ok: true };
  }

  /**
   * E-posta servisinin geri bildirimi (ulaştı / hatalı adres / şikâyet). Adres tahmin edilemez anahtarlıdır
   * (EMAIL_WEBHOOK_SECRET). Hatalı adres engel listesine girer ve cari kartında "e-posta adresi hatalı" görünür.
   */
  async emailEvents(tenant: TenantContext, key: string, body: unknown) {
    const secret = this.env.EMAIL_WEBHOOK_SECRET;
    const a = Buffer.from(key);
    const b = Buffer.from(secret ?? '');
    const ok = b.length >= 16 && a.length === b.length && timingSafeEqual(a, b);
    if (!ok) throw Errors.notFound();
    const events = this.email.parseEvents(body);
    const tenants = await this.prisma.client.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    let applied = 0;
    for (const e of events) {
      // Mesaj kimliğiyle firması bulunur; bulunamazsa isteğin geldiği firma.
      let tenantId = tenant.id;
      let msg: { id: string } | null = null;
      if (e.messageId) {
        for (const t of tenants) {
          msg = await this.prisma.tx(t.id, (tx) => tx.message.findFirst({ where: { providerMessageId: e.messageId, channel: 'EMAIL' }, select: { id: true } }));
          if (msg) {
            tenantId = t.id;
            break;
          }
        }
      }
      await this.prisma.tx(tenantId, async (tx) => {
        if (msg && e.type === 'DELIVERED') await tx.message.update({ where: { id: msg.id }, data: { status: 'DELIVERED', deliveredAt: new Date() } });
        if (msg && e.type === 'BOUNCE') await tx.message.update({ where: { id: msg.id }, data: { status: 'UNDELIVERED', error: (e.detail ?? 'BOUNCE').slice(0, 300) } });
        if (e.type === 'BOUNCE' || e.type === 'COMPLAINT' || e.type === 'UNSUBSCRIBE') {
          await suppress(tx, tenantId, e.email, e.type, e.detail ?? '');
          await this.audit.log(tx, { tenantId, action: 'email.suppressed', entityType: 'email', after: { email: e.email, reason: e.type, messageId: msg?.id } });
        }
      });
      applied++;
    }
    return { received: events.length, applied };
  }

  /** Cari kartı: carinin ve binalarının e-posta adreslerinden engelli olanlar ("e-posta adresi hatalı" uyarısı). */
  emailStatus(auth: AuthContext, customerId: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await tx.customer.findUnique({ where: { id: customerId }, select: { email: true, emailEnabled: true, buildings: { where: { archivedAt: null }, select: { id: true, name: true, managerEmail: true } } } });
      if (!c) throw Errors.notFound();
      const addresses = [c.email, ...c.buildings.map((b) => b.managerEmail)].filter((x): x is string => !!x).map((x) => x.toLowerCase());
      const rows = addresses.length
        ? await tx.$queryRaw<{ id: string; email: string; reason: string; detail: string; created_at: Date }[]>`
            SELECT id, email, reason, detail, created_at FROM email_suppression WHERE lifted_at IS NULL AND lower(email) = ANY(${addresses}::text[]) ORDER BY created_at DESC`
        : [];
      return {
        emailEnabled: c.emailEnabled,
        issues: rows.map((r) => ({
          id: r.id,
          email: r.email,
          reason: r.reason,
          detail: r.detail,
          at: r.created_at,
          source: r.email === c.email?.toLowerCase() ? { type: 'customer' as const } : { type: 'building' as const, buildingId: c.buildings.find((b) => b.managerEmail?.toLowerCase() === r.email)?.id ?? null },
        })),
      };
    });
  }

  /** Engeli kaldır (adres düzeltildi / müşteri yeniden istedi): kayıt silinmez, kaldırıldı işaretlenir. */
  async liftSuppression(auth: AuthContext, id: string, ip: string) {
    await this.prisma.tx(auth.tenantId, async (tx) => {
      const s = await tx.emailSuppression.findUnique({ where: { id } });
      if (!s) throw Errors.notFound();
      if (s.liftedAt) return;
      await tx.emailSuppression.update({ where: { id }, data: { liftedAt: new Date(), liftedById: auth.userId } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'email.suppression_lift', entityType: 'email_suppression', entityId: id, before: { email: s.email, reason: s.reason }, ip });
    });
    return { ok: true };
  }
}
