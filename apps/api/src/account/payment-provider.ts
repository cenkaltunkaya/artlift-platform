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
export interface PaymentProvider {
  readonly name: 'IYZICO' | 'FAKE';
  initialize(input: CheckoutInput): Promise<CheckoutSession>;
  retrieve(token: string, conversationId: string, locale: string): Promise<CheckoutResult>;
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

  private async post(path: string, body: Record<string, unknown>) {
    const text = JSON.stringify(body);
    const res = await this.fetchFn(`${this.baseUrl.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: iyzicoAuthHeaders(this.apiKey, this.secretKey, path, text),
      body: text,
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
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

  async retrieve(token: string, conversationId: string, locale: string): Promise<CheckoutResult> {
    const r = await this.post('/payment/iyzipos/checkoutform/auth/ecom/detail', { locale: locale === 'tr' ? 'tr' : 'en', conversationId, token });
    let signatureOk = true;
    if (typeof r.signature === 'string') {
      // Tutar alanlarının metin biçimi sürüme göre değişebiliyor: iki biçim de denenir.
      const variants = [(v: unknown) => String(v ?? ''), (v: unknown) => (v === undefined || v === null ? '' : iyziPrice(Number(v).toFixed(2)))];
      signatureOk = variants.some((f) => iyzicoResultSignature(this.secretKey, r, f) === r.signature);
      if (!signatureOk) this.logger.error('Ödeme sonucu imzası doğrulanamadı');
    }
    const success = r.status === 'success' && r.paymentStatus === 'SUCCESS' && signatureOk;
    return {
      success,
      conversationId: typeof r.conversationId === 'string' ? r.conversationId : null,
      token: typeof r.token === 'string' ? r.token : token,
      paidPrice: r.paidPrice === undefined || r.paidPrice === null ? null : Number(r.paidPrice).toFixed(2),
      providerPaymentId: r.paymentId ? String(r.paymentId) : null,
      errorCode: success ? null : String(r.errorCode ?? (signatureOk ? r.paymentStatus ?? 'FAILURE' : 'SIGNATURE_MISMATCH')),
      summary: safeSummary(r),
    };
  }
}

/**
 * Sahte sağlayıcı (geliştirme/test): para çekilmez. Sonuç varsayılan başarılıdır; test `setResult` ile reddettirebilir.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'FAKE' as const;
  private readonly sessions = new Map<string, { conversationId: string; amount: string; result: 'SUCCESS' | 'FAILURE'; paidPrice?: string }>();
  readonly initialized: CheckoutInput[] = [];
  retrieveCount = 0;

  async initialize(i: CheckoutInput): Promise<CheckoutSession> {
    const token = `fake-${randomBytes(12).toString('hex')}`;
    this.sessions.set(token, { conversationId: i.conversationId, amount: i.amount, result: 'SUCCESS' });
    this.initialized.push(i);
    return { token, paymentPageUrl: `${i.callbackUrl}?fake=1`, checkoutFormContent: null };
  }

  setResult(token: string, result: 'SUCCESS' | 'FAILURE', paidPrice?: string) {
    const s = this.sessions.get(token);
    if (s) Object.assign(s, { result, paidPrice });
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
}

export function createPaymentGateway(env: Env): PaymentGateway {
  const fake = new FakePaymentProvider();
  const keys = (mode: OnlinePaymentMode) =>
    mode === 'LIVE' ? { apiKey: env.IYZICO_LIVE_API_KEY, secret: env.IYZICO_LIVE_SECRET_KEY } : { apiKey: env.IYZICO_SANDBOX_API_KEY, secret: env.IYZICO_SANDBOX_SECRET_KEY };
  return {
    provider: env.PAYMENT_PROVIDER,
    get(mode) {
      if (env.PAYMENT_PROVIDER === 'fake') return fake;
      const k = keys(mode);
      if (!k.apiKey || !k.secret) return null;
      const base = env.IYZICO_BASE_URL || (mode === 'LIVE' ? 'https://api.iyzipay.com' : 'https://sandbox-api.iyzipay.com');
      return new IyzicoProvider(k.apiKey, k.secret, base);
    },
    keyInfo(mode) {
      if (env.PAYMENT_PROVIDER === 'fake') return { configured: true, apiKeyLast4: null };
      const k = keys(mode);
      return { configured: Boolean(k.apiKey && k.secret), apiKeyLast4: k.apiKey ? k.apiKey.slice(-4) : null };
    },
  };
}
