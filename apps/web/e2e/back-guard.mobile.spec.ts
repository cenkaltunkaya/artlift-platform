import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Telefonun geri tuşu (denetim 24.12.2026): adımlı formda bir önceki adıma döner, yazılanlar silinmez (ekran-telefon-01);
 * açık menü / Hızlı oluştur penceresi kapanır, sayfa yerinde kalır (ekran-telefon-02).
 */
test.use({ viewport: { width: 390, height: 844 }, actionTimeout: 15_000 });

test('ekran-telefon-01: adımlı formda geri tuşu bir önceki adıma döner, yazılanlar durur', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/customers');
  await page.getByRole('link', { name: /Yeni cari/ }).first().click();
  await page.waitForURL(/\/customers\/new/);
  const name = page.locator('input[name="name"]');
  await name.fill('Geri Tuşu Deneme Sitesi');
  await expect(page.locator('ol[aria-label^=\"Adım 1 /\"]')).toBeVisible();
  await page.getByRole('button', { name: 'İleri' }).click();
  await expect(page.locator('ol[aria-label^=\"Adım 2 /\"]')).toBeVisible();
  await page.getByRole('button', { name: 'İleri' }).click();
  await expect(page.locator('ol[aria-label^=\"Adım 3 /\"]')).toBeVisible();
  // Geri tuşu: formdan çıkmaz, 2. adıma döner.
  await page.goBack();
  await expect(page.locator('ol[aria-label^=\"Adım 2 /\"]')).toBeVisible();
  await expect(page).toHaveURL(/\/customers\/new/);
  await page.goBack();
  await expect(page.locator('ol[aria-label^=\"Adım 1 /\"]')).toBeVisible();
  await expect(page).toHaveURL(/\/customers\/new/);
  await expect(name).toHaveValue('Geri Tuşu Deneme Sitesi');
  // İlk adımda geri her zamanki gibi listeye döner.
  await page.goBack();
  await expect(page).toHaveURL(/\/customers$/);
});

test('ekran-telefon-01: üst çubuktaki geri de önce adımı geri alır; ekrandaki Geri sonrası tek geri tuşu çıkar', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/customers');
  await page.getByRole('link', { name: /Yeni cari/ }).first().click();
  await page.waitForURL(/\/customers\/new/);
  await page.locator('input[name="name"]').fill('Geri Tuşu İki');
  await page.getByRole('button', { name: 'İleri' }).click();
  await expect(page.locator('ol[aria-label^=\"Adım 2 /\"]')).toBeVisible();
  await page.getByTestId('header-back').click();
  await expect(page.locator('ol[aria-label^=\"Adım 1 /\"]')).toBeVisible();
  await expect(page).toHaveURL(/\/customers\/new/);
  // İleri, sonra ekrandaki Geri: ilk adımdayız; telefonun geri tuşu tek basışta listeye döner.
  await page.getByRole('button', { name: 'İleri' }).click();
  await expect(page.locator('ol[aria-label^=\"Adım 2 /\"]')).toBeVisible();
  await page.getByRole('button', { name: 'Geri', exact: true }).click();
  await expect(page.locator('ol[aria-label^=\"Adım 1 /\"]')).toBeVisible();
  await page.waitForTimeout(600);
  await page.goBack();
  await expect(page).toHaveURL(/\/customers$/);
});

test('ekran-telefon-02: Menü ve Hızlı oluştur geri tuşuyla kapanır, sayfa yerinde kalır', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/customers');
  await page.goto('/quotes');
  const bar = page.locator('nav.fixed.bottom-0');
  // Menü
  await bar.getByRole('button', { name: /Menü/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Ana menü' });
  await expect(drawer).toBeVisible();
  await page.goBack();
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/\/quotes$/);
  // Hızlı oluştur (+)
  await bar.getByRole('button', { name: 'Hızlı oluştur' }).click();
  const sheet = page.getByTestId('quick-sheet');
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/\/quotes$/);
  // × ile kapatınca geçmişte artık adım kalmaz: tek geri tuşu önceki sayfaya döner.
  await bar.getByRole('button', { name: /Menü/ }).click();
  await expect(drawer).toBeVisible();
  // Tam ekran menüde × alt çubuktaki "Menü" düğmesidir (Cenk 26.12.2026).
  await page.locator('[data-tabbar] button', { hasText: 'Menü' }).click();
  await expect(drawer).toBeHidden();
  await page.waitForTimeout(600);
  await page.goBack();
  await expect(page).toHaveURL(/\/customers$/);
});

test('ekran-telefon-02: menüden sayfa açınca geri tuşu bir önceki sayfaya döner (arada boş adım kalmaz)', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/quotes');
  await page.locator('nav.fixed.bottom-0').getByRole('button', { name: /Menü/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Ana menü' });
  await drawer.getByRole('button', { name: 'Genel' }).click();
  await drawer.getByRole('link', { name: 'Görevler' }).click();
  await expect(page).toHaveURL(/\/tasks/);
  await expect(drawer).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(/\/quotes$/);
  await expect(drawer).toBeHidden();
});
