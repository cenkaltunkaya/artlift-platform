import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  APP_DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().default(4000),
  DEFAULT_TENANT_SLUG: z.string().default('artlift'),
  JWT_SECRET: z.string().min(32),
  ENCRYPTION_KEY: z.string().min(32),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  WEB_ORIGINS: z.string().default('http://localhost:3000'),
  STORAGE_DIR: z.string().default('./storage'),
  SMS_PROVIDER: z.enum(['console', 'verimor']).default('console'),
  /** Verimor API bilgileri (yalnızca SMS_PROVIDER=verimor iken; repoya girmez). */
  VERIMOR_USERNAME: z.string().optional(),
  VERIMOR_PASSWORD: z.string().optional(),
  /** Onaylı SMS başlığı (ör. ARTLIFT) */
  VERIMOR_SOURCE_ADDR: z.string().optional(),
  /**
   * Online ödeme sağlayıcısı (Aşama 10): fake (geliştirme/test; para çekilmez) veya iyzico. Anahtarlar repoya ve
   * firma ayarlarına yazılmaz; yalnızca sunucu ortam değişkeni. Deneme (sandbox) ve canlı anahtarlar ayrıdır.
   */
  PAYMENT_PROVIDER: z.enum(['fake', 'iyzico']).default('fake'),
  IYZICO_SANDBOX_API_KEY: z.string().optional(),
  IYZICO_SANDBOX_SECRET_KEY: z.string().optional(),
  IYZICO_LIVE_API_KEY: z.string().optional(),
  IYZICO_LIVE_SECRET_KEY: z.string().optional(),
  /** Boşsa moda göre: https://sandbox-api.iyzipay.com / https://api.iyzipay.com */
  IYZICO_BASE_URL: z.string().optional(),
  /** Ödeme dönüş adresinin kökü (boşsa firmanın panel adresi); ör. https://panel.artlift.com.tr */
  PUBLIC_API_ORIGIN: z.string().optional(),
  /**
   * Aşama 11 — e-posta: none (kapalı; e-postalar "sağlayıcı ayarlı değil" diye atlanır), fake (test), smtp, brevo (HTTP servis).
   * Anahtarlar repoya girmez; yalnızca sunucu ortam değişkeni.
   */
  EMAIL_PROVIDER: z.enum(['none', 'fake', 'smtp', 'brevo']).default('none'),
  /** Gönderen adres (ör. bildirim@artlift.com.tr); görünen ad firma adıdır. */
  EMAIL_FROM: z.string().default(''),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  BREVO_API_KEY: z.string().optional(),
  /** E-posta servisinin geri bildirim (hatalı adres/şikâyet) adresindeki gizli anahtar: /public/email-events/<anahtar> */
  EMAIL_WEBHOOK_SECRET: z.string().optional(),
  /** Anlık bildirim: boşsa VAPID anahtarları varsa webpush, yoksa kapalı; testte fake. */
  PUSH_PROVIDER: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['none', 'fake', 'webpush']).optional()),
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:bildirim@artlift.com.tr'),
  /** Giden kutusu işçisi: kaç saniyede bir bakar (canlıda 5). */
  MESSAGE_WORKER_INTERVAL_SECONDS: z.coerce.number().int().min(1).max(300).default(5),
  /**
   * Aşama 14 — mobil uygulama bildirimi: expo (Expo Push Service), fake (test) veya none (kapalı; "sağlayıcı ayarlı
   * değil" diye atlanır). EXPO_ACCESS_TOKEN gizlidir (Expo "push güvenliği" açıkken gerekir); repoya girmez.
   */
  MOBILE_PUSH_PROVIDER: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['none', 'fake', 'expo']).default('none')),
  EXPO_ACCESS_TOKEN: z.string().optional(),
  /** Desteklenen en eski uygulama sürümü: daha eskisi 426 APP_UPDATE_REQUIRED alır (bekleyen kayıt gönderimi hariç). */
  MOBILE_MIN_VERSION: z.string().regex(/^\d{1,4}(\.\d{1,4}){0,2}$/).default('1.0.0'),
  MOBILE_LATEST_VERSION: z.string().regex(/^\d{1,4}(\.\d{1,4}){0,2}$/).default('1.0.0'),
  MOBILE_IOS_STORE_URL: z.string().default(''),
  MOBILE_ANDROID_STORE_URL: z.string().default(''),
  /**
   * 24.12.2026 denetim (mobil-15): telefon oturumu kullanıldıkça uzar (her yenilemede bitiş = şimdi + 30 gün; 30 gün hiç
   * kullanılmayan telefon yine düşer). Varsayılan KAPALI: oturum girişten tam 30 gün sonra kapanır (mevcut kural).
   * Yalnız mobil istemciyi etkiler; web çerez oturumu değişmez. Güvenlik kararı proje sahibindedir.
   */
  MOBILE_SESSION_SLIDING: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /**
   * Aşama 15 — yedekler ve tek tuşla geri dönüş. Sunucudaki betikler durum dosyalarını BACKUP_STATE_DIR'e yazar (API salt
   * okur); API geri dönüş isteğini BACKUP_REQUEST_DIR'e imzalı bırakır. İmza anahtarı yoksa geri dönüş kapalıdır.
   * Yedek tüm sunucuyu kapsar: "Yedekler" yalnız BACKUP_TENANT_SLUG firmasında (boşsa DEFAULT_TENANT_SLUG) açılır.
   */
  BACKUP_STATE_DIR: z.string().default('./backup-state'),
  BACKUP_REQUEST_DIR: z.string().default('./backup-requests'),
  BACKUP_REQUEST_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(32).optional()),
  BACKUP_TENANT_SLUG: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  /**
   * 20.12.2026 "Kullanıcı gözüyle bak": yalnız kurucu (ana firmada yetkili + bu telefon). Boşsa ilk yetkilinin
   * kurulum telefonu (SEED_OWNER_PHONE) kullanılır; ikisi de boşsa özellik kimseye açılmaz.
   */
  FOUNDER_PHONE: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  SEED_OWNER_PHONE: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
})
  .refine((e) => e.SMS_PROVIDER !== 'verimor' || (e.VERIMOR_USERNAME && e.VERIMOR_PASSWORD && e.VERIMOR_SOURCE_ADDR), {
    message: 'Verimor için VERIMOR_USERNAME, VERIMOR_PASSWORD ve VERIMOR_SOURCE_ADDR gerekli',
    path: ['VERIMOR_USERNAME'],
  });

export type Env = z.infer<typeof schema>;
export const ENV = Symbol('ENV');

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Ortam değişkenleri hatalı veya eksik: ${fields}`);
  }
  return parsed.data;
}
