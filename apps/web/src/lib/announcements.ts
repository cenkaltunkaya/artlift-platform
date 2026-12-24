import type { AnnouncementLevel, AnnouncementTarget } from '@artlift/shared';

/** 22.12.2026: duyuru yanıtları (panel ve portal). */
export type AnnouncementRow = {
  id: string;
  title: string;
  body: string;
  level: AnnouncementLevel;
  target: AnnouncementTarget;
  sms: boolean;
  recipientCount: number;
  readCount: number;
  smsCount: number;
  createdAt: string;
  createdBy: string;
  /** Denetim 24.12.2026 (backend-saha-16): geri çekildiyse an. */
  withdrawnAt?: string | null;
};
export type AnnouncementDetail = AnnouncementRow & {
  withdrawReason?: string;
  /** Bildirimi henüz yazılmamış alıcı sayısı (gönderim sürüyor). */
  pending?: number;
  recipients: { userId: string; name: string; phone: string; roleKey: string | null; customer: { id: string; name: string } | null; building: { id: string; name: string } | null; readAt: string | null }[];
};
export type AnnouncementPreview = {
  recipients: number;
  byRole: Record<string, number>;
  app: { users: number; pushOn: number };
  sms: { enabled: boolean; recipients: number; segmentsEach: number; segments: number };
};
export type AnnouncementTargets = {
  districts: { name: string; buildings: number }[];
  customers: { id: string; name: string }[];
  buildings: { id: string; name: string; district: string | null; customer: string }[];
  users: { id: string; name: string; phone: string }[];
};
/** Müşterinin gördüğü duyuru. */
export type MyAnnouncement = { id: string; title: string; body: string; level: AnnouncementLevel; createdAt: string; readAt: string | null };

/** Seviye rengi: kritik kırmızı, acil turuncu, önemli mavi (durum renkleri kuralı; firma renginden bağımsız). */
export const LEVEL_TONE: Record<AnnouncementLevel, 'danger' | 'warning' | 'brand'> = { CRITICAL: 'danger', URGENT: 'warning', IMPORTANT: 'brand' };
export const LEVEL_CARD: Record<AnnouncementLevel, string> = {
  CRITICAL: 'border-danger/40 bg-danger-soft/60 border-s-4 border-s-danger',
  URGENT: 'border-warning/40 bg-warning-soft/60 border-s-4 border-s-warning',
  IMPORTANT: 'border-info/30 bg-info-soft/60 border-s-4 border-s-info',
};
export const LEVEL_TEXT: Record<AnnouncementLevel, string> = { CRITICAL: 'text-danger', URGENT: 'text-warning', IMPORTANT: 'text-info' };
