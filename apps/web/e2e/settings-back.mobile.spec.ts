import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';
import { swipeX } from './touch';

/**
 * Cenk 23.12 (iPhone): Ayarlar'dan açılan alt sayfalardan (Roller ve yetkiler vb.) geri Ayarlar'a dönülür.
 * Üst çubukta hamburger yerine "‹ Ayarlar"; soldan çekme de aynı yere gider; doğrudan adresle açılınca da Ayarlar.
 */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const headerBack = (page: Page) => page.getByTestId('header-back');
const h1 = (page: Page) => page.getByRole('heading', { level: 1 });

const swipe = (page: Page) => swipeX(page);

test.beforeEach(async ({ page }) => {
  await loginOwner(page);
});

test('Ayarlar > Roller ve yetkiler: üstteki ‹ Ayarlar ve soldan çekme Ayarlar’a döner', async ({ page }) => {
  await page.goto('/settings');
  await expect(h1(page)).toHaveText(/Ayarlar/);
  await page.getByRole('link', { name: /Roller ve yetkiler/ }).first().click();
  await expect(page).toHaveURL(/\/roles$/);
  await expect(h1(page)).toHaveText(/Roller ve yetkiler/);
  await expect(headerBack(page)).toHaveText('Ayarlar');
  await headerBack(page).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(h1(page)).toHaveText(/Ayarlar/);
  // Ayarlar menü sayfası: geri düğmesi yok.
  await expect(headerBack(page)).toHaveCount(0);

  // Soldan çekme
  await page.getByRole('link', { name: /Roller ve yetkiler/ }).first().click();
  await expect(page).toHaveURL(/\/roles$/);
  await expect(headerBack(page)).toHaveText('Ayarlar');
  await swipe(page);
  await expect(page).toHaveURL(/\/settings$/);
});

test('doğrudan adresle açılan Ayarlar alt sayfaları ve raporlar sabit üst sayfaya döner', async ({ page }) => {
  for (const path of ['/roles', '/system/backups', '/system/diagnostics', '/import']) {
    await page.goto(path);
    await expect(headerBack(page)).toHaveText('Ayarlar');
  }
  await page.goto('/roles');
  await headerBack(page).click();
  await expect(page).toHaveURL(/\/settings$/);

  // Raporlar listesinden açılan bir rapor: ‹ Raporlar
  await page.goto('/reports/fault-durations');
  await expect(headerBack(page)).toHaveText('Raporlar');
  await headerBack(page).click();
  await expect(page).toHaveURL(/\/reports$/);
  await expect(headerBack(page)).toHaveCount(0);

  // Onaylar kutusundan açılan sayfa: ‹ Onaylar
  await page.goto('/field-unprocessed');
  await expect(headerBack(page)).toHaveText('Onaylar');
});
