import { EventEmitter } from 'node:events';
import { v7 as uuidv7 } from 'uuid';
import {
  androidChannelFor,
  fillTemplate,
  inQuietHours,
  isCustomerNotification,
  isOptionalKind,
  isUrgentNotification,
  kindDef,
  localParts,
  messagingSettingsSchema,
  minutesUntilQuietEnd,
  notificationCategory,
  NOTIFICATION_CATEGORIES,
  smsLength,
  toLocale,
  DEFAULT_MESSAGING_SETTINGS,
  type MessageKind,
  type MessageSkipReason,
  type MessagingSettings,
} from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { dateText, defaultTemplate, formatIcu, tr } from './texts.js';
import { isScrubbedKind, maskSecrets } from './secret-mask.js';
import { activeDevices, canReceiveApp, CUSTOMER_APP_EVENTS, customerRecipients, customerSideUserIds, pushOptedOut, smsReplaceableByApp } from './app-push.js';

/**
 * Giden kutusu (Aşama 11). Mesaj satırı, olayı yazan işlemle AYNI işlemde `QUEUED` olarak yazılır; gönderimi
 * `MessageWorker` yapar (istek SMS'i beklemez, hata kaybolmaz, tekrar denenir). Alıcı, metin, sessiz saat,
 * aylık sınır ve tekrar önleme (dedupe) burada çözülür; gönderim anında yalnızca sağlayıcı çağrılır.
 */

/** Acil mesaj yazılınca işçiyi hemen uyandırır (zamanlayıcıyı beklemez). Testte işçi elle çağrılır. */
export const outboxSignal = new EventEmitter();

export type OutboxChannel = 'SMS' | 'EMAIL' | 'WHATSAPP';

export type Attachment =
  | { type: 'MAINTENANCE' | 'FAULT' | 'QUOTE' | 'WORK_ORDER' | 'RECEIPT'; id: string }
  | { type: 'STATEMENT'; id: string; from?: string; to?: string };

export type Target =
  /** Sistemdeki kişi (personel veya portal kullanıcısı): telefon, e-posta ve dili kayıttan. */
  | { type: 'USER'; userId: string; customerId?: string | null; buildingId?: string | null }
  /**
   * Bina yöneticisi: SMS yönetici telefonu (yoksa cari), e-posta yönetici e-postası (yoksa cari). `managerOnly`:
   * yalnız bina kartındaki yönetici bilgisi (yoksa "numara yok" diye atlanır; cariye düşmez).
   */
  | { type: 'BUILDING_MANAGER'; buildingId: string; managerOnly?: boolean }
  | { type: 'CUSTOMER'; customerId: string; buildingId?: string | null }
  | { type: 'PHONE'; phone: string; customerId?: string | null; buildingId?: string | null }
  | { type: 'EMAIL'; email: string; customerId?: string | null; buildingId?: string | null };

export interface EnqueueInput {
  kind: MessageKind;
  channels: OutboxChannel[];
  target: Target;
  params?: Record<string, string | number | null | undefined>;
  /** Verilirse alıcının dilinde biçimlenip `date` değişkeni olur. */
  date?: Date;
  ref?: { type: string; id: string };
  /** Tekrar önleme anahtarı kökü; kanal ve alıcı eklenir (aynı olay aynı alıcıya iki kez yazılmaz). */
  dedupe?: string;
  urgent?: boolean;
  attachments?: Attachment[];
  createdById?: string | null;
  expiresAt?: Date;
  /** Ofisin elle gönderimi (ekstre/teklif e-postası): aday cari engeli uygulanmaz, ama e-posta ayarı ve engel listesi uygulanır. */
  manual?: boolean;
  /** "Kendime deneme gönder": kaydedilmemiş metin. */
  template?: { subject?: string | null; body: string };
  /** Bina adı vb. değişkenler otomatik doldurulmasın. */
  now?: Date;
}

export interface EnqueueResult {
  id: string | null;
  channel: OutboxChannel;
  status: 'QUEUED' | 'SKIPPED' | 'DUPLICATE';
  to: string;
  skipReason: MessageSkipReason | null;
  notBefore: Date | null;
}

