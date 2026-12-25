import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/** Denetim 24.12.2026, marka grubu (telefon). */
test.describe('marka-02: telefonda üst çubukta firma logosu', () => {
  test('logo görünür, ana sayfaya götürür ve sayfayı yana taşırmaz', async ({ page }) => {
    await loginOwner(page);
    await page.goto('/faults');
    const logo = page.getByTestId('topbar-logo');
    await expect(logo).toBeVisible();
    const box = (await logo.locator('img:visible').boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(24);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await logo.click();
    await expect(page).toHaveURL(/\/$/);
  });
});

test('üst çubukta menü düğmesi yok: logo en solda, menüyü alt çubuktaki Menü açar (Cenk 26.12.2026)', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/');
  const header = page.locator('[data-shell-header]');
  const logo = (await header.getByTestId('topbar-logo').locator('img:visible').boundingBox())!;
  expect(logo.x).toBeLessThanOrEqual(20);
  await expect(header.getByRole('button', { name: 'Menüyü aç' })).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Hızlı geçiş' }).getByRole('button', { name: /^Menü/ }).click();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Ana sayfa' }).first()).toBeVisible();
});

test('üst çubukta arama simgesi bildirimin hemen solunda durur (Cenk 25.12.2026)', async ({ page }) => {
  await loginOwner(page);
  // Ana sayfa (menü + logo) ve geri düğmeli kayıt sayfası.
  for (const path of ['/', '/faults/new']) {
    await page.goto(path);
    const header = page.locator('[data-shell-header]');
    const search = (await header.getByRole('button', { name: 'Ara', exact: false }).first().boundingBox())!;
    const bell = (await header.getByRole('button', { name: /Bildirim/ }).boundingBox())!;
    expect(bell.x - (search.x + search.width), path).toBeGreaterThanOrEqual(0);
    expect(bell.x - (search.x + search.width), path).toBeLessThanOrEqual(12);
  }
});

test.describe('marka-12: malzeme kaydı telefonda sağa taşmaz', () => {
  test('"Depolardaki miktar" kutusu ekrana sığar (dar ızgarada kısalır)', async ({ page }) => {
    await loginOwner(page);
    const list = await (await page.request.get('/api/v1/materials?limit=50', { headers: { 'x-requested-with': 'artlift' } })).json();
    const items: { id: string }[] = list.items ?? [];
    test.skip(items.length === 0, 'malzeme yok');
    // Kutunun kendisi ekrandan geniş olamaz: uzun depo adı/kullanıcı adı kısaltılır (ızgara öğesi min-w-0).
    for (const m of items.slice(0, 5)) {
      await page.goto(`/stock/materials/${m.id}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), m.id).toBe(0);
    }
  });
});
