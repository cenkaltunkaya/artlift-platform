import { z } from 'zod';

/**
 * Aşama 14 — mobil uygulama (mimari "Aşama 14 — Mobil uygulama" M.2–M.9). Sunucu, web ve mobil aynı şemaları kullanır.
 * Saf modül: Node'a özgü içe aktarma yok (Metro paketleyici çalıştıramaz).
 */

// ---------- Oturum ----------

/** Oturumun kapanma sebebi. ADMIN / USER_ARCHIVED / ACCOUNT_DELETED telefona "verini sil" sinyalidir (SESSION_WIPE). */
export const SESSION_REVOKE_REASONS = [
  'LOGOUT',
  'PASSWORD_CHANGE',
  'REUSE_DETECTED',
  'ADMIN',
  'USER_ARCHIVED',
  'ACCOUNT_DELETED',
  'MOBILE_ACCESS_OFF',
] as const;
export type SessionRevokeReason = (typeof SESSION_REVOKE_REASONS)[number];
export const SESSION_WIPE_REASONS: readonly SessionRevokeReason[] = [
  'ADMIN',
  'USER_ARCHIVED',
  'ACCOUNT_DELETED',
];
export const isWipeReason = (r: string | null | undefined): boolean =>
  !!r && (SESSION_WIPE_REASONS as readonly string[]).includes(r);

// ---------- Sürüm ----------

const VERSION_RE = /^\d{1,4}(\.\d{1,4}){0,2}$/;
export const isAppVersion = (v: string) => VERSION_RE.test(v);

/** "1.2.0" biçimli sürümleri karşılaştırır (eksik parça 0 sayılır): a<b → -1, eşit → 0, a>b → 1. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const pa = a.split('.').map((x) => Number(x) || 0);
  const pb = b.split('.').map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Uygulama sürümü en düşük desteklenen sürümden eski mi? Sürüm yoksa veya biçimsizse eski sayılır. */
export const isOutdatedApp = (version: string | null | undefined, minVersion: string) =>
  !version || !isAppVersion(version) || compareVersions(version, minVersion) < 0;

// ---------- Cihaz kaydı (M.5) ----------

export const MOBILE_PLATFORMS = ['IOS', 'ANDROID'] as const;
export type MobilePlatform = (typeof MOBILE_PLATFORMS)[number];
/** GRANTED: izin verildi ve token var; UNSUPPORTED: Google servisi olmayan Android (token alınamadı). */
export const MOBILE_PUSH_STATUSES = ['GRANTED', 'DENIED', 'NOT_ASKED', 'UNSUPPORTED'] as const;
export type MobilePushStatus = (typeof MOBILE_PUSH_STATUSES)[number];

/** `PUT /mobile/devices/:installationId` gövdesi: kayıt ve nabız (açılışta, izin değişince, her bağlantıda). */
export const mobileDeviceSchema = z.object({
  platform: z.enum(MOBILE_PLATFORMS),
  appVersion: z.string().trim().regex(VERSION_RE, 'errors.invalid'),
  osVersion: z.string().trim().max(40).default(''),
  model: z.string().trim().max(80).default(''),
  /** Expo push token (ExponentPushToken[...]); izin yoksa boş. */
  pushToken: z.string().trim().max(300).nullish(),
  /** FCM/APNs yerel token (sağlayıcı değişirse kullanılır). */
  nativeToken: z.string().trim().max(400).nullish(),
  pushStatus: z.enum(MOBILE_PUSH_STATUSES),
  /** iOS kritik uyarı izni verildi mi. */
  criticalAlerts: z.boolean().default(false),
  /** Android "Acil arızalar" kanalı rahatsız etme modunu aşabiliyor mu. */
  dndOverride: z.boolean().default(false),
  /** Telefondaki gönderilmemiş kayıt sayısı ve en eskisinin zamanı (ofis "Telefonlar" listesi). */
  pendingCount: z.number().int().min(0).max(100_000).default(0),
  oldestPendingAt: z.iso.datetime({ offset: true }).nullish(),
});
export type MobileDeviceInput = z.output<typeof mobileDeviceSchema>;
export const installationIdSchema = z.uuid();

// ---------- İşlenemeyen saha kayıtları (M.4) ----------