export interface TenantInfo {
  id: string;
  companyName: string;
  defaultLocale: 'tr' | 'en';
  email: string;
  phone: string;
  domains: string[];
  messaging: MessagingSettings;
  /** Firmanın kapattığı mesaj türleri (`tenant.settings.messageKinds.disabled`; yalnız kapatılabilir türler). */
  disabledKinds: MessageKind[];
}

/** `tenant.settings.messageKinds.disabled` okuması (bilinmeyen/kapatılamaz türler yok sayılır). */
export function disabledKindsOf(settings: unknown): MessageKind[] {
  const s = (settings ?? {}) as { messageKinds?: { disabled?: unknown } };
  const list = Array.isArray(s.messageKinds?.disabled) ? s.messageKinds.disabled : [];
  return list.filter((k): k is MessageKind => typeof k === 'string' && isOptionalKind(k));
}

export async function tenantInfo(tx: Tx, tenantId: string): Promise<TenantInfo> {
  const t = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { id: true, name: true, domains: true, settings: true } });
  const s = (t.settings ?? {}) as Record<string, unknown>;
  const parsed = messagingSettingsSchema.safeParse(s.messaging ?? {});
  return {
    id: t.id,
    companyName: t.name,
    defaultLocale: toLocale(typeof s.defaultLocale === 'string' ? s.defaultLocale : 'tr'),
    email: typeof s.email === 'string' ? s.email : '',
    phone: typeof s.phone === 'string' ? s.phone : '',
    domains: t.domains,
    messaging: parsed.success ? parsed.data : DEFAULT_MESSAGING_SETTINGS,
    disabledKinds: disabledKindsOf(t.settings),
  };
}

/** Bu ay (Türkiye saati) gönderilen SMS parça sayısı. */
export async function smsUsedThisMonth(tx: Tx, now: Date): Promise<{ month: string; segments: number }> {
  const month = localParts(now).date.slice(0, 7);
  const start = new Date(`${month}-01T00:00:00+03:00`);
  const agg = await tx.message.aggregate({
    where: { channel: 'SMS', status: { in: ['SENT', 'DELIVERED', 'UNDELIVERED'] }, sentAt: { gte: start } },
    _sum: { segments: true },
  });
  return { month, segments: agg._sum.segments ?? 0 };
}

const normEmail = (e: string) => e.trim().toLowerCase();

