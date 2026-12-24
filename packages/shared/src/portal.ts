import { z } from 'zod';
import { passwordSchema, phoneSchema } from './schemas.js';

/**
 * Müşteri portalı (Aşama 5). Müşteri tarafı roller binaya (BUILDING) veya cariye (CUSTOMER) bağlanır;
 * yalnızca portal ekranlarını görür.
 */
export const CUSTOMER_ROLE_KEYS = ['building_manager', 'building_staff', 'resident'] as const;
export type CustomerRoleKey = (typeof CUSTOMER_ROLE_KEYS)[number];

/** KVKK aydınlatma metni sürümü: metin değişince artırılır, kayıtta onaylanan sürüm saklanır. */
export const KVKK_VERSION = '2026-12-09';

export const registerSchema = z.object({
  /** Davet kodu (ör. K7M2Q9XA) veya asansör QR kodu (AL-00012). */
  code: z.string().trim().min(4, 'errors.required').max(40),
  /** Yalnızca asansör QR'ı ile kayıtta: kişinin seçtiği rol. Davet kodunda rol koddan gelir. */
  roleKey: z.enum(CUSTOMER_ROLE_KEYS).optional(),
  firstName: z.string().trim().min(1, 'errors.required').max(60, 'errors.too_long'),
  lastName: z.string().trim().min(1, 'errors.required').max(60, 'errors.too_long'),
  phone: phoneSchema,
  email: z.union([z.literal(''), z.email('errors.invalid_email')]).optional().transform((v) => (v ? v.toLowerCase() : null)),
  password: passwordSchema,
  kvkk: z.literal(true, 'errors.kvkk_required'),
  /** guvenlik-02: firma ayarı açıksa zorunlu; numaraya SMS ile gelen 6 haneli kod. */
  smsCode: z.string().trim().regex(/^\d{6}$/, 'errors.invalid_code').optional(),
});

/** guvenlik-02: kayıt öncesi numaraya doğrulama kodu isteği. */
export const registerCodeRequestSchema = z.object({
  code: z.string().trim().min(4, 'errors.required').max(40),
  phone: phoneSchema,
});

export const INVITE_SCOPES = ['BUILDING', 'CUSTOMER'] as const;
export const createInviteSchema = z
  .object({
    scopeType: z.enum(INVITE_SCOPES),
    scopeId: z.uuid(),
    roleKey: z.enum(CUSTOMER_ROLE_KEYS),
    validDays: z.coerce.number().int().min(1).max(365).default(30),
    maxUses: z.coerce.number().int().min(1).max(500).nullish(),
  })
  // Cari düzeyinde davet yalnızca yönetici içindir (sakin/görevli tek binaya bağlanır).
  .refine((v) => v.scopeType === 'BUILDING' || v.roleKey === 'building_manager', { message: 'errors.invite_customer_manager_only', path: ['roleKey'] });

/** Rehber kişisini portala ekleme (20.12.2026): ofis ekler, onay beklemez; görevli yalnız tek binaya. */
export const PORTAL_ADD_ROLE_KEYS = ['building_manager', 'building_staff'] as const;
export const portalAddSchema = z
  .object({
    scopeType: z.enum(INVITE_SCOPES),
    scopeId: z.uuid(),
    roleKey: z.enum(PORTAL_ADD_ROLE_KEYS),
  })
  .refine((v) => v.scopeType === 'BUILDING' || v.roleKey === 'building_manager', { message: 'errors.invite_customer_manager_only', path: ['roleKey'] });

/** Mahsur kalmada açıklama zorunlu değildir: panikteki kişi tek dokunuşla gönderebilsin (kullanıcı denemesi 18.12). */
export const portalFaultSchema = z
  .object({
    elevatorId: z.uuid(),
    description: z.string().trim().max(1000, 'errors.too_long').default(''),
    trapped: z.boolean().default(false),
    /**
     * Saha taraması 19.12 (hata 13): "Asansör şu an çalışıyor mu?" Mahsur kalmada sorulmaz (her zaman çalışmıyor).
     * Hayır → asansör "Çalışmıyor" olur; Evet → asansörün durumu değişmez. Web formu her zaman sorar; soruyu
     * göndermeyen eski istemcide önceki davranış sürer (çalışmıyor sayılır).
     */
    working: z.boolean().optional(),
  })
  .refine((v) => v.trapped || v.description.length >= 3, { message: 'errors.required', path: ['description'] });

export const rejectSchema = z.object({ reason: z.string().trim().max(300, 'errors.too_long').default('') });

/** Davet kodu: karışmayan harf/rakamlar (0/O, 1/I yok). */
export const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
