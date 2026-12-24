import { z } from 'zod';
import { LOCALES } from './locales.js';
import { normalizePhone } from './phone.js';
import { ALL_PERMISSIONS, ROLE_SIDES, SCOPE_TYPES } from './permissions.js';

/** Hata mesajları çeviri anahtarıdır (errors.*), istemci kullanıcının dilinde gösterir. */
export const phoneSchema = z
  .string()
  .min(1, 'errors.required')
  .transform((v, ctx) => {
    const p = normalizePhone(v);
    if (!p) {
      ctx.addIssue({ code: 'custom', message: 'errors.invalid_phone' });
      return z.NEVER;
    }
    return p;
  });

export const passwordSchema = z
  .string()
  .min(8, 'errors.password_min')
  .max(128, 'errors.password_max')
  .regex(/[A-Za-zÇĞİÖŞÜçğıöşü]/, 'errors.password_letter')
  .regex(/\d/, 'errors.password_digit');

const optionalEmail = z
  .union([z.literal(''), z.email('errors.invalid_email')])
  .nullish()
  .transform((v) => (v ? v.toLowerCase() : v === undefined ? undefined : null));

export const loginSchema = z.object({
  phone: phoneSchema,
  password: z.string().min(1, 'errors.required'),
  /** 6 haneli doğrulama kodu ya da (guvenlik-18) 10 haneli tek kullanımlık yedek kod. */
  totp: z
    .string()
    .transform((v) => v.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(/^(\d{6}|\d{10})$/, 'errors.code_format'))
    .optional(),
});
export type LoginInput = z.input<typeof loginSchema>;

export const passwordResetRequestSchema = z.object({ phone: phoneSchema });
export const passwordResetConfirmSchema = z.object({
  phone: phoneSchema,
  code: z.string().regex(/^\d{6}$/, 'errors.code_format'),
  newPassword: passwordSchema,
});
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'errors.required'),
  newPassword: passwordSchema,
});

export const roleAssignmentSchema = z.object({
  roleId: z.uuid(),
  /** Boşsa sunucu belirler: hazır Teknisyen rolü ASSIGNED (Aşama 14), diğerleri TENANT. */
  scopeType: z.enum(SCOPE_TYPES).optional(),
  scopeId: z.uuid().nullable().default(null),
});

export const permissionOverrideSchema = z.object({
  permission: z.enum(ALL_PERMISSIONS as [string, ...string[]]),
  effect: z.enum(['GRANT', 'REVOKE']),
});

const nameSchema = z.string().trim().min(1, 'errors.required').max(80, 'errors.too_long');

const userFields = {
  firstName: nameSchema,
  lastName: nameSchema,
  phone: phoneSchema,
  email: optionalEmail,
  locale: z.enum(LOCALES),
  roleAssignments: z.array(roleAssignmentSchema).min(1, 'errors.role_required'),
  permissionOverrides: z.array(permissionOverrideSchema),
};

export const createUserSchema = z.object({
  ...userFields,
  locale: userFields.locale.default('tr'),
  permissionOverrides: userFields.permissionOverrides.default([]),
});
export type CreateUserInput = z.input<typeof createUserSchema>;

/** Güncelleme: gönderilmeyen alan değişmez (varsayılan değer uygulanmaz). */
export const updateUserSchema = z.object(userFields).partial().extend({ version: z.number().int() });
export type UpdateUserInput = z.input<typeof updateUserSchema>;

export const updateProfileSchema = z.object({
  firstName: nameSchema.optional(),
  lastName: nameSchema.optional(),
  email: optionalEmail,
  locale: z.enum(LOCALES).optional(),
  /**
   * Güvenlik incelemesi (22.12.2026): e-posta değişirken mevcut şifre istenir. Açık kalmış bir oturumu ele geçiren biri
   * e-postayı kendi adresine çevirip "e-postayla sıfırla" ile şifreyi değiştiremesin.
   */
  currentPassword: z.string().max(200).optional(),
});

export const roleSchema = z.object({
  name: z.string().trim().min(1, 'errors.required').max(60, 'errors.too_long'),
  description: z.string().trim().max(300, 'errors.too_long').optional().default(''),
  side: z.enum(ROLE_SIDES),
  webAccess: z.boolean().default(true),
  mobileAccess: z.boolean().default(true),
  permissions: z.array(z.enum(ALL_PERMISSIONS as [string, ...string[]])).default([]),
});
export type RoleInput = z.input<typeof roleSchema>;

