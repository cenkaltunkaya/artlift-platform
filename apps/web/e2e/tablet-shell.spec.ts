import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Tablet çerçevesi (denetim 24.12.2026): telefon < 768 alt sekme çubuğu; tablet 768-1279 dar kenar şeridi;
 * bilgisayar ≥ 1280 tam yan menü. Hiçbir genişlikte iki menü birden görünmez, sayfa yana taşmaz.
 */
const noOverflow = async (page: import('@playwright/test').Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test('ekran-tablet-13: dikey tablette alt çubuk yok, tek menü kenar şeridinde', async ({ page }) => {
  await loginOwner(page);
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('/customers');
  const rail = page.getByTestId('tablet-rail');
  await expect(rail).toBeVisible();
  expect((await rail.boundingBox())!.width).toBe(72);
  // Telefonun alt sekme çubuğu ve üstteki ikinci menü düğmesi yok.
  await expect(page.locator('nav.fixed.bottom-0')).toBeHidden();
  await expect(page.locator('header').getByRole('button', { name: 'Menüyü aç' })).toBeHidden();
  // Dokunma alanları en az 44 px.
  for (const el of await rail.locator('a, button').all()) expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await noOverflow(page);
  // Menü: tam menü çekmece olarak açılır, seçince kapanır.
  await rail.getByRole('button', { name: 'Menüyü aç' }).click();
  const drawer = page.getByRole('dialog', { name: 'Ana menü' });
  await expect(drawer).toBeVisible();
  await drawer.getByRole('link', { name: 'Ana sayfa' }).click();
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/\/$/);
});

test('telefonda alt çubuk, bilgisayarda tam yan menü aynen durur', async ({ page }) => {
  await loginOwner(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/customers');
  await expect(page.getByTestId('tablet-rail')).toBeHidden();
  await expect(page.locator('nav.fixed.bottom-0')).toBeVisible();
  await noOverflow(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByTestId('tablet-rail')).toBeHidden();
  await expect(page.locator('nav.fixed.bottom-0')).toBeHidden();
  await expect(page.locator('aside').filter({ has: page.getByRole('navigation', { name: 'Ana menü' }) })).toBeVisible();
});

test('ekran-tablet-02: yatay tablette yan menü dar şerit, içerik dikeydekinden geniş', async ({ page }) => {
  await loginOwner(page);
  const contentWidth = async () => (await page.locator('#main > div').boundingBox())!.width;
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('/customers');
  await expect(page.getByTestId('tablet-rail')).toBeVisible();
  const portrait = await contentWidth();
  for (const width of [1024, 1180]) {
    await page.setViewportSize({ width, height: 768 });
    await expect(page.getByTestId('tablet-rail')).toBeVisible();
    // Tam (256 px) yan menü bu genişlikte yok.
    await expect(page.locator('aside').filter({ has: page.getByRole('navigation', { name: 'Ana menü' }) })).toBeHidden();
    expect(await contentWidth()).toBeGreaterThan(portrait);
    await noOverflow(page);
  }
  // 1024'te içerik en az 880 px (eskiden 704).
  await page.setViewportSize({ width: 1024, height: 768 });
  expect(await contentWidth()).toBeGreaterThanOrEqual(880);
});

test('ekran-tablet-03: yatay tablette başlık ve süzgeç alçak; liste ilk ekranda başlar', async ({ page }) => {
  await loginOwner(page);
  await page.setViewportSize({ width: 1024, height: 768 });
  for (const path of ['/faults', '/maintenance', '/elevators']) {
    await page.goto(path);
    const bar = page.getByTestId('mobile-filter-bar');
    await expect(bar).toBeVisible();
    // Koyu başlık + tek satır süzgeç ekranın üst yarısında biter (eskiden süzgeçler 3-4 satırdı, liste 600+ px'te başlıyordu).
    const box = (await bar.boundingBox())!;
    expect(box.y + box.height, path).toBeLessThan(path === '/maintenance' ? 620 : 420);
    await noOverflow(page);
  }
  // Bilgisayarda süzgeç satırı eskisi gibi açık durur.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/faults');
  await expect(page.getByRole('tablist').first()).toBeVisible();
  await expect(page.getByTestId('mobile-filter-bar')).toBeHidden();
});
