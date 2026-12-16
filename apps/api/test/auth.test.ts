import type { INestApplication } from '@nestjs/common';
import { generateSync } from 'otplib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client, loginAs, OWNER, resetData, flush, sms, startApp, STRONG } from './helpers.js';

let app: INestApplication;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
});
afterAll(async () => {
  await app.close();
});

describe('Giriş', () => {
  it('telefon farklı biçimde yazılsa da giriş yapılır, geçici şifre değişimi zorunludur', async () => {
    const c = client(app);
    const res = await c.post('/auth/login', { phone: '0532 111 11 11', password: OWNER.password });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ mustChangePassword: true });
    expect(String(res.headers['set-cookie'])).toMatch(/al_at=.*HttpOnly/i);

    const blocked = await c.get('/users');
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');

    expect((await c.get('/me')).status).toBe(200);
    expect((await c.post('/me/password', { currentPassword: OWNER.password, newPassword: STRONG })).status).toBe(204);
    expect((await c.get('/users')).status).toBe(200);
  });

  it('yanlış şifre ile var olmayan hesap aynı hatayı verir', async () => {
    const c = client(app);
    const wrong = await c.post('/auth/login', { phone: OWNER.phone, password: 'yanlis' });
    const missing = await c.post('/auth/login', { phone: '+905550000000', password: 'yanlis' });
    expect(wrong.status).toBe(401);
    expect(missing.status).toBe(401);
    // Gövde birebir aynı olmalı: numaranın kayıtlı olup olmadığı anlaşılmamalı.
    expect(wrong.body).toEqual(missing.body);
  });

  it('5 hatalı denemeden sonra hesap 15 dakika kilitlenir, doğru şifre de reddedilir', async () => {
    const c = client(app);
    for (let i = 0; i < 4; i++) {
      const r = await c.post('/auth/login', { phone: OWNER.phone, password: 'yanlis' });
      expect(r.body).toEqual({ code: 'INVALID_CREDENTIALS', messageKey: 'errors.invalid_credentials' });
    }
    const fifth = await c.post('/auth/login', { phone: OWNER.phone, password: 'yanlis' });
    expect(fifth.status).toBe(423);
    expect(fifth.body.code).toBe('ACCOUNT_LOCKED');
    const correct = await c.post('/auth/login', { phone: OWNER.phone, password: OWNER.password });
    expect(correct.body.code).toBe('ACCOUNT_LOCKED');
  });

  it('X-Requested-With başlığı olmadan çerezli istek reddedilir (CSRF)', async () => {
    const res = await client(app).agent.post('/api/v1/auth/login').set('x-tenant', 'artlift').send({ phone: OWNER.phone, password: OWNER.password });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('CSRF');
  });

  it('geçersiz form alanları çeviri anahtarıyla döner', async () => {
    const res = await client(app).post('/auth/login', { phone: '123', password: '' });
    expect(res.status).toBe(422);
    expect(res.body.fields).toEqual({ phone: 'errors.invalid_phone', password: 'errors.required' });
  });
});

describe('Oturum yenileme', () => {
  it('çerezli oturum yenilenir; çıkış yapınca oturum kapanır', async () => {
    const c = await loginAs(app, OWNER.phone, OWNER.password);
    const cookies = (await c.post('/auth/refresh')).headers['set-cookie'] as unknown as string[];
    expect(cookies.join(';')).toMatch(/al_rt=/);
    expect((await c.get('/me')).status).toBe(200);
    expect((await c.post('/auth/logout')).status).toBe(204);
    expect((await c.get('/me')).status).toBe(401);
    expect((await c.post('/auth/refresh')).status).toBe(401);
  });
});

