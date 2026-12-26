import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, resetOwnerLocale } from './helpers';

/**
 * Cenk 22.12.2026 (iPhone): (1) dil Ayarlar'da, kalıcı; (2) Profilim'den fotoğraf; (3) avatardan açılan Profilim'den
 * üstteki "‹ Geri" ile dönüş. Telefon genişliği 390 px.
 */
async function phone(browser: Browser) {
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await loginOwner(page);
  return { ctx, page };
}

/** Dikdörtgen, renkli bir PNG (kırpma kare olmalı). */
async function samplePng(page: Page) {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 900;
    c.height = 600;
    const x = c.getContext('2d')!;
    x.fillStyle = '#e11d48';
    x.fillRect(0, 0, 900, 600);
    x.fillStyle = '#2563eb';
    x.fillRect(300, 100, 300, 400);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  return Buffer.from(b64, 'base64');
}

test('avatar → Profilim → üstteki Geri ile gelinen sayfaya dönülür; menü dışına dokununca kapanır', async ({ browser }) => {
  const { ctx, page } = await phone(browser);
  await page.goto('/quotes');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // Kişi menüsü dışına dokununca kapanır.
  await page.getByTestId('user-menu').click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.mouse.click(20, 400);
  await expect(page.getByRole('menu')).toHaveCount(0);

  await page.getByTestId('user-menu').click();
  await page.getByRole('menuitem', { name: 'Profilim' }).click();
  await expect(page).toHaveURL(/\/profile$/);
  // Geri gelinen sayfanın adını taşır (lib/nav-stack).
  const back = page.getByTestId('header-back');
  await expect(back).toHaveText('Teklif takip');
  await back.click();
  await expect(page).toHaveURL(/\/quotes$/);

  // Yeni sekmede doğrudan açılan Profilim'de de Geri var (gelinen sayfa yok: ana sayfaya döner).
  const tab = await ctx.newPage();
  await tab.goto('/profile');
  await expect(tab.getByTestId('header-back')).toHaveText('Ana sayfa');
  await tab.getByTestId('header-back').click();
  await expect(tab).toHaveURL(/:\d+\/$/);
  await ctx.close();
});

test('dil Ayarlar > Dil bölümünden değişir; hesapta kalır, başka cihazda da aynı gelir', async ({ browser }) => {
  const { ctx, page } = await phone(browser);
  // Üst çubukta dil düğmesi yok.
  await expect(page.locator('header').getByRole('button', { name: /Dil|TR/ })).toHaveCount(0);
  await page.goto('/settings');
  // Dil en altta, kapalı bölüm (Cenk 23.12.2026).
  await page.getByRole('button', { name: 'Dil', exact: true }).click();
  // test-23: test yarıda düşse de ortak hesap İngilizce kalmasın.
  try {
    await page.getByRole('radiogroup', { name: 'Dil' }).locator('label', { hasText: 'English' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();

    // Başka cihaz: çerez yok, giriş ekranı Türkçe; giriş yapınca hesaptaki dil (English) gelir.
    const other = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 } });
    const p2 = await other.newPage();
    await loginOwner(p2);
    await p2.goto('/profile');
    await expect(p2.getByRole('heading', { level: 1, name: 'My profile' })).toBeVisible();
    await p2.getByRole('radiogroup', { name: 'Language' }).locator('label', { hasText: 'Türkçe' }).click();
    await expect(p2.getByRole('heading', { level: 1, name: 'Profilim' })).toBeVisible();
    await other.close();
  } finally {
    await resetOwnerLocale(browser);
  }
  await ctx.close();
});

test('Profilim’den fotoğraf yüklenince üst çubuktaki yuvarlakta görünür; kaldırılınca baş harfler döner', async ({ browser }) => {
  const { ctx, page } = await phone(browser);
  await page.goto('/profile');
  await page.getByTestId('photo-input').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: await samplePng(page) });
  const dlg = page.getByRole('dialog', { name: 'Fotoğrafı yerleştirin' });
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByText('Fotoğrafınız kaydedildi.')).toBeVisible();

  const top = page.getByTestId('user-menu').getByTestId('avatar-photo');
  await expect(top).toBeVisible();
  await expect(top).toHaveAttribute('src', /\/api\/v1\/users\/[0-9a-f-]+\/photo\?v=/);
  // Kırpılmış ve küçültülmüş: 512×512.
  await expect.poll(() => top.evaluate((i: HTMLImageElement) => `${i.naturalWidth}x${i.naturalHeight}`)).toBe('512x512');
  // Yenilemeden sonra da (sunucudan) gelir.
  await page.reload();
  await expect(page.getByTestId('user-menu').getByTestId('avatar-photo')).toBeVisible();

  await page.getByRole('button', { name: 'Kaldır' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Kaldır' }).click();
  await expect(page.getByText('Fotoğraf kaldırıldı.')).toBeVisible();
  await expect(page.getByTestId('user-menu').getByTestId('avatar-photo')).toHaveCount(0);
  await ctx.close();
});
