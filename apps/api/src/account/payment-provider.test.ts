import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createPaymentGateway, FakePaymentProvider, IyzicoProvider, iyzicoAuthHeaders, iyzicoResultSignature, iyziPrice } from './payment-provider.js';
import type { Env } from '../config/env.js';

const KEY = 'sandbox-api-key-1234';
const SECRET = 'sandbox-secret-key';

function mockFetch(responses: Record<string, Record<string, unknown>>) {
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  const fn = (async (url: string, init: { headers: Record<string, string>; body: string }) => {
    calls.push({ url, headers: init.headers, body: init.body });
    const path = new URL(url).pathname;
    return { json: async () => responses[path] ?? {} } as Response;
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe('iyzico sağlayıcısı (ağ yok, sahte fetch)', () => {
  it('IYZWSv2 imzası: HMAC-SHA256(rastgele anahtar + yol + gövde), başlık base64', () => {
    const h = iyzicoAuthHeaders(KEY, SECRET, '/payment/test', '{"a":1}', 'rnd123');
    const sig = createHmac('sha256', SECRET).update('rnd123/payment/test{"a":1}').digest('hex');
    expect(h['x-iyzi-rnd']).toBe('rnd123');
    expect(Buffer.from(h.Authorization.replace('IYZWSv2 ', ''), 'base64').toString()).toBe(`apiKey:${KEY}&randomKey:rnd123&signature:${sig}`);
    expect(iyziPrice('1000.00')).toBe('1000.0');
    expect(iyziPrice('12.50')).toBe('12.5');
  });

  it('ödeme formu başlatılır; sonuç sorgusu yanıt imzasıyla doğrulanır, kart verisi özete girmez', async () => {
    const result = {
      status: 'success', paymentStatus: 'SUCCESS', paymentId: '22416035', currency: 'TRY', basketId: 'b1', conversationId: 'c1',
      paidPrice: 1000, price: 1000, token: 'tok1', binNumber: '552879', lastFourDigits: '0008', cardHolderName: 'AYSE',
    };
    const signature = iyzicoResultSignature(SECRET, result, (v) => iyziPrice(Number(v).toFixed(2)));
    const { fn, calls } = mockFetch({
      '/payment/iyzipos/checkoutform/initialize/auth/ecom': { status: 'success', token: 'tok1', paymentPageUrl: 'https://sandbox/pay', checkoutFormContent: '<script/>' },
      '/payment/iyzipos/checkoutform/auth/ecom/detail': { ...result, signature },
    });
    const p = new IyzicoProvider(KEY, SECRET, 'https://sandbox-api.iyzipay.com', fn);
    const s = await p.initialize({
      conversationId: 'c1', amount: '1000.00', currency: 'TRY', basketId: 'b1', callbackUrl: 'https://x/cb', locale: 'tr', itemName: 'Bakiye',
      buyer: { id: 'u1', name: 'Ayşe', surname: 'Y', phone: '+905320000000', email: 'a@b.c', ip: '1.2.3.4', city: 'Bursa', address: 'Nilüfer' },
    });
    expect(s).toEqual({ token: 'tok1', paymentPageUrl: 'https://sandbox/pay', checkoutFormContent: '<script/>' });
    const body = JSON.parse(calls[0]!.body);
    expect(body).toMatchObject({ price: '1000.0', paidPrice: '1000.0', currency: 'TRY', conversationId: 'c1', callbackUrl: 'https://x/cb' });
    // İstek kart numarası içermez (sağlayıcının sayfası kullanılır).
    expect(calls[0]!.body).not.toMatch(/cardNumber|cvc/i);

    const r = await p.retrieve('tok1', 'c1', 'tr');
    expect(r).toMatchObject({ success: true, conversationId: 'c1', paidPrice: '1000.00', providerPaymentId: '22416035' });
    expect(JSON.stringify(r.summary)).not.toMatch(/552879|0008|AYSE/);

    // İmza tutmazsa başarılı sayılmaz.
    const bad = mockFetch({ '/payment/iyzipos/checkoutform/auth/ecom/detail': { ...result, signature: 'x' } });
    const r2 = await new IyzicoProvider(KEY, SECRET, 'https://sandbox-api.iyzipay.com', bad.fn).retrieve('tok1', 'c1', 'tr');
    expect(r2).toMatchObject({ success: false, errorCode: 'SIGNATURE_MISMATCH' });
  });

  it('anahtar ayar ucuna yalnızca son 4 haneyle yansır; anahtar yoksa sağlayıcı yok', () => {
    const env = { PAYMENT_PROVIDER: 'iyzico', IYZICO_SANDBOX_API_KEY: KEY, IYZICO_SANDBOX_SECRET_KEY: SECRET } as unknown as Env;
    const g = createPaymentGateway(env);
    expect(g.keyInfo('SANDBOX')).toEqual({ configured: true, apiKeyLast4: '1234' });
    expect(g.keyInfo('LIVE')).toEqual({ configured: false, apiKeyLast4: null });
    expect(g.get('LIVE')).toBeNull();
    expect(g.get('SANDBOX')).toBeInstanceOf(IyzicoProvider);
    expect(createPaymentGateway({ PAYMENT_PROVIDER: 'fake' } as unknown as Env).get('LIVE')).toBeInstanceOf(FakePaymentProvider);
  });
});
