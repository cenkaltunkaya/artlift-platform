import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createStaff, loginAs, OWNER, resetData, sms, startApp, type Client } from './helpers.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

describe('Firma ayarları', () => {
  it('ayarlar güncellenir ve giriş ekranı bilgisine yansır', async () => {
    const res = await owner.put('/settings', { companyName: 'Artlift Asansör Ltd.', primaryColor: '#123456', defaultLocale: 'en' });
    expect(res.status).toBe(200);
    const b = await client(app).get('/public/branding');
    expect(b.body).toMatchObject({ name: 'Artlift Asansör Ltd.', primaryColor: '#123456', defaultLocale: 'en' });
  });

  it('geçersiz renk reddedilir', async () => {
    const res = await owner.put('/settings', { companyName: 'X', primaryColor: 'mavi' });
    expect(res.body.fields.primaryColor).toBe('errors.invalid_color');
  });

  it('logo yüklenir; içeriği PNG olmayan dosya reddedilir', async () => {
    const h = { 'x-tenant': 'artlift', 'x-requested-with': 'artlift' };
    const ok = await owner.agent.post('/api/v1/settings/logo').set(h).attach('file', PNG, { filename: 'logo.png', contentType: 'image/png' });
    expect(ok.status).toBe(201);
    const branding = await client(app).get('/public/branding');
    const logo = await client(app).agent.get(branding.body.logoUrl).set('x-tenant', 'artlift');
    expect(logo.status).toBe(200);
    expect(logo.headers['content-type']).toBe('image/png');

    const fake = await owner.agent.post('/api/v1/settings/logo').set(h).attach('file', Buffer.from('<svg/>'), { filename: 'x.png', contentType: 'image/png' });
    expect(fake.body.code).toBe('INVALID_FILE_TYPE');
  });

  it('seçilen roldeki kişi iki adımlı doğrulamayı açana kadar işlem yapamaz', async () => {
    const { generateSync } = await import('otplib');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 900 00 02');
    const officeRole = (await owner.get('/roles')).body.find((r: { name: string }) => r.name === 'Ofis Personeli').id;
    const current = (await owner.get('/settings')).body;
    const { logoFileId: _l, ...rest } = current;
    expect((await owner.put('/settings', { ...rest, twoFactorRequiredRoleIds: [officeRole] })).status).toBe(200);

    const blocked = await office.client.get('/users');
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('TWO_FACTOR_SETUP_REQUIRED');
    expect((await office.client.get('/me')).body.twoFactorSetupRequired).toBe(true);
    // Yetkili bu role dahil değil: etkilenmez.
    expect((await owner.get('/users')).status).toBe(200);

    const setup = await office.client.post('/me/2fa/setup');
    expect((await office.client.post('/me/2fa/enable', { code: generateSync({ secret: setup.body.secret }) })).status).toBe(204);
    expect((await office.client.get('/users')).status).toBe(200);
    await owner.put('/settings', { ...rest, twoFactorRequiredRoleIds: [] });
  });

  it('ayar yetkisi olmayan değiştiremez', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 900 00 01');
    expect((await office.client.get('/settings')).status).toBe(200);
    expect((await office.client.put('/settings', { companyName: 'Hack' })).status).toBe(403);
  });

  it('deneme SMS\'i isteyenin kendi numarasına gider; sağlayıcı hatası açıklamasıyla döner; ofis personeli gönderemez', async () => {
    const before = sms(app).outbox.length;
    const ok = await owner.post('/settings/sms-test');
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ ok: true, provider: 'console' });
    expect(ok.body.phone).toContain('***');
    expect(sms(app).outbox.length).toBe(before + 1);
    expect(sms(app).outbox.at(-1)!.text).toMatch(/deneme/);

    const { SmsSendError } = await import('../src/auth/sms/sms.provider.js');
    const provider = sms(app);
    const orig = provider.send.bind(provider);
    provider.send = async () => {
      throw new SmsSendError(400, 'INVALID_SOURCE_ADDRESS');
    };
    try {
      const bad = await owner.post('/settings/sms-test');
      expect(bad.body).toMatchObject({ ok: false, status: 400, detail: 'INVALID_SOURCE_ADDRESS' });
    } finally {
      provider.send = orig;
    }

    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 900 00 03');
    expect((await office.client.post('/settings/sms-test')).status).toBe(403);
  });
});
