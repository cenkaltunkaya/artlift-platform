import type { MessageChannel, MessageKind, MessageStatus, MessagingSettings, NotificationCategory, TemplateIssue } from '@artlift/shared';
import type { Permission } from '@artlift/shared';
import { formatPhone } from './format';

/** Aşama 11: mesaj geçmişi, kullanım, mesaj metinleri ve bildirim tercihleri için ekran tipleri. */

export type MessageRow = {
  id: string;
  createdAt: string;
  channel: MessageChannel;
  kind: MessageKind;
  urgent: boolean;
  audience: 'CUSTOMER' | 'STAFF' | 'SELF';
  to: string;
  recipientUserId: string | null;
  customer: { id: string; name: string } | null;
  buildingId: string | null;
  ref: { type: string; id: string } | null;
  status: MessageStatus;
  skipReason: string | null;
  holdReason: string | null;
  notBefore: string;
  attempts: number;
  nextAttemptAt: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  error: string | null;
  segments: number;
  resendOfId: string | null;
};

export type MessageDetail = MessageRow & {
  /** guvenlik-01: süreli ya da kod/şifre bağlantısı taşıyan mesaj yeniden gönderilemez. */
  resendable?: boolean;
  subject: string | null;
  body: string;
  locale: string;
  provider: string | null;
  attachments: { type: string; id: string }[];
};

export type MessageUsage = {
  month: string;
  sms: {
    messages: number;
    segments: number;
    limit: number | null;
    limitAction: 'WARN' | 'STOP';
    percent: number | null;
    byKind: { kind: MessageKind; messages: number; segments: number }[];
    provider: string;
    balance: string | null;
  };
  email: { sent: number; provider: string; configured: boolean };
  push: { provider: string; configured: boolean };
};

export type SmsInfo = { previewText: string; chars: number; segments: number; encoding: 'GSM' | 'UNICODE'; singleLimit: number };

export type TemplateItem = {
  kind: MessageKind;
  channel: 'SMS' | 'EMAIL';
  locale: string;
  subject: string | null;
  body: string;
  isDefault: boolean;
  version: number;
  updatedAt: string | null;
  defaultSubject: string | null;
  defaultBody: string;
  variables: string[];
  requiredVariables: string[];
  sms: SmsInfo | null;
  /** Firma bu mesajı kapatabilir mi; şu an açık mı. */
  optional: boolean;
  enabled: boolean;
};

export type TemplatePreview = { issues: TemplateIssue[]; subject: string | null; body: string; sms: SmsInfo | null };

export type Preferences = {
  side: 'COMPANY' | 'CUSTOMER';
  items: { category: NotificationCategory; channel: 'PUSH' | 'EMAIL'; enabled: boolean; locked: boolean }[];
  pushSubscriptions: number;
};

export type PushConfig = { configured: boolean; publicKey: string | null; subscriptions: number };

/** Aşama 14: kişinin uygulama cihazları özeti ("Telefonlar"); uygulaması yoksa null. Token dönmez. */
export type AppDeviceSummary = {
  devices: number;
  platform: 'IOS' | 'ANDROID';
  appVersion: string;
  lastSeenAt: string;
  pushStatus: 'ON' | 'OFF' | 'UNSUPPORTED';
  criticalAlerts: boolean;
  dndOverride: boolean;
  pendingCount: number;
  oldestPendingAt: string | null;
};

export type PushSummaryRow = { userId: string; subscriptions: number; lastSeenAt: string | null; app: AppDeviceSummary | null };

/** Telefonda 12 saatten uzun bekleyen kayıt (teknisyene hatırlatma da bu sürede gider). */
export const PENDING_STALE_MS = 12 * 60 * 60 * 1000;

export type EmailStatus = {
  emailEnabled: boolean;
  issues: { id: string; email: string; reason: 'BOUNCE' | 'COMPLAINT' | 'UNSUBSCRIBE'; detail: string; at: string; source: { type: 'customer' } | { type: 'building'; buildingId: string | null } }[];
};

/** Elle e-posta (ekstre, teklif) ve "kendime deneme" cevabı. */
export type SendResult = { id: string | null; status?: MessageStatus; skipReason: string | null; to: string };

export type { MessagingSettings };

export const STATUS_TONE: Record<MessageStatus, 'neutral' | 'brand' | 'success' | 'warning' | 'danger'> = {
  QUEUED: 'warning',
  SENDING: 'brand',
  SENT: 'brand',
  DELIVERED: 'success',
  UNDELIVERED: 'danger',
  SKIPPED: 'neutral',
  FAILED: 'danger',
  CANCELLED: 'neutral',
};

/** Mesajın ilgili kaydına giden adres (kişinin o ekranı görme izni varsa). */
export function refHref(ref: MessageRow['ref'], can: (p: Permission) => boolean): string | null {
  if (!ref) return null;
  switch (ref.type) {
    case 'maintenance':
      return can('maintenance.read') ? `/maintenance/${ref.id}` : null;
    case 'fault':
      return can('fault.read') ? `/faults/${ref.id}` : null;
    case 'quote':
      return can('quote.read') ? `/quotes/${ref.id}` : null;
    case 'work_order':
      return can('workorder.read') ? `/work-orders/${ref.id}` : null;
    case 'customer':
      return can('customer.read') ? `/customers/${ref.id}` : null;
    case 'payment':
      return can('payment.read') ? `/account/payments/${ref.id}` : null;
    case 'elevator':
      return can('elevator.read') ? `/elevators/${ref.id}` : null;
    case 'user':
      return can('user.read') ? `/users/${ref.id}` : null;
    default:
      return null;
  }
}

/** Ekranda gösterilecek alıcı: personel anlık bildiriminde boş döner. */
export const recipientText = (m: Pick<MessageRow, 'channel' | 'to'>) => (!m.to ? '—' : m.channel === 'SMS' || m.channel === 'WHATSAPP' ? formatPhone(m.to) : m.to);
