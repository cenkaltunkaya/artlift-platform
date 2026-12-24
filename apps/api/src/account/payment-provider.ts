import { createHmac, randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { OnlinePaymentMode } from '@artlift/shared';
import type { Env } from '../config/env.js';

/**
 * Online ödeme sağlayıcısı (Aşama 10). Yalnızca sağlayıcının barındırdığı ödeme sayfası/formu kullanılır: kart verisi
 * sunucumuza hiç gelmez ve saklanmaz. Ödeme sonucu, geri dönüşten sonra sunucudan sağlayıcıya yapılan sorguyla doğrulanır.
 */
export interface CheckoutInput {
  conversationId: string;
  /** "1000.00" */
  amount: string;
  currency: 'TRY';
  basketId: string;
  callbackUrl: string;
  locale: string;
  buyer: { id: string; name: string; surname: string; phone: string; email: string; ip: string; city: string; address: string };
  itemName: string;
}
export interface CheckoutSession {
  token: string;
  /** Sağlayıcının ödeme sayfası (yönlendirme) */
  paymentPageUrl: string | null;
  /** Sayfaya gömülecek form betiği (iyzico checkoutFormContent) */
  checkoutFormContent: string | null;
}
export interface CheckoutResult {
  /** Sağlayıcı ödemeyi başarılı saydı mı (status + paymentStatus + imza) */
  success: boolean;
  conversationId: string | null;
  token: string | null;
  paidPrice: string | null;
  providerPaymentId: string | null;
  errorCode: string | null;
  /** Kart verisi içermeyen özet (kayıt için) */
  summary: Record<string, unknown>;
}
/**
 * Bekleyen ödemenin sorgu sonucu (geri dönüş gelmeyen girişimler için arka plan işi sorar).
 * SUCCESS: para çekildi. FAILURE: sağlayıcı açıkça red bildirdi (müşteri aynı formda yeniden deneyebilir).
 * PENDING: ödeme henüz tamamlanmadı ya da durum belli değil.
 */
export type PaymentQueryState = 'SUCCESS' | 'FAILURE' | 'PENDING';
export interface PaymentQueryResult extends CheckoutResult {
  state: PaymentQueryState;
}
export interface PaymentProvider {
  readonly name: 'IYZICO' | 'FAKE';
  initialize(input: CheckoutInput): Promise<CheckoutSession>;
  /** Geri dönüşten sonra sonuç doğrulaması (geri dönüş = müşteri formu bitirdi; başarılı değilse başarısızdır). */
  retrieve(token: string, conversationId: string, locale: string): Promise<CheckoutResult>;
  /**
   * Geri dönüş gelmeden durum sorgusu. `retrieve`'den farkı: tamamlanmamış ödeme "başarısız" değil PENDING döner;
   * çağıran, form süresi dolmadan girişimi kapatmaz. Ağ/sağlayıcı hatasında fırlatır (çağıran sonra yeniden dener).
   */
  query(token: string, conversationId: string, locale: string): Promise<PaymentQueryResult>;
}

export interface PaymentGateway {
  readonly provider: 'fake' | 'iyzico';
  /** Moda göre sağlayıcı; anahtar tanımlı değilse null. */
  get(mode: OnlinePaymentMode): PaymentProvider | null;
  /** Ayar ekranı için: anahtar tanımlı mı, son 4 hane (anahtarın kendisi asla dönmez). */
  keyInfo(mode: OnlinePaymentMode): { configured: boolean; apiKeyLast4: string | null };
}
export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

/** Para metnini iyzico biçimine çevirir ("1000.00" → "1000.0", "12.50" → "12.5"). */
export const iyziPrice = (v: string) => {
  const [i, f = ''] = v.split('.');
  const frac = f.replace(/0+$/, '');
  return `${i}.${frac || '0'}`;
};

/** IYZWSv2 imzası: HMAC-SHA256(gizli anahtar, rastgele anahtar + uri yolu + istek gövdesi), base64 başlık. */
export function iyzicoAuthHeaders(apiKey: string, secretKey: string, uriPath: string, body: string, randomKey = `${Date.now()}${randomBytes(6).toString('hex')}`) {
  const signature = createHmac('sha256', secretKey).update(randomKey + uriPath + body).digest('hex');
  const auth = `apiKey:${apiKey}&randomKey:${randomKey}&signature:${signature}`;
  return { Authorization: `IYZWSv2 ${Buffer.from(auth).toString('base64')}`, 'x-iyzi-rnd': randomKey, 'Content-Type': 'application/json', Accept: 'application/json' };
}

/** Yanıt imzası (Checkout Form sonucu): paymentStatus:paymentId:currency:basketId:conversationId:paidPrice:price:token */
export function iyzicoResultSignature(secretKey: string, r: Record<string, unknown>, priceText: (v: unknown) => string = (v) => String(v ?? '')) {
  const fields = [r.paymentStatus, r.paymentId, r.currency, r.basketId, r.conversationId, priceText(r.paidPrice), priceText(r.price), r.token].map((v) => String(v ?? ''));
  return createHmac('sha256', secretKey).update(fields.join(':')).digest('hex');
}

/** Kart ve kişi verisi olmayan yanıt özeti. */
function safeSummary(r: Record<string, unknown>) {
  const keep = ['status', 'paymentStatus', 'paymentId', 'paidPrice', 'price', 'currency', 'basketId', 'conversationId', 'fraudStatus', 'errorCode', 'errorMessage', 'errorGroup', 'mdStatus', 'installment', 'systemTime'];
  return Object.fromEntries(Object.entries(r).filter(([k]) => keep.includes(k)));
}

/** iyzico Checkout Form (initialize + retrieve). İnternet erişimi sunucudan iyzico'ya açık olmalı. */
export class IyzicoProvider implements PaymentProvider {
  readonly name = 'IYZICO' as const;
  private readonly logger = new Logger('iyzico');

  constructor(
    private readonly apiKey: string,
    private readonly secretKey: string,
    private readonly baseUrl: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  /** `strict`: HTTP 5xx ya da okunamayan yanıtta fırlatır (durum sorgusu; arıza "ödenmedi" sayılmasın). */
  private async post(path: string, body: Record<string, unknown>, strict = false) {
    const text = JSON.stringify(body);
    const res = await this.fetchFn(`${this.baseUrl.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: iyzicoAuthHeaders(this.apiKey, this.secretKey, path, text),
      body: text,
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (strict && ((typeof res.status === 'number' && res.status >= 500) || typeof json.status !== 'string')) {
      throw new Error(`IYZICO_QUERY_UNAVAILABLE ${typeof res.status === 'number' ? res.status : ''}`.trim());
    }
    return json;
  }

  async initialize(i: CheckoutInput): Promise<CheckoutSession> {
    const price = iyziPrice(i.amount);
    const address = { contactName: `${i.buyer.name} ${i.buyer.surname}`.trim(), city: i.buyer.city, country: 'Turkey', address: i.buyer.address };
    const r = await this.post('/payment/iyzipos/checkoutform/initialize/auth/ecom', {
      locale: i.locale === 'tr' ? 'tr' : 'en',
      conversationId: i.conversationId,
      price,
      paidPrice: price,
      currency: i.currency,
      basketId: i.basketId,
      paymentGroup: 'PRODUCT',
      callbackUrl: i.callbackUrl,
      enabledInstallments: [1],
      buyer: {
        id: i.buyer.id,
        name: i.buyer.name,
        surname: i.buyer.surname || '-',
        gsmNumber: i.buyer.phone,
        email: i.buyer.email,
        // Kimlik numarası toplanmaz; iyzico'nun kabul ettiği yer tutucu.
        identityNumber: '11111111111',
        registrationAddress: i.buyer.address,
        ip: i.buyer.ip,
        city: i.buyer.city,
        country: 'Turkey',
      },
      billingAddress: address,
      basketItems: [{ id: i.basketId, name: i.itemName, category1: 'Service', itemType: 'VIRTUAL', price }],
    });
    if (r.status !== 'success' || typeof r.token !== 'string') {
      this.logger.error(`Ödeme formu açılamadı: ${String(r.errorCode ?? '')} ${String(r.errorMessage ?? '')}`);
      throw new Error(`IYZICO_INIT_FAILED ${String(r.errorCode ?? '')}`);
    }
    return { token: r.token, paymentPageUrl: typeof r.paymentPageUrl === 'string' ? r.paymentPageUrl : null, checkoutFormContent: typeof r.checkoutFormContent === 'string' ? r.checkoutFormContent : null };
  }

  /** Ödeme formu sorgusu (CF retrieve): ham yanıt + imza doğrulaması. */
  private async detail(token: string, conversationId: string, locale: string, strict = false) {
    const r = await this.post('/payment/iyzipos/checkoutform/auth/ecom/detail', { locale: locale === 'tr' ? 'tr' : 'en', conversationId, token }, strict);
    let signatureOk = true;
    if (typeof r.signature === 'string') {
      // Tutar alanlarının metin biçimi sürüme göre değişebiliyor: iki biçim de denenir.
      const variants = [(v: unknown) => String(v ?? ''), (v: unknown) => (v === undefined || v === null ? '' : iyziPrice(Number(v).toFixed(2)))];
      signatureOk = variants.some((f) => iyzicoResultSignature(this.secretKey, r, f) === r.signature);
      if (!signatureOk) this.logger.error('Ödeme sonucu imzası doğrulanamadı');
    }
    const success = r.status === 'success' && r.paymentStatus === 'SUCCESS' && signatureOk;
    const result: CheckoutResult = {
      success,
      conversationId: typeof r.conversationId === 'string' ? r.conversationId : null,
      token: typeof r.token === 'string' ? r.token : token,
      paidPrice: r.paidPrice === undefined || r.paidPrice === null ? null : Number(r.paidPrice).toFixed(2),
      providerPaymentId: r.paymentId ? String(r.paymentId) : null,
      errorCode: success ? null : String(r.errorCode ?? (signatureOk ? r.paymentStatus ?? 'FAILURE' : 'SIGNATURE_MISMATCH')),
      summary: safeSummary(r),
    };
    return { r, signatureOk, result };
  }

  async retrieve(token: string, conversationId: string, locale: string): Promise<CheckoutResult> {
    return (await this.detail(token, conversationId, locale)).result;
  }

  /**
   * Ödeme sorgulama (geri dönüş gelmeyen girişim): iyzico'nun ödeme formu sorgu ucu (`checkoutform/auth/ecom/detail`)
   * belirteçle çağrılır; geri dönüşteki doğrulamayla aynı uç ve aynı imza denetimi. Yalnız `status=success` +
   * `paymentStatus=SUCCESS` + imza tutuyorsa SUCCESS. `paymentStatus=FAILURE` ya da imzası tutmayan "başarılı" yanıt
   * FAILURE; geri kalan her şey (form tamamlanmamış, 3D doğrulaması sürüyor, bilinmeyen durum) PENDING. Okunamayan
   * yanıtta (HTTP hatası, JSON değil, `status` yok) fırlatır: sağlayıcı arızası "ödenmedi" sayılmaz.
   */
  async query(token: string, conversationId: string, locale: string): Promise<PaymentQueryResult> {
    const { r, signatureOk, result } = await this.detail(token, conversationId, locale, true);
    const state: PaymentQueryState = result.success ? 'SUCCESS' : r.paymentStatus === 'FAILURE' || (r.paymentStatus === 'SUCCESS' && !signatureOk) ? 'FAILURE' : 'PENDING';
    return { ...result, state };
  }
}

/**
 * Sahte sağlayıcı (geliştirme/test): para çekilmez. Sonuç varsayılan başarılıdır; test `setResult` ile reddettirebilir.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'FAKE' as const;
  private readonly sessions = new Map<string, { conversationId: string; amount: string; result: 'SUCCESS' | 'FAILURE'; paidPrice?: string; completed: boolean }>();
  readonly initialized: CheckoutInput[] = [];
  retrieveCount = 0;
  queryCount = 0;
  /** Test: sorgu bir kez ağ hatası versin. */
  queryError: Error | null = null;

  async initialize(i: CheckoutInput): Promise<CheckoutSession> {
    const token = `fake-${randomBytes(12).toString('hex')}`;
    this.sessions.set(token, { conversationId: i.conversationId, amount: i.amount, result: 'SUCCESS', completed: false });
    this.initialized.push(i);
    return { token, paymentPageUrl: `${i.callbackUrl}?fake=1`, checkoutFormContent: null };
  }

  setResult(token: string, result: 'SUCCESS' | 'FAILURE', paidPrice?: string) {
    const s = this.sessions.get(token);
    if (s) Object.assign(s, { result, paidPrice });
  }

  /**
   * Test: müşteri formu tamamladı (para çekildi ya da kart reddedildi) ama geri dönüş çağrısı gelmedi. Bu çağrılmadan
   * `query` PENDING döner: geri dönüşü gelmeyen sahte girişim arka plan işiyle kendiliğinden "ödendi" olmaz.
   */
  complete(token: string, result: 'SUCCESS' | 'FAILURE' = 'SUCCESS', paidPrice?: string) {
    const s = this.sessions.get(token);
    if (s) Object.assign(s, { result, paidPrice, completed: true });
  }

  async retrieve(token: string): Promise<CheckoutResult> {
    this.retrieveCount++;
    const s = this.sessions.get(token);
    if (!s) return { success: false, conversationId: null, token, paidPrice: null, providerPaymentId: null, errorCode: 'NOT_FOUND', summary: { status: 'failure' } };
    const success = s.result === 'SUCCESS';
    return {
      success,
      conversationId: s.conversationId,
      token,
      paidPrice: s.paidPrice ?? s.amount,
      providerPaymentId: success ? `fake-${token.slice(-6)}` : null,
      errorCode: success ? null : 'CARD_DECLINED',
      summary: { status: success ? 'success' : 'failure', paymentStatus: s.result },
    };
  }

  async query(token: string, _conversationId?: string, _locale?: string): Promise<PaymentQueryResult> {
    this.queryCount++;
    if (this.queryError) {
      const e = this.queryError;
      this.queryError = null;
      throw e;
    }
    const s = this.sessions.get(token);
    if (!s || !s.completed) {
      return { state: 'PENDING', success: false, conversationId: s?.conversationId ?? null, token, paidPrice: null, providerPaymentId: null, errorCode: s ? 'NOT_COMPLETED' : 'NOT_FOUND', summary: { status: 'failure' } };
    }
    const r = await this.retrieve(token);
    this.retrieveCount--;
    return { ...r, state: r.success ? 'SUCCESS' : 'FAILURE' };
  }
}

/**
 * Canlı sunucuda (NODE_ENV=production) sahte sağlayıcı ASLA seçilemez (denetim 24.12.2026, backend-para-01):
 * PAYMENT_PROVIDER boş/`fake` kalsa da iyzico sayılır; anahtar yoksa online ödeme kapalıdır (para çekilmeden
 * "ödendi" yazılamaz). Sahte sağlayıcı yalnız geliştirme ve testte çalışır.
 */
export function effectivePaymentProvider(env: Pick<Env, 'NODE_ENV' | 'PAYMENT_PROVIDER'>): 'fake' | 'iyzico' {
  return env.NODE_ENV === 'production' ? 'iyzico' : env.PAYMENT_PROVIDER;
}

export function createPaymentGateway(env: Env): PaymentGateway {
  const provider = effectivePaymentProvider(env);
  const fake = provider === 'fake' ? new FakePaymentProvider() : null;
  const keys = (mode: OnlinePaymentMode) =>
    mode === 'LIVE' ? { apiKey: env.IYZICO_LIVE_API_KEY, secret: env.IYZICO_LIVE_SECRET_KEY } : { apiKey: env.IYZICO_SANDBOX_API_KEY, secret: env.IYZICO_SANDBOX_SECRET_KEY };
  return {
    provider,
    get(mode) {
      if (fake) return fake;
      const k = keys(mode);
      if (!k.apiKey || !k.secret) return null;
      const base = env.IYZICO_BASE_URL || (mode === 'LIVE' ? 'https://api.iyzipay.com' : 'https://sandbox-api.iyzipay.com');
      return new IyzicoProvider(k.apiKey, k.secret, base);
    },
    keyInfo(mode) {
      if (fake) return { configured: true, apiKeyLast4: null };
      const k = keys(mode);
      return { configured: Boolean(k.apiKey && k.secret), apiKeyLast4: k.apiKey ? k.apiKey.slice(-4) : null };
    },
  };
}
