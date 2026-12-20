import { z } from 'zod';
import { optionalPhoneSchema } from './registry.js';

/**
 * Görüşme notu (20.12.2026, ofis kullanıcı denemesi): müşteri arıza dışı bir şey için arayınca
 * (bakım ne zaman, fatura sorusu, teklif, şikâyet) ofisin düştüğü kısa not. Cari, bina ya da rehberdeki
 * kişiye bağlanabilir; kayıtlı olmayan arayan için yalnız ad/telefon yazılabilir.
 * "Geri dönülecek" işaretli notlar ofisin yapılacaklar listesi olur; geri dönülünce kapanır.
 * Notlar yalnız firma içidir: müşteri portalına, PDF'e, bildirime girmez.
 */
export const CALL_TOPICS = ['MAINTENANCE', 'FAULT', 'BILLING', 'QUOTE', 'COMPLAINT', 'OTHER'] as const;
export type CallTopic = (typeof CALL_TOPICS)[number];

/** Gelen arama / bizim aradığımız. */
export const CALL_DIRECTIONS = ['IN', 'OUT'] as const;
export type CallDirection = (typeof CALL_DIRECTIONS)[number];

export const CALL_NOTE_MAX = 2000;

const uuid = z.uuid().nullish().transform((v) => v ?? null);
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'errors.too_long')
    .nullish()
    .transform((v) => v || null);

export const createCallNoteSchema = z
  .object({
    direction: z.enum(CALL_DIRECTIONS).default('IN'),
    topic: z.enum(CALL_TOPICS).default('OTHER'),
    note: z.string().trim().min(1, 'errors.required').max(CALL_NOTE_MAX, 'errors.too_long'),
    customerId: uuid,
    buildingId: uuid,
    contactId: uuid,
    /** Kayıtlı olmayan arayan ya da kişiye bağlamadan yazılan ad/telefon. */
    callerName: text(120),
    callerPhone: optionalPhoneSchema.transform((v) => v ?? null),
    /** Geri dönülecek mi (ofisin yapılacaklarına düşer). */
    callback: z.boolean().default(false),
  })
  .refine((v) => v.customerId || v.buildingId || v.contactId || v.callerName || v.callerPhone, {
    message: 'errors.call_note_who',
    path: ['callerName'],
  });

export const callNoteListSchema = z.object({
  q: z.string().trim().max(100).optional(),
  /** open: geri dönülecek ve dönülmemiş; all: hepsi. */
  status: z.enum(['open', 'all']).default('all'),
  customerId: z.uuid().optional(),
  contactId: z.uuid().optional(),
  buildingId: z.uuid().optional(),
  topic: z.enum(CALL_TOPICS).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  /** Sayfalama: bu tarihten (createdAt) eski kayıtlar. */
  before: z.iso.datetime({ offset: true }).optional(),
});

/** Geri dönüldü: isteğe bağlı kısa sonuç notu. */
export const callNoteDoneSchema = z.object({
  result: text(500),
});

/** Telefon numarasıyla arayanı bul: rehberdeki kişi, carinin kendi numarası, bina yöneticisi. */
export const callerLookupSchema = z.object({
  phone: z.string().trim().min(3).max(30),
});
