import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

const H = { 'x-requested-with': 'artlift' };
const PASS = 'Sakin2026x';

/** QR'dan kayıt → ofis onayı → sakin girişi → portalda asansör → arıza bildirimi → ofiste görünür. */
test('sakin QR kodu ile kayıt olur, onaylanınca portaldan arıza bildirir', async ({ page, browser }) => {
  // Her koşuda tekil, harf içeren etiket: arıza araması kelimeleri numara/kod/bina alanlarında "içerir" diye arar;
  // kısa, yalnızca rakamlı etiket önceki koşuların kayıtlarıyla çakışabilir.
  const tag = `p${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  await loginOwner(page);
  const mk = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), await r.text()).toBe(201);
    return r.json();
  };
  const c = await mk('/api/v1/customers', { name: `E2E Portal Sitesi ${tag}` });
  const b = await mk('/api/v1/buildings', { customerId: c.id, name: `E2E Portal Blok ${tag}` });
  const e = await mk('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const phone = randomPhone();

  // Kayıt (oturumsuz ayrı tarayıcı)
  const ctx = await browser.newContext({ locale: 'tr-TR' });
  const r = await ctx.newPage();
  await r.goto(`/q/${e.code}`);
  await r.getByRole('link', { name: /Bu binada oturuyor veya çalışıyor musunuz/ }).click();
  await expect(r.getByText(`E2E Portal Blok ${tag} binası için kayıt`)).toBeVisible();
  await r.getByRole('radio', { name: /Sakin/ }).click();
  await r.getByLabel('Ad', { exact: true }).fill('Ayşe');
  await r.getByLabel('Soyad').fill(`Sakin${tag}`);
  await r.getByLabel('Cep telefonu').fill(phone);
  await r.getByLabel('Şifre', { exact: true }).fill(PASS);
  await r.getByRole('checkbox').check();
  await r.getByRole('button', { name: 'Kayıt ol' }).click();
  await expect(r.getByRole('heading', { name: 'Kaydınız alındı' })).toBeVisible();

  // Onay gelmeden giriş yapılamaz.
  await r.goto('/login');
  await r.getByLabel('Telefon numarası').fill(phone);
  await r.getByLabel('Şifre', { exact: true }).fill(PASS);
  await r.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(r.getByText(/henüz onaylanmadı/)).toBeVisible();

  // Ofis onayı (binanın yöneticisi yok)
  await page.goto('/portal-users');
  const row = page.locator('li', { hasText: `Ayşe Sakin${tag}` });
  await row.getByRole('button', { name: 'Onayla' }).click();
  await expect(page.getByText(/Kayıt onaylandı/)).toBeVisible();

  // Sakin girişi → portal
  await r.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(r).toHaveURL(/\/portal$/, { timeout: 15_000 });
  await expect(r.getByRole('heading', { name: 'Merhaba Ayşe' })).toBeVisible();
  await expect(r.getByRole('link', { name: 'Roller ve yetkiler' })).toHaveCount(0);
  await r.getByRole('link', { name: 'Arıza bildir' }).click();
  await r.getByLabel('Ne oldu?').fill('Kapı kapanmıyor');
  await r.getByRole('button', { name: 'Bildirimi gönder' }).click();
  await expect(r.getByText(/Bildiriminiz alındı \(AR-\d{4}-\d{4}\)/)).toBeVisible();
  await ctx.close();

  // Ofiste arıza listesinde
  await page.goto('/faults');
  await page.getByLabel('Arıza no, asansör, bina veya cari ara').fill(`E2E Portal Blok ${tag}`);
  // Liste önce süzülmeden gelir (önceki koşuların arızalarıyla); arama uygulanınca tek sonuç kalmalı.
  // toHaveCount yeniden dener; doğrudan getByText çoklu eşleşmede beklemeden düşüyordu.
  await expect(page.getByText('Kapı kapanmıyor')).toHaveCount(1);
  await expect(page.getByRole('link', { name: new RegExp(`E2E Portal Blok ${tag}`) })).toContainText('Kapı kapanmıyor');

  // Detayda arızanın portaldan geldiği okunur bir metinle yazar (çeviri anahtarı görünmez).
  await page.getByRole('link', { name: new RegExp(`E2E Portal Blok ${tag}`) }).click();
  await expect(page.getByText('müşteri portalından bildirildi')).toBeVisible();
  await expect(page.getByText('faults.source.PORTAL')).toHaveCount(0);
});
