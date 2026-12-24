import { z } from 'zod';
import { CUSTOMER_ROLE_KEYS } from './portal.js';

/**
 * 22.12.2026 (Cenk): panelden müşterilere duyuru. Müşteri tarafı kişilere (yönetici, görevli, sakin) uygulama
 * bildirimi + portal zili; isteğe bağlı SMS (ücretli, varsayılan kapalı). Önem seviyesi bildirimin rengini ve aciliyetini
 * belirler: kritik = kırmızı (sessiz saati aşar, kapatılamaz), acil = turuncu, önemli = mavi.
 */
export const ANNOUNCEMENT_LEVELS = ['CRITICAL', 'URGENT', 'IMPORTANT'] as const;
export type AnnouncementLevel = (typeof ANNOUNCEMENT_LEVELS)[number];

/** Seviye → zil bildirim türü (kategori, aciliyet ve renk türden çıkar). */
export const ANNOUNCEMENT_NOTIFICATION_TYPES = {
  CRITICAL: 'portal.announcement_critical',
  URGENT: 'portal.announcement_urgent',
  IMPORTANT: 'portal.announcement_important',
} as const satisfies Record<AnnouncementLevel, string>;

/** Hedef: hepsi / seçilenler (cari, bina, kişi) / ilçe(ler); müşteri rolü süzgeci her kipte uygulanır (boş = tüm roller). */
export const ANNOUNCEMENT_TARGET_MODES = ['ALL', 'SELECTED', 'DISTRICT'] as const;
export type AnnouncementTargetMode = (typeof ANNOUNCEMENT_TARGET_MODES)[number];

export const announcementTargetSchema = z
  .object({
    mode: z.enum(ANNOUNCEMENT_TARGET_MODES),
    customerIds: z.array(z.uuid()).max(500).default([]),
    buildingIds: z.array(z.uuid()).max(500).default([]),
    userIds: z.array(z.uuid()).max(500).default([]),
    districts: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
    roleKeys: z.array(z.enum(CUSTOMER_ROLE_KEYS)).max(3).default([]),
  })
  .superRefine((t, ctx) => {
    if (t.mode === 'SELECTED' && !t.customerIds.length && !t.buildingIds.length && !t.userIds.length)
      ctx.addIssue({ code: 'custom', path: ['customerIds'], message: 'errors.announcement_target_empty' });
    if (t.mode === 'DISTRICT' && !t.districts.length) ctx.addIssue({ code: 'custom', path: ['districts'], message: 'errors.announcement_target_empty' });
  });
export type AnnouncementTarget = z.output<typeof announcementTargetSchema>;

export const announcementPreviewSchema = z.object({ target: announcementTargetSchema, sms: z.boolean().default(false) });

export const createAnnouncementSchema = z.object({
  title: z.string().trim().min(1, 'errors.required').max(80, 'errors.too_long'),
  body: z.string().trim().min(1, 'errors.required').max(1000, 'errors.too_long'),
  level: z.enum(ANNOUNCEMENT_LEVELS),
  target: announcementTargetSchema,
  /** SMS ücretlidir; varsayılan kapalı. Uygulama bildirimi ve portal zili her zaman. */
  sms: z.boolean().default(false),
});
export type CreateAnnouncementInput = z.output<typeof createAnnouncementSchema>;

/** Denetim 24.12.2026 (backend-saha-16): duyuruyu geri çekme (gerekçe isteğe bağlı). */
export const withdrawAnnouncementSchema = z.object({ reason: z.string().trim().max(300, 'errors.too_long').default('') });

export const announcementTargetSearchSchema = z.object({ q: z.string().trim().max(80).default('') });