describe('Mobil uygulama token akışı', () => {
  const mobile = (path: string, body: object, token?: string) => {
    const r = client(app).agent.post(`/api/v1${path}`).set('x-tenant', 'artlift').set('x-client', 'mobile');
    return (token ? r.set('Authorization', `Bearer ${token}`) : r.set('x-requested-with', 'artlift')).send(body);
  };

  it('tokenlar gövdede döner; eski yenileme token\'ı tekrar kullanılırsa oturum tamamen kapanır', async () => {
    await loginAs(app, OWNER.phone, OWNER.password); // geçici şifreyi değiştir
    const login = await mobile('/auth/login', { phone: OWNER.phone, password: STRONG });
    const r1 = login.body.refreshToken as string;
    expect(login.body.accessToken).toBeTruthy();
    const me = await client(app).agent.get('/api/v1/me').set('x-tenant', 'artlift').set('Authorization', `Bearer ${login.body.accessToken}`);
    expect(me.status).toBe(200);

    const r2 = (await mobile('/auth/refresh', { refreshToken: r1 })).body.refreshToken as string;
    const r3 = (await mobile('/auth/refresh', { refreshToken: r2 })).body.refreshToken as string;
    expect(r3).toBeTruthy();
    // r1 artık ne güncel ne bir önceki token: çalınmış sayılır.
    expect((await mobile('/auth/refresh', { refreshToken: r1 })).status).toBe(401);
    expect((await mobile('/auth/refresh', { refreshToken: r3 })).status).toBe(401);
  });

  it('ağ kopması gibi durumlarda bir önceki token kısa süre içinde bir kez daha kabul edilir', async () => {
    await loginAs(app, OWNER.phone, OWNER.password);
    const r1 = (await mobile('/auth/login', { phone: OWNER.phone, password: STRONG })).body.refreshToken as string;
    expect((await mobile('/auth/refresh', { refreshToken: r1 })).status).toBe(200);
    expect((await mobile('/auth/refresh', { refreshToken: r1 })).status).toBe(200);
  });
});

describe('Şifre sıfırlama (SMS)', () => {
  it('SMS kodu ile şifre sıfırlanır, tüm oturumlar kapanır', async () => {
    const session = await loginAs(app, OWNER.phone, OWNER.password);
    const c = client(app);
    const req = await c.post('/auth/password-reset/request', { phone: OWNER.phone });
    expect(req.status).toBe(202);
    await flush(app);
    const msg = sms(app).outbox.at(-1)!;
    expect(msg.phone).toBe(OWNER.phone);
    const code = /(\d{6})/.exec(msg.text)![1]!;

    const bad = await c.post('/auth/password-reset/confirm', { phone: OWNER.phone, code: '000000', newPassword: 'Baska789x' });
    expect(bad.status).toBe(400);
    const ok = await c.post('/auth/password-reset/confirm', { phone: OWNER.phone, code, newPassword: 'Baska789x' });
    expect(ok.status).toBe(204);
    expect((await session.get('/me')).status).toBe(401);
    expect((await c.post('/auth/login', { phone: OWNER.phone, password: 'Baska789x' })).status).toBe(200);
    // Kod ikinci kez kullanılamaz.
    expect((await c.post('/auth/password-reset/confirm', { phone: OWNER.phone, code, newPassword: 'Ucuncu789x' })).status).toBe(400);
  });

  it('kayıtlı olmayan numara için de aynı cevap döner ve SMS gitmez', async () => {
    const before = sms(app).outbox.length;
    const res = await client(app).post('/auth/password-reset/request', { phone: '+905550001122' });
    expect(res.status).toBe(202);
    await flush(app);
    expect(sms(app).outbox.length).toBe(before);
  });
});

describe('İki adımlı doğrulama', () => {
  it('etkinleştirilince girişte kod istenir', async () => {
    const c = await loginAs(app, OWNER.phone, OWNER.password);
    const setup = await c.post('/me/2fa/setup');
    expect(setup.body.uri).toMatch(/^otpauth:\/\/totp\//);
    const secret = setup.body.secret as string;
    expect((await c.post('/me/2fa/enable', { code: '000000' })).status).toBe(400);
    expect((await c.post('/me/2fa/enable', { code: generateSync({ secret }) })).status).toBe(204);

    const fresh = client(app);
    const noCode = await fresh.post('/auth/login', { phone: OWNER.phone, password: STRONG });
    expect(noCode.status).toBe(401);
    expect(noCode.body.code).toBe('TOTP_REQUIRED');
    const withCode = await fresh.post('/auth/login', { phone: OWNER.phone, password: STRONG, totp: generateSync({ secret }) });
    expect(withCode.status).toBe(200);
  });
});
