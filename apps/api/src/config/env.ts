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
