import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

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

  it('ayar yetkisi olmayan değiştiremez', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 900 00 01');
    expect((await office.client.get('/settings')).status).toBe(200);
    expect((await office.client.put('/settings', { companyName: 'Hack' })).status).toBe(403);
  });
});