export const tenantSettingsSchema = z.object({
  companyName: z.string().trim().min(1, 'errors.required').max(120),
  phone: z.string().trim().max(30).optional().default(''),
  /** Ar-Ge tur 7: gece / nöbet hattı. Mesai dışında portaldaki "Firmayı ara" bunu arar; boşsa firma telefonu. */
  nightPhone: z.string().trim().max(30).optional().default(''),
  email: z.union([z.literal(''), z.email('errors.invalid_email')]).optional().default(''),
  address: z.string().trim().max(300).optional().default(''),
  taxOffice: z.string().trim().max(80).optional().default(''),
  taxNumber: z.string().trim().max(20).optional().default(''),
  primaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'errors.invalid_color')
    .default('#3E6CBD'),
  defaultLocale: z.enum(LOCALES).default('tr'),
  twoFactorRequiredRoleIds: z.array(z.uuid()).default([]),
  /**
   * Denetim 24.12.2026, guvenlik-02: portala kayıtta yazılan numaraya SMS kodu gönderilir; kod girilmeden başvuru
   * oluşmaz. Kayıt başına 1 SMS maliyeti olduğu için varsayılan KAPALI; firma sahibi Ayarlar > Güvenlik'ten açar.
   */
  portalRegisterPhoneCode: z.boolean().default(false),
  /**
   * Denetim 24.12.2026, guvenlik-07: kişisel veri saklama süreleri (ay). 0 = süresiz (varsayılan; avukatla süre
   * belirlenene kadar hiçbir kayıt maskelenmez). Oturum: bitmiş oturumun cihaz bilgisi ve internet adresi boşaltılır.
   * Mesaj: eski mesajın metni ve alıcı numarası/adresi maskelenir. Satırlar silinmez.
   */
  /**
   * Denetim 24.12.2026, urun-27: Liftdesk aktarım araçları (Sözleşmeler > "Liftdesk'ten oluştur") ekranda görünsün mü.
   * Veriler elle girileceği için varsayılan KAPALI; düğme yanlışlıkla toplu kayıt açmasın. Uçlar ve sayfa yerinde durur.
   */
  showLiftdeskTools: z.boolean().default(false),
  retentionSessionMonths: z.number().int().min(0).max(120).default(0),
  retentionMessageMonths: z.number().int().min(0).max(120).default(0),
  /** mimari-11: OKUNMUŞ zil bildirimleri bu kadar ay sonra silinir. 0 = süresiz (varsayılan). */
  retentionNotificationMonths: z.number().int().min(0).max(120).default(0),
});
export type TenantSettings = z.output<typeof tenantSettingsSchema>;

export const listQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum(['ACTIVE', 'PENDING', 'INACTIVE', 'ALL']).default('ACTIVE'),
});

export const totpEnableSchema = z.object({ code: z.string().regex(/^\d{6}$/, 'errors.code_format') });
/**
 * Güvenlik incelemesi madde 15 (23.12.2026): iki adımlı doğrulamayı kapatmak için mevcut şifre VE doğrulama
 * uygulamasındaki geçerli 6 haneli kod. Yalnız şifreyi öğrenip açık oturuma erişen kişi kapatamaz.
 * (Yedek/kurtarma kodu sistemi henüz yok; olursa buraya eklenir.)
 */
export const totpDisableSchema = z.object({
  password: z.string().min(1, 'errors.required'),
  code: z.string().regex(/^\d{6}$/, 'errors.code_format'),
});
/** guvenlik-18 (24.12.2026): yedek kod sayısı ve uzunluğu (rakam). */
export const TOTP_RECOVERY_CODE_COUNT = 10;
export const TOTP_RECOVERY_CODE_LENGTH = 10;
/** Yedek kodları (yeniden) üretmek ve yetkilinin başkasının iki adımlı doğrulamasını sıfırlaması: kişinin kendi şifresiyle. */
export const reauthSchema = z.object({
  password: z.string().min(1, 'errors.required').max(200),
  totp: z
    .string()
    .regex(/^\d{6}$/, 'errors.code_format')
    .optional(),
});
