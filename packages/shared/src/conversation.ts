import { z } from 'zod';

/**
 * 22.12.2026 (Cenk): müşteri mesajları. Müşteri tarafı kişi (yönetici, görevli, sakin) bir konu açar ve alıcı seçer:
 * Yönetim (firma yetkilileri), İdari işler / muhasebe (ofis), Teknik / usta (binasına bakan teknisyenlerden biri).
 * Personel panelde "Müşteri mesajları" gelen kutusundan yanıtlar, atar, "Çözüldü" işaretler. İç not müşteriye gitmez.
 * Ek dosya/fotoğraf ilk sürümde yok.
 */
export const CONVERSATION_RECIPIENTS = ['MANAGEMENT', 'OFFICE', 'TECHNICIAN'] as const;
export type ConversationRecipient = (typeof CONVERSATION_RECIPIENTS)[number];

export const CONVERSATION_STATUSES = ['OPEN', 'RESOLVED'] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

/** Gelen kutusu süzgeçleri: atanmamış (açık), bana atanan (açık), açık, çözüldü, tümü. */
export const CONVERSATION_FILTERS = ['unassigned', 'mine', 'open', 'resolved', 'all'] as const;
export type ConversationFilter = (typeof CONVERSATION_FILTERS)[number];

const text = (max: number) => z.string().trim().min(1, 'errors.required').max(max, 'errors.too_long');

export const createConversationSchema = z
  .object({
    subject: text(120),
    body: text(2000),
    recipient: z.enum(CONVERSATION_RECIPIENTS),
    technicianId: z.uuid().optional(),
    buildingId: z.uuid().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.recipient === 'TECHNICIAN' && !v.technicianId) ctx.addIssue({ code: 'custom', path: ['technicianId'], message: 'errors.required' });
  });
export type CreateConversationInput = z.output<typeof createConversationSchema>;

export const conversationMessageSchema = z.object({
  body: text(2000),
  /** Yalnız personel: iç not (müşteri görmez, bildirim gitmez). */
  internal: z.boolean().default(false),
});

export const conversationListSchema = z.object({
  filter: z.enum(CONVERSATION_FILTERS).default('open'),
  customerId: z.uuid().optional(),
  q: z.string().trim().max(80).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type ConversationListQuery = z.output<typeof conversationListSchema>;

export const assignConversationSchema = z.object({ assigneeId: z.uuid().nullable() });
