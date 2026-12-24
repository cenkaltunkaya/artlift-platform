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

  it('ödeme sorgulama (geri dönüş gelmeyen girişim): ödendi / reddedildi / henüz tamamlanmadı ayrılır; arıza "ödenmedi" sayılmaz', async () => {
    const DETAIL = '/payment/iyzipos/checkoutform/auth/ecom/detail';
    const paid = { status: 'success', paymentStatus: 'SUCCESS', paymentId: '22416035', currency: 'TRY', basketId: 'b1', conversationId: 'c1', paidPrice: 1000, price: 1000, token: 'tok1', lastFourDigits: '0008' };
    const signed = { ...paid, signature: iyzicoResultSignature(SECRET, paid, (v) => iyziPrice(Number(v).toFixed(2))) };
    const provider = (response: Record<string, unknown>) => {
      const m = mockFetch({ [DETAIL]: response });
      return { p: new IyzicoProvider(KEY, SECRET, 'https://sandbox-api.iyzipay.com', m.fn), calls: m.calls };
    };

    // Para çekilmiş: SUCCESS; istek ödeme formu sorgu ucuna belirteç + konuşma kimliğiyle ve imzalı başlıkla gider.
    const ok = provider(signed);
    const r = await ok.p.query('tok1', 'c1', 'tr');
    expect(r).toMatchObject({ state: 'SUCCESS', success: true, conversationId: 'c1', token: 'tok1', paidPrice: '1000.00', providerPaymentId: '22416035', errorCode: null });
    expect(new URL(ok.calls[0]!.url).pathname).toBe(DETAIL);
    expect(JSON.parse(ok.calls[0]!.body)).toEqual({ locale: 'tr', conversationId: 'c1', token: 'tok1' });
    expect(ok.calls[0]!.headers.Authorization).toMatch(/^IYZWSv2 /);
    expect(JSON.stringify(r.summary)).not.toMatch(/0008/);

    // Form tamamlanmamış / belirteç süresi dolmuş (paymentStatus yok; hata kodu örnektir): PENDING (başarısız değil).
    expect(await provider({ status: 'failure', errorCode: '5122', errorMessage: 'Ödeme formu tamamlanmamış', conversationId: 'c1' }).p.query('tok1', 'c1', 'tr')).toMatchObject({
      state: 'PENDING',
      success: false,
      errorCode: '5122',
      paidPrice: null,
    });
    // 3D doğrulaması sürüyor: PENDING.
    expect((await provider({ status: 'success', paymentStatus: 'INIT_THREEDS', conversationId: 'c1', token: 'tok1' }).p.query('tok1', 'c1', 'tr')).state).toBe('PENDING');
    // Kart reddedildi: FAILURE.
    expect(await provider({ status: 'failure', paymentStatus: 'FAILURE', errorCode: '10051', conversationId: 'c1', token: 'tok1' }).p.query('tok1', 'c1', 'tr')).toMatchObject({
      state: 'FAILURE',
      success: false,
      errorCode: '10051',
    });
    // "Başarılı" ama imza tutmuyor: SUCCESS sayılmaz.
    expect(await provider({ ...paid, signature: 'x' }).p.query('tok1', 'c1', 'tr')).toMatchObject({ state: 'FAILURE', success: false, errorCode: 'SIGNATURE_MISMATCH' });

    // Sağlayıcı arızası (HTTP 503 ya da okunamayan yanıt): fırlatır; çağıran girişimi beklemede bırakır.
    const down = (async () => ({ status: 503, json: async () => ({ status: 'failure', errorCode: '1' }) }) as Response) as unknown as typeof fetch;
    await expect(new IyzicoProvider(KEY, SECRET, 'https://sandbox-api.iyzipay.com', down).query('tok1', 'c1', 'tr')).rejects.toThrow(/IYZICO_QUERY_UNAVAILABLE/);
    const html = (async () => ({ status: 200, json: async () => Promise.reject(new Error('not json')) }) as unknown as Response) as unknown as typeof fetch;
    await expect(new IyzicoProvider(KEY, SECRET, 'https://sandbox-api.iyzipay.com', html).query('tok1', 'c1', 'tr')).rejects.toThrow(/IYZICO_QUERY_UNAVAILABLE/);
    const offline = (async () => Promise.reject(new Error('ECONNREFUSED'))) as unknown as typeof fetch;
    await expect(new IyzicoProvider(KEY, SECRET, 'https://sandbox-api.iyzipay.com', offline).query('tok1', 'c1', 'tr')).rejects.toThrow(/ECONNREFUSED/);
  });

  it('sahte sağlayıcı: geri dönüşü gelmeyen girişim sorguda kendiliğinden "ödendi" olmaz', async () => {
    const fake = new FakePaymentProvider();
    const s = await fake.initialize({
      conversationId: 'c1', amount: '250.00', currency: 'TRY', basketId: 'b1', callbackUrl: 'https://x/cb', locale: 'tr', itemName: 'Bakiye',
      buyer: { id: 'u1', name: 'Ayşe', surname: 'Y', phone: '+905320000000', email: 'a@b.c', ip: '1.2.3.4', city: 'Bursa', address: 'Nilüfer' },
    });
    expect(await fake.query(s.token)).toMatchObject({ state: 'PENDING', success: false, paidPrice: null });
    expect((await fake.query('bilinmeyen')).state).toBe('PENDING');
    fake.complete(s.token, 'SUCCESS');
    expect(await fake.query(s.token)).toMatchObject({ state: 'SUCCESS', success: true, conversationId: 'c1', paidPrice: '250.00' });
    fake.complete(s.token, 'FAILURE');
    expect(await fake.query(s.token)).toMatchObject({ state: 'FAILURE', success: false, errorCode: 'CARD_DECLINED' });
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

  it('canlı sunucuda sahte sağlayıcı asla seçilemez: anahtar yoksa online ödeme kapalıdır (backend-para-01)', () => {
    // PAYMENT_PROVIDER hiç verilmemiş (varsayılan fake) ya da bilerek fake yazılmış olsa da üretimde iyzico sayılır.
    const g = createPaymentGateway({ NODE_ENV: 'production', PAYMENT_PROVIDER: 'fake' } as unknown as Env);
    expect(g.provider).toBe('iyzico');
    expect(g.get('SANDBOX')).toBeNull();
    expect(g.get('LIVE')).toBeNull();
    expect(g.keyInfo('SANDBOX')).toEqual({ configured: false, apiKeyLast4: null });
    expect(g.keyInfo('LIVE')).toEqual({ configured: false, apiKeyLast4: null });
    // Anahtar girilince gerçek sağlayıcı gelir; sahte sağlayıcı yine yok.
    const withKeys = createPaymentGateway({ NODE_ENV: 'production', PAYMENT_PROVIDER: 'fake', IYZICO_LIVE_API_KEY: KEY, IYZICO_LIVE_SECRET_KEY: SECRET } as unknown as Env);
    expect(withKeys.get('LIVE')).toBeInstanceOf(IyzicoProvider);
    expect(withKeys.get('SANDBOX')).toBeNull();
    // Geliştirme/testte sahte sağlayıcı çalışmaya devam eder.
    expect(createPaymentGateway({ NODE_ENV: 'development', PAYMENT_PROVIDER: 'fake' } as unknown as Env).provider).toBe('fake');
  });
});
