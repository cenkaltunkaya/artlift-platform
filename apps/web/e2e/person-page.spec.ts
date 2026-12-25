import { expect, test } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';
import { createTech, H, loginTech, mk } from './offline-kit';

test('kişinin tek sayfası: hesap personel kartında "Giriş ve rol" sekmesi; eski bağlantı oraya geçer (urun-30)', async ({ page }) => {
  await loginOwner(page);
  const tag = String(Date.now()).slice(-6);
  const tech = await createTech(page, `Kisi${tag}`);

  // Eski hesap bağlantısı (bildirim, rapor) karttaki sekmeye geçer.
  await page.goto(`/users/${tech.id}`);
  await expect(page).toHaveURL(new RegExp(`/staff/${tech.id}\\?tab=login`));
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(`Kisi${tag}`) })).toHaveCount(1);
  await expect(page.getByRole('tab', { name: 'Giriş ve rol' })).toHaveAttribute('aria-selected', 'true');

  // Ad burada değişince kartın başlığı da yenilenir.
  await page.getByLabel('Soyad').fill(`Yeni${tag}`);
  await page.getByRole('button', { name: 'Kaydet' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(`Yeni${tag}`) })).toBeVisible();

  // Hesap işlemleri (şifre sıfırlama, pasife alma) aynı yerde.
  await page.getByRole('button', { name: 'İşlemler' }).click();
  await expect(page.getByRole('menuitem', { name: /Şifre/ })).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-masa.png` });
  await page.keyboard.press('Escape');
});

test('kişinin tek sayfası: hesap görme izni olmayan "Giriş ve rol" sekmesini görmez, hesap ucu 403 döner', async ({ page, browser }) => {
  await loginOwner(page);
  const tag = String(Date.now()).slice(-6);
  const tech = await createTech(page, `Gizli${tag}`);
  const role = await mk(page, '/api/v1/roles', { name: `E2E Kart Rolü ${tag}`, side: 'COMPANY', permissions: ['staff.read'] });
  const phone = randomPhone();
  const viewer = await mk(page, '/api/v1/users', { firstName: 'Kart', lastName: `Okur${tag}`, phone, roleAssignments: [{ roleId: role.id }] });
  const ctx = await browser.newContext({ locale: 'tr-TR' });
  const p = await ctx.newPage();
  await loginTech(p, { phone, tempPassword: viewer.tempPassword });

  // Doğrudan sekme bağlantısıyla gelse de Bilgiler açılır.
  await p.goto(`/staff/${tech.id}?tab=login`);
  await expect(p.getByRole('tab', { name: 'Bilgiler' })).toHaveAttribute('aria-selected', 'true');
  await expect(p.getByRole('tab', { name: 'Giriş ve rol' })).toHaveCount(0);
  await expect(p.getByTestId('user-account')).toHaveCount(0);
  expect((await p.request.get(`/api/v1/users/${tech.id}`, { headers: H })).status()).toBe(403);
  await ctx.close();
});