export const FIELD_UNPROCESSED_ACTIONS = [
  'MAINTENANCE_START',
  'MAINTENANCE_COMPLETE',
  'FAULT_ARRIVE',
  'FAULT_COMPLETE',
  'FAULT_PART_REQUEST',
  'WORK_ORDER_ENTRY',
  'INSPECTION_RECORD',
  'PAYMENT_FIELD',
  'ATTENDANCE',
  'EXPENSE',
  'ASSET_SIGNATURE',
  'OTHER',
] as const;
export type FieldUnprocessedAction = (typeof FIELD_UNPROCESSED_ACTIONS)[number];
export const FIELD_UNPROCESSED_STATUSES = ['OPEN', 'LINKED', 'CLOSED'] as const;
export type FieldUnprocessedStatus = (typeof FIELD_UNPROCESSED_STATUSES)[number];
/** "Kayda bağla"da seçilebilen hedef türleri. */
export const FIELD_UNPROCESSED_TARGETS = [
  'MAINTENANCE',
  'FAULT',
  'WORK_ORDER',
  'INSPECTION',
  'PAYMENT',
  'ATTENDANCE',
  'EXPENSE',
  'ASSET_ASSIGNMENT',
] as const;
export type FieldUnprocessedTarget = (typeof FIELD_UNPROCESSED_TARGETS)[number];
export const FIELD_UNPROCESSED_MAX_FILES = 10;

/**
 * `POST /field/unprocessed` çok parçalıdır: "data" (bu şemanın JSON'u) + en fazla 10 "files" (fotoğraf/imza).
 * `payload` gönderilemeyen isteğin gövdesidir (ham JSON; sunucu 256 KB'tan büyüğünü kabul etmez).
 */
export const fieldUnprocessedSchema = z.object({
  clientId: z.uuid(),
  action: z.enum(FIELD_UNPROCESSED_ACTIONS),
  method: z.enum(['POST', 'PUT', 'PATCH']),
  path: z
    .string()
    .trim()
    .min(2)
    .max(300)
    .regex(/^\/[A-Za-z0-9/_.\-]*$/, 'errors.invalid'),
  payload: z.unknown().default(null),
  errorStatus: z.number().int().min(400).max(599),
  errorCode: z
    .string()
    .trim()
    .max(80)
    .regex(/^[A-Z0-9_]*$/, 'errors.invalid')
    .default(''),
  occurredAt: z.iso.datetime({ offset: true }),
  installationId: z.uuid().optional(),
});
export type FieldUnprocessedInput = z.output<typeof fieldUnprocessedSchema>;

export const fieldUnprocessedListSchema = z.object({
  /** "1": yalnız kişinin kendi kayıtları (telefondaki "Bekleyen gönderimler" ekranı). */
  mine: z.enum(['1', 'true', '0', 'false']).optional(),
  status: z.enum([...FIELD_UNPROCESSED_STATUSES, 'ALL']).default('ALL'),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const note = z.string().trim().max(1000, 'errors.too_long');
export const fieldUnprocessedLinkSchema = z.object({
  targetType: z.enum(FIELD_UNPROCESSED_TARGETS),
  targetId: z.uuid(),
  note: note.default(''),
});
export const fieldUnprocessedCloseSchema = z.object({
  note: z
    .string('errors.reason_required')
    .trim()
    .min(3, 'errors.reason_required')
    .max(1000, 'errors.too_long'),
});

// ---------- Hesap silme (M.6) ----------

export const ACCOUNT_DELETION_MODES = ['ANONYMIZE', 'REQUEST'] as const;
export type AccountDeletionMode = (typeof ACCOUNT_DELETION_MODES)[number];
export const ACCOUNT_DELETION_WARNINGS = ['LAST_MANAGER', 'REQUEST_OPEN'] as const;
export type AccountDeletionWarning = (typeof ACCOUNT_DELETION_WARNINGS)[number];
export const ACCOUNT_DELETION_STATUSES = ['OPEN', 'DONE', 'REJECTED'] as const;

export const deleteAccountSchema = z.object({
  password: z.string().min(1, 'errors.required').max(200),
  /** İki adımlı doğrulama açıksa 6 haneli kod. */
  totp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'errors.invalid_code')
    .optional(),
  source: z.enum(['APP', 'WEB']).default('APP'),
});
export const accountDeletionListSchema = z.object({
  status: z.enum([...ACCOUNT_DELETION_STATUSES, 'ALL']).default('OPEN'),
});
export const accountDeletionResolveSchema = z.object({
  status: z.enum(['DONE', 'REJECTED']),
  note: z.string().trim().max(500, 'errors.too_long').default(''),
});

/** Anonimleştirilmiş kişinin telefon alanı: biçim dışı ve tekil (numara serbest kalır). */
export const deletedPhone = (userId: string) => `deleted:${userId}`;