export async function isSuppressed(tx: Tx, email: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM email_suppression WHERE lower(email) = ${normEmail(email)} AND lifted_at IS NULL`;
  return (rows[0]?.n ?? 0) > 0;
}

interface Resolved {
  to: string;
  skip: MessageSkipReason | null;
  locale: string;
  userId: string | null;
  customerId: string | null;
  buildingId: string | null;
}

type CustomerFlags = { id: string; phone: string | null; email: string | null; smsEnabled: boolean; emailEnabled: boolean; status: string; archivedAt: Date | null };
const customerSelect = { id: true, phone: true, email: true, smsEnabled: true, emailEnabled: true, status: true, archivedAt: true } as const;

async function resolve(tx: Tx, tenant: TenantInfo, channel: OutboxChannel, input: EnqueueInput): Promise<Resolved> {
  const t = input.target;
  let locale: string = tenant.defaultLocale;
  let userId: string | null = null;
  let customer: CustomerFlags | null = null;
  let buildingId: string | null = 'buildingId' in t ? (t.buildingId ?? null) : null;
  let phone: string | null = null;
  let email: string | null = null;
  let optedOut = false;

  if (t.type === 'USER') {
    const u = await tx.user.findUnique({ where: { id: t.userId }, select: { id: true, phone: true, email: true, locale: true, status: true, archivedAt: true } });
    if (u && u.status === 'ACTIVE' && !u.archivedAt) {
      userId = u.id;
      locale = u.locale;
      phone = u.phone;
      email = u.email;
      if (channel === 'EMAIL' && kindDef(input.kind).audience === 'CUSTOMER') {
        const pref = await tx.notificationPreference.findUnique({ where: { tenantId_userId_category_channel: { tenantId: tenant.id, userId: u.id, category: 'PORTAL_EMAILS', channel: 'EMAIL' } } });
        optedOut = pref?.enabled === false;
      }
      // Aşama 13: haftalık yönetim özeti "Profilim > Bildirimler"den kapatılabilir.
      if (channel === 'EMAIL' && input.kind === 'REPORT_DIGEST') {
        const pref = await tx.notificationPreference.findUnique({ where: { tenantId_userId_category_channel: { tenantId: tenant.id, userId: u.id, category: 'REPORT_DIGEST', channel: 'EMAIL' } } });
        optedOut = pref?.enabled === false;
      }
    }
    if (t.customerId) customer = await tx.customer.findUnique({ where: { id: t.customerId }, select: customerSelect });
  } else if (t.type === 'BUILDING_MANAGER') {
    const b = await tx.building.findUnique({ where: { id: t.buildingId }, select: { id: true, managerPhone: true, managerEmail: true, customer: { select: customerSelect } } });
    if (b) {
      buildingId = b.id;
      customer = b.customer;
      phone = t.managerOnly ? b.managerPhone : (b.managerPhone ?? b.customer.phone);
      email = t.managerOnly ? b.managerEmail : (b.managerEmail ?? b.customer.email);
    }
  } else if (t.type === 'CUSTOMER') {
    customer = await tx.customer.findUnique({ where: { id: t.customerId }, select: customerSelect });
    phone = customer?.phone ?? null;
    email = customer?.email ?? null;
  } else {
    if (t.type === 'PHONE') phone = t.phone;
    else email = t.email;
    if (t.customerId) customer = await tx.customer.findUnique({ where: { id: t.customerId }, select: customerSelect });
  }
  // Alıcı sistemde kayıtlıysa onun dili.
  if (!userId && channel !== 'EMAIL' && phone) {
    const u = await tx.user.findFirst({ where: { phone, status: 'ACTIVE', archivedAt: null }, select: { id: true, locale: true } });
    if (u) locale = u.locale;
  }

  const base = { locale: toLocale(locale), userId, customerId: customer?.id ?? null, buildingId };
  const audience = kindDef(input.kind).audience;
  let skip: MessageSkipReason | null = null;
  if (audience === 'CUSTOMER' && customer) {
    if (!input.manual && (customer.status !== 'ACTIVE' || customer.archivedAt)) skip = 'CUSTOMER_NOT_ACTIVE';
    else if ((channel === 'SMS' || channel === 'WHATSAPP') && !customer.smsEnabled) skip = 'CUSTOMER_SMS_OFF';
    else if (channel === 'EMAIL' && !customer.emailEnabled) skip = 'CUSTOMER_EMAIL_OFF';
  }
  if (t.type === 'USER' && !userId) skip ??= channel === 'EMAIL' ? 'NO_EMAIL' : 'NO_PHONE';
  if (channel === 'EMAIL') {
    if (!skip && optedOut) skip = 'USER_OPTED_OUT';
    if (!skip && !email) skip = 'NO_EMAIL';
    if (!skip && email && (await isSuppressed(tx, email))) skip = 'EMAIL_SUPPRESSED';
    return { ...base, to: email ? normEmail(email) : '', skip };
  }
  if (!skip && !phone) skip = 'NO_PHONE';
  if (!skip && channel === 'WHATSAPP' && !tenant.messaging.whatsappEnabled) skip = 'WHATSAPP_DISABLED';
  return { ...base, to: phone ?? '', skip };
}

async function templateFor(tx: Tx, kind: MessageKind, channel: 'SMS' | 'EMAIL', locale: string): Promise<{ subject: string | null; body: string } | null> {
  if (kindDef(kind).editable) {
    const custom = await tx.messageTemplate.findFirst({ where: { kind, channel, locale, archivedAt: null }, select: { subject: true, body: true } });
    if (custom) return { subject: custom.subject ?? defaultTemplate(kind, channel, locale)?.subject ?? null, body: custom.body };
  }
  return defaultTemplate(kind, channel, locale);
}

/** Mesaj(lar)ı giden kutusuna yazar. Kanal başına bir satır (atlansa da kayda geçer). */
export async function enqueue(tx: Tx, tenantId: string, input: EnqueueInput): Promise<EnqueueResult[]> {
  const tenant = await tenantInfo(tx, tenantId);
  const now = input.now ?? new Date();
  const def = kindDef(input.kind);
  const urgent = input.urgent ?? def.urgent ?? false;
  const results: EnqueueResult[] = [];
  let smsUsed: number | null = null;
  // Firma bu türü kapattıysa (ör. ofisin açtığı arızada "arızanız alındı" SMS'i) mesaj "Atlandı" olarak kayda geçer,
  // uygulama bildirimi de yazılmaz. "Kendime deneme gönder" kapalı türde de çalışır.
  const disabled = !input.template && tenant.disabledKinds.includes(input.kind);
  // Aşama 14: bu müşteri mesajının uygulama bildirimi karşılığı (zil + APP) — alıcılar bir kez hesaplanır.
  const app = def.audience === 'CUSTOMER' && !input.manual && !input.template && !disabled ? await customerAppRecipients(tx, input) : null;

  for (const channel of input.channels) {
    const r = await resolve(tx, tenant, channel, input);
    const textChannel = channel === 'EMAIL' ? 'EMAIL' : 'SMS';
    const tpl = input.template ?? (await templateFor(tx, input.kind, textChannel, r.locale));
    const params: Record<string, string | number | null | undefined> = {
      company: tenant.companyName,
      ...(input.date ? { date: dateText(input.date, r.locale) } : {}),
      ...input.params,
    };
    if (input.kind === 'INSPECTION_APPOINTMENT') {
      // İsteğe bağlı parçalar: saat aralığı ve kuruluş (alıcının dilinde).
      const w = params.window ? ` ${params.window}` : '';
      const b = params.body ? ` ${formatIcu(tr(r.locale, 'messageTemplates.parts.inspectionBody') ?? '{name}', { name: params.body })}` : '';
      Object.assign(params, { window: w, body: b });
    }
    const body = tpl ? fillTemplate(tpl.body, params) : '';
    const subject = channel === 'EMAIL' && tpl?.subject ? fillTemplate(tpl.subject, params) : null;

    let status: 'QUEUED' | 'SKIPPED' = r.skip || disabled ? 'SKIPPED' : 'QUEUED';
    let skipReason: MessageSkipReason | null = disabled ? 'KIND_DISABLED' : r.skip;
    let notBefore = now;
    let holdReason: string | null = null;
    const segments = channel === 'SMS' ? smsLength(body).segments : 0;

    if (status === 'QUEUED' && channel === 'SMS' && !urgent && tenant.messaging.smsMonthlyLimit && tenant.messaging.smsLimitAction === 'STOP') {
      smsUsed ??= (await smsUsedThisMonth(tx, now)).segments;
      if (smsUsed >= tenant.messaging.smsMonthlyLimit) {
        status = 'SKIPPED';
        skipReason = 'SMS_LIMIT';
      }
    }
    // Aşama 14 (Karar 6): "Uygulamada bildirimi açık olana SMS gönderme" açıksa ve aynı telefonlu, kapsamı tutan,
    // uygulama bildirimi açık bir portal kullanıcısı bu olayın bildirimini alıyorsa SMS atlanır. Acil SMS atlanmaz.
    if (status === 'QUEUED' && channel === 'SMS' && def.audience === 'CUSTOMER' && !urgent && tenant.messaging.skipSmsWhenPush && app && r.to) {
      if (await appPushActiveFor(tx, app, r.to, now)) {
        status = 'SKIPPED';
        skipReason = 'APP_PUSH_ACTIVE';
      }
    }
    // Müşteriye sessiz saat: acil olmayan SMS sabah gider.
    if (status === 'QUEUED' && def.audience === 'CUSTOMER' && !urgent && (channel === 'SMS' || channel === 'WHATSAPP')) {
      const local = localParts(now);
      const wait = minutesUntilQuietEnd(local.minutes, tenant.messaging.quietHours);
      if (wait > 0 && inQuietHours(local.minutes, tenant.messaging.quietHours)) {
        notBefore = new Date(Math.floor(now.getTime() / 60_000) * 60_000 + wait * 60_000);
        holdReason = 'QUIET_HOURS';
      }
    }

    const id = uuidv7();
    const dedupeKey = input.dedupe ? `${input.dedupe}:${channel}:${r.to || r.skip || '-'}` : null;
    const { count } = await tx.message.createMany({
      data: [
        {
          id,
          tenantId,
          channel,
          kind: input.kind,
          urgent,
          audience: def.audience,
          recipientUserId: r.userId,
          customerId: r.customerId,
          buildingId: r.buildingId,
          to: r.to,
          locale: r.locale,
          subject,
          // guvenlik-01: hiç gönderilmeyecek (atlanan) kod mesajının gövdesi kayda açık yazılmaz.
          body: status === 'SKIPPED' && isScrubbedKind(input.kind) ? maskSecrets(body) : body,
          attachments: (channel === 'EMAIL' ? (input.attachments ?? []) : []) as Prisma.InputJsonValue,
          refType: input.ref?.type ?? null,
          refId: input.ref?.id ?? null,
          dedupeKey,
          notBefore,
          holdReason,
          expiresAt: input.expiresAt ?? null,
          status,
          skipReason,
          nextAttemptAt: notBefore,
          segments,
          createdById: input.createdById ?? null,
        },
      ],
      skipDuplicates: true,
    });
    if (!count) {
      results.push({ id: null, channel, status: 'DUPLICATE', to: r.to, skipReason: 'DUPLICATE', notBefore: null });
      continue;
    }
    results.push({ id, channel, status, to: r.to, skipReason, notBefore: holdReason ? notBefore : null });
    if (status === 'QUEUED' && urgent) outboxSignal.emit('kick');
  }
  // Aynı olay ikinci kez yazılmaya çalışılırsa (tekrar gönderim) bildirim de ikinci kez yazılmaz.
  if (app && app.userIds.length && results.some((x) => x.status !== 'DUPLICATE')) {
    // Aynı olay birden çok kanaldan (SMS + e-posta) kuyruğa girse de kişi aynı kayıt için tek bildirim alır.
    const refKey = input.ref ? `${input.ref.type === 'work_order' ? 'workOrder' : input.ref.type}Id` : null;
    const already = refKey
      ? new Set(
          (
            await tx.notification.findMany({
              where: { userId: { in: app.userIds }, type: app.type, data: { path: [refKey], equals: input.ref!.id } },
              select: { userId: true },
            })
          ).map((n) => n.userId),
        )
      : new Set<string>();
    const to = app.userIds.filter((id) => !already.has(id));
    if (to.length) await notifyUsers(tx, tenantId, to, app.type, app.data, { now });
  }
  return results;
}

interface AppRecipients {
  type: string;
  userIds: string[];
  phones: Map<string, string>;
  data: Record<string, unknown>;
}

/**
 * Müşteri bildirimi yolu (ADR-0006): portalda **var olan** ekranı açar (web `apps/web/src/app/(panel)/portal` ve
 * telefon uygulamasının portal rotaları). Kullanıcı denemesi (yonetici-nurten, kapici-sakin): müşteri bildirimleri
 * personel sayfalarına (/field/faults, /quotes) gidip "yetkiniz yok" diyordu; portalda ayrı arıza/bakım sayfası
 * olmadığından arıza ve bakım asansörün portal sayfasını açar.
 */
export async function customerUrlFor(tx: Tx, ref: EnqueueInput['ref'], type: string): Promise<string> {
  if (type === 'portal.payment_receipt') return '/portal/account';
  if (!ref) return '/portal';
  switch (ref.type) {
    case 'quote':
      return `/portal/quotes/${ref.id}`;
    case 'work_order':
      return `/portal/work-orders/${ref.id}`;
    case 'elevator':
      return `/portal/elevators/${ref.id}`;
    case 'fault': {
      const f = await tx.fault.findUnique({ where: { id: ref.id }, select: { elevatorId: true } });
      return f ? `/portal/elevators/${f.elevatorId}` : '/portal';
    }
    case 'maintenance': {
      const m = await tx.maintenance.findUnique({ where: { id: ref.id }, select: { elevatorId: true } });
      return m ? `/portal/elevators/${m.elevatorId}` : '/portal';
    }
    case 'inspection_appointment': {
      const a = await tx.inspectionAppointment.findUnique({ where: { id: ref.id }, select: { elevatorId: true } });
      return a ? `/portal/elevators/${a.elevatorId}` : '/portal';
    }
    default:
      return '/portal';
  }
}

/**
 * Bina/cari hedefli müşteri mesajı için uygulama bildirimi alıcıları: portal izni tutan yöneticiler; arıza olaylarında
 * portaldan bildiren kişi de. Bildirim verisi adsız ve fiyatsızdır (yalnız bina/asansör adı ve kayıt numarası).
 */
async function customerAppRecipients(tx: Tx, input: EnqueueInput): Promise<AppRecipients | null> {
  const event = CUSTOMER_APP_EVENTS[input.kind];
  const t = input.target;
  if (!event) {
    // Portaldan arıza bildiren kişiye "arızanız alındı" (yalnız kişinin kendisi).
    if (input.kind === 'FAULT_RECEIVED' && t.type === 'USER') {
      const ids = await customerSideUserIds(tx, [t.userId]);
      return ids.length ? { type: 'portal.fault_received', userIds: ids, phones: new Map(), data: await appData(tx, input, 'portal.fault_received') } : null;
    }
    return null;
  }
  // Kişiye doğrudan giden kopya (ör. "ekip yolda" bildirene SMS): bildirim bina hedefli çağrıda yazılır.
  if (t.type === 'USER' || t.type === 'PHONE' || t.type === 'EMAIL') return null;
  const scope = t.type === 'BUILDING_MANAGER' ? { buildingId: t.buildingId } : { customerId: t.customerId, buildingId: t.buildingId ?? null };
  let type: string = event.type;
  // Acil parça talebinden açılan teklif: "parça onayınız bekleniyor".
  if (input.kind === 'QUOTE_SENT' && input.ref?.type === 'quote') {
    const q = await tx.quote.findUnique({ where: { id: input.ref.id }, select: { faultId: true } });
    if (q?.faultId) type = 'portal.parts_approval_needed';
  }
  const list = await customerRecipients(tx, scope, event.permission);
  const ids = new Set(list.map((u) => u.id));
  if (event.reporter && input.ref?.type === 'fault') {
    const f = await tx.fault.findUnique({ where: { id: input.ref.id }, select: { source: true, openedById: true } });
    if (f?.source === 'PORTAL') for (const id of await customerSideUserIds(tx, [f.openedById])) ids.add(id);
  }
  const phones = new Map(list.map((u) => [u.id, u.phone]));
  return { type, userIds: [...ids], phones, data: await appData(tx, input, type) };
}

async function appData(tx: Tx, input: EnqueueInput, type: string): Promise<Record<string, unknown>> {
  const p = input.params ?? {};
  const pick = (k: string) => (typeof p[k] === 'string' || typeof p[k] === 'number' ? String(p[k]) : undefined);
  const url = await customerUrlFor(tx, input.ref, type);
  const data: Record<string, unknown> = { url };
  // Asansör sayfasına giden bildirimde asansör kimliği de taşınır (telefon uygulaması portal rotası için).
  const el = /^\/portal\/elevators\/([0-9a-f-]{36})$/.exec(url);
  if (el) data.elevatorId = el[1];
  for (const k of ['building', 'elevator', 'number']) if (pick(k) !== undefined) data[k] = pick(k);
  if (input.date) data.date = input.date.toISOString();
  if (input.ref) data[`${input.ref.type === 'work_order' ? 'workOrder' : input.ref.type}Id`] = input.ref.id;
  return data;
}

/** Karar 6: bu telefona sahip alıcının uygulama bildirimi açık mı (izin + token + açık oturum + kategori kapalı değil). */
async function appPushActiveFor(tx: Tx, app: AppRecipients, phone: string, now: Date): Promise<boolean> {
  const candidates = [...app.phones].filter(([, p]) => p === phone).map(([id]) => id);
  if (!candidates.length) return false;
  const devices = (await activeDevices(tx, candidates, now)).filter(canReceiveApp);
  if (!devices.length) return false;
  const optedOut = await pushOptedOut(tx, candidates, notificationCategory(app.type));
  return devices.some((d) => !optedOut.has(d.userId));
}

// ---------- Zil + anlık bildirim ----------

/** Anlık bildirim dokununca açılacak ekran (zildeki yönlendirmenin sade hâli; web gerekirse `notificationId` ile yönlendirir). */
function pushUrl(data: Record<string, unknown>): string {
  // Aşama 14: müşteri bildirimleri kendi portal adresini taşır.
  if (typeof data.url === 'string' && data.url.startsWith('/')) return data.url;
  // Ek istekler 1: ofise giden acil parça bildirimleri talep ekranını açar (teknisyene gidenlerde talep kimliği yok → saha arızası).
  // 22.12.2026: müşteri mesajı → panel konuşma ekranı (müşteriye gidenler kendi portal adresini taşır).
  if (typeof data.conversationId === 'string') return `/customer-messages/${data.conversationId}`;
  if (typeof data.partRequestId === 'string') return `/part-requests/${data.partRequestId}`;
  if (typeof data.faultId === 'string') return `/field/faults/${data.faultId}`;
  if (typeof data.workOrderId === 'string') return `/work-orders/${data.workOrderId}`;
  if (typeof data.quoteId === 'string') return `/quotes/${data.quoteId}`;
  if (typeof data.contractId === 'string') return `/contracts/${data.contractId}`;
  if (typeof data.inspectionId === 'string') return `/inspections/${data.inspectionId}`;
  // Aşama 12: kayıt sayfaları üst düzeyde; çalışan da onaylayan da aynı adresi açar.
  if (typeof data.leaveId === 'string') return `/leave/${data.leaveId}`;
  if (typeof data.advanceId === 'string') return `/advances/${data.advanceId}`;
  if (typeof data.expenseId === 'string') return `/expenses/${data.expenseId}`;
  if (typeof data.assignmentId === 'string') return `/asset-assignments/${data.assignmentId}`;
  // Aşama 13: arka planda hazırlanan Excel → "Dışa aktarmalarım"; çok indirme uyarısı → indirme geçmişi.
  if (typeof data.reportExportId === 'string') return `/reports/exports`;
  if (typeof data.exportAlertUserId === 'string') return `/reports/downloads`;
  return '/';
}

/**
 * Zil bildirimi yazar; anlık bildirimi açık personelin web aboneliklerine (PUSH) ve oturumu açık uygulama cihazlarına
 * (APP, Aşama 14) mesaj kuyruğa ekler (aynı işlemde). İçerikte kişi adı/telefonu ve tutar olmaz: cari/kişi adı geçen
 * bildirimlerde ayrı, adsız metin kullanılır. Kişi kategoriyi kapattıysa anlık bildirim gitmez ama zilde görünür; acil
 * kategoriler kapatılamaz. Kişinin uygulama cihazı varsa aynı telefondaki tarayıcıya (MOBILE web aboneliği) ikinci kez
 * gitmez. Müşteri bildirimlerinde (portal.*) acil olmayanlara sessiz saat uygulanır ("ekip yolda" hemen gider).
 */
export async function notifyUsers(tx: Tx, tenantId: string, userIds: string[], type: string, data: Record<string, unknown>, opts: { now?: Date } = {}) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  const now = opts.now ?? new Date();
  const urgent = isUrgentNotification(type);
  const customer = isCustomerNotification(type);
  const rows = ids.map((userId) => ({ id: uuidv7(), tenantId, userId, type, title: `notifications.${type}`, data: data as Prisma.InputJsonValue, urgent }));
  await tx.notification.createMany({ data: rows });

  const devices = (await activeDevices(tx, ids, now)).filter(canReceiveApp);
  const appUsers = new Set(devices.map((d) => d.userId));
  // Web aboneliği yalnız personelde; uygulaması olan kişinin telefon tarayıcısına ikinci kez gönderilmez.
  const subs = customer
    ? []
    : (await tx.pushSubscription.findMany({ where: { userId: { in: ids }, revokedAt: null }, select: { id: true, userId: true, formFactor: true } })).filter(
        (s) => !(appUsers.has(s.userId) && s.formFactor === 'MOBILE'),
      );
  if (!subs.length && !devices.length) return;
  const category = notificationCategory(type);
  const optedOut = await pushOptedOut(tx, ids, category);
  const users = new Map(
    (await tx.user.findMany({ where: { id: { in: [...new Set([...subs.map((s) => s.userId), ...devices.map((d) => d.userId)])] }, status: 'ACTIVE', archivedAt: null }, select: { id: true, locale: true } })).map((u) => [u.id, u.locale]),
  );
  const t = await tenantInfo(tx, tenantId);
  const notificationOf = new Map(rows.map((r) => [r.userId, r.id]));
  const url = pushUrl(data);
  const key = type.replace(/\./g, '_');
  const textFor = (locale: string) => formatIcu(tr(locale, `notifications.push.${key}`) ?? tr(locale, `notifications.${type}`) ?? tr(locale, 'notifications.push.fallback') ?? '', data, locale);
  // Müşteriye sessiz saat: acil olmayan uygulama bildirimi sabah gider (SMS ile aynı kural).
  let notBefore = now;
  let holdReason: string | null = null;
  if (customer && !urgent) {
    const local = localParts(now);
    const wait = minutesUntilQuietEnd(local.minutes, t.messaging.quietHours);
    if (wait > 0 && inQuietHours(local.minutes, t.messaging.quietHours)) {
      notBefore = new Date(Math.floor(now.getTime() / 60_000) * 60_000 + wait * 60_000);
      holdReason = 'QUIET_HOURS';
    }
  }
  const out: Prisma.MessageCreateManyInput[] = [];
  const base = (userId: string, locale: string, channel: 'PUSH' | 'APP', to: string, body: string, payload: Record<string, unknown>): Prisma.MessageCreateManyInput => ({
    id: uuidv7(),
    tenantId,
    channel,
    kind: 'NOTIFICATION',
    urgent,
    audience: customer ? 'CUSTOMER' : 'STAFF',
    recipientUserId: userId,
    to,
    locale: toLocale(locale),
    subject: t.companyName,
    body,
    data: { payload, notificationType: type } as Prisma.InputJsonValue,
    refType: 'notification',
    refId: notificationOf.get(userId) ?? null,
    notBefore,
    nextAttemptAt: notBefore,
    holdReason,
  });
  const tag = `${type}:${String(data.faultId ?? data.workOrderId ?? data.quoteId ?? '')}`;
  for (const s of subs) {
    const locale = users.get(s.userId);
    if (!locale || optedOut.has(s.userId)) continue;
    const body = textFor(locale);
    out.push(base(s.userId, locale, 'PUSH', s.id, body, { title: t.companyName, body, url, urgent, tag, notificationId: notificationOf.get(s.userId), type }));
  }
  for (const d of devices) {
    const locale = users.get(d.userId);
    if (!locale || optedOut.has(d.userId)) continue;
    const body = textFor(locale);
    out.push(base(d.userId, locale, 'APP', d.id, body, { title: t.companyName, body, url, urgent, notificationId: notificationOf.get(d.userId), type, category, channelId: androidChannelFor(category) }));
  }
  if (out.length) {
    await tx.message.createMany({ data: out });
    if (urgent) outboxSignal.emit('kick');
  }
}

/** Adresi otomatik e-posta engel listesine alır (zaten varsa dokunmaz). */
export async function suppress(tx: Tx, tenantId: string, email: string, reason: 'BOUNCE' | 'COMPLAINT' | 'UNSUBSCRIBE', detail = '') {
  await tx.$executeRaw`
    INSERT INTO email_suppression (id, tenant_id, email, reason, detail)
    VALUES (${uuidv7()}::uuid, ${tenantId}::uuid, ${email.toLowerCase()}, ${reason}, ${detail.slice(0, 200)})
    ON CONFLICT DO NOTHING`;
}
