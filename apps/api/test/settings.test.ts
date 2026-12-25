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

  it('ekran-portal-19: açık sayfalar firma telefonu ve adresini alır; iç bilgiler (vergi no, gece hattı) gitmez', async () => {
    const cur = (await owner.get('/settings')).body;
    const res = await owner.put('/settings', { ...cur, phone: '0224 555 00 11', address: 'Nilüfer / Bursa', taxNumber: '1234567890' });
    expect(res.status).toBe(200);
    const b = await client(app).get('/public/branding');
    expect(b.body).toMatchObject({ phone: '0224 555 00 11', address: 'Nilüfer / Bursa' });
    expect(Object.keys(b.body).sort()).toEqual(['address', 'defaultLocale', 'logoUrl', 'name', 'phone', 'primaryColor']);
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
    // Koyu zemin hali her yüklenen logo için istenebilir; ayıklanamayan logoda özgün dosya gelir (kırık görsel olmaz).
    const dark = await client(app).agent.get(`${branding.body.logoUrl}&surface=dark`).set('x-tenant', 'artlift');
    expect(dark.status).toBe(200);
    expect(dark.headers['content-type']).toBe('image/png');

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

  it('backend-para-22 + urun-05: eski "otomatik aylık hatırlatma" bayrağı (true/false) yok sayılır; yeni ayar varsayılan KAPALI ve eski bayrakla açılmaz', async () => {
    const OFF = { enabled: false, overdueDays: 7, maxPerMonth: 1 };
    expect((await owner.get('/account/settings')).body.autoReminder).toEqual(OFF);
    // Eski istemci eski biçimi gönderir: reddedilmez, saklanmaz, hatırlatmayı AÇMAZ.
    const r = await owner.put('/account/settings', { handoverDays: 4, autoReminder: true });
    expect(r.status).toBe(200);
    expect(r.body.handoverDays).toBe(4);
    expect(r.body.autoReminder).toEqual(OFF);
    expect((await owner.get('/account/settings')).body.autoReminder).toEqual(OFF);
  });

  it('backend-para-16: eksik gelen ayar kaydı diğer alanları sıfırlamaz (cari, teklif, genel); geçersiz değer yine reddedilir', async () => {
    // Cari ayarları: IBAN ve başlangıç tarihi kayıtlıyken yalnız teslim süresi gönderilir.
    const acc0 = (await owner.get('/account/settings')).body;
    const full = await owner.put('/account/settings', { ...acc0, iban: 'TR330006100519786457841326', bankName: 'Ziraat', startDate: '2026-01-01', serviceCodes: { ...acc0.serviceCodes, maintenance: 'BKM-01' } });
    expect(full.status).toBe(200);
    const part = await owner.put('/account/settings', { handoverDays: 5 });
    expect(part.status).toBe(200);
    expect(part.body).toMatchObject({ handoverDays: 5, iban: 'TR330006100519786457841326', bankName: 'Ziraat', startDate: '2026-01-01', serviceCodes: { maintenance: 'BKM-01' } });

    // Teklif ayarları: şart metinleri kayıtlıyken yalnız geçerlilik süresi gönderilir.
    const q0 = (await owner.get('/settings/quotes')).body;
    await owner.put('/settings/quotes', { ...q0, terms: { ...q0.terms, MAINTENANCE: 'Özel bakım şartları' } });
    const q1 = await owner.put('/settings/quotes', { validityDays: 15 });
    expect(q1.status).toBe(200);
    expect(q1.body.validityDays).toBe(15);
    expect(q1.body.terms.MAINTENANCE).toBe('Özel bakım şartları');

    // Genel ayarlar: yalnız renk gönderilir; firma adı ve dil korunur.
    await owner.put('/settings', { companyName: 'Artlift Asansör Ltd.', primaryColor: '#123456', defaultLocale: 'en' });
    const g = await owner.put('/settings', { primaryColor: '#654321' });
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ companyName: 'Artlift Asansör Ltd.', primaryColor: '#654321', defaultLocale: 'en' });

    // Birleştirme doğrulamayı atlatmaz; diğer bölümün kaydı bu bölümü ezmez.
    expect((await owner.put('/account/settings', { handoverDays: 999 })).status).toBe(422);
    expect((await owner.put('/settings/quotes', { validityDays: 'çok' })).status).toBe(422);
    expect((await owner.get('/account/settings')).body).toMatchObject({ handoverDays: 5, iban: 'TR330006100519786457841326' });
    // Yetkisiz kişi eksik gövdeyle de değiştiremez.
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 900 00 07');
    expect((await tech.client.put('/account/settings', { handoverDays: 2 })).status).toBe(403);
    expect((await tech.client.put('/settings/quotes', { validityDays: 2 })).status).toBe(403);
  });

  it('backend-para-16: aynı anda farklı ayar bölümlerini kaydeden iki kişi birbirinin kaydını ezmez', async () => {
    const [a, b, c] = await Promise.all([
      owner.put('/account/settings', { handoverDays: 9 }),
      owner.put('/settings/quotes', { validityDays: 21 }),
      owner.put('/settings/contracts', { renewalWarningDays: 45 }),
    ]);
    expect([a.status, b.status, c.status]).toEqual([200, 200, 200]);
    expect((await owner.get('/account/settings')).body.handoverDays).toBe(9);
    expect((await owner.get('/settings/quotes')).body.validityDays).toBe(21);
    expect((await owner.get('/settings/contracts')).body.renewalWarningDays).toBe(45);
  });
});
