import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

// Cenk 26.12.2026: liste yukarı kaydırılınca üst bant gizlenir, geri çekmeye başlayınca iner. Telefon 390 px.
const band = (page: Page) => page.locator('[data-page-header]').first();
const y = (page: Page) => page.evaluate(() => Math.round(window.scrollY));
/** Parmak gibi kare kare kaydırır. Döngü sayfanın içinde döner: her adımda tarayıcıya gidip gelmek yavaş makinede zaman aşımı yapıyordu. */
async function scrollBy(page: Page, total: number) {
  await page.evaluate(async (sum) => {
    for (let i = 0; i < Math.abs(sum) / 20; i++) {
      window.scrollBy(0, Math.sign(sum) * 20);
      await new Promise((r) => requestAnimationFrame(r));
    }
    await new Promise((r) => requestAnimationFrame(r));
  }, total);
}
/** Boş veritabanında da kaydırılabilsin diye bandın bulunduğu sayfa gövdesi uzatılır (bant onun içinde yapışır). */
const tall = (page: Page) => page.addStyleTag({ content: ':has(> [data-page-header]){min-height:2600px}' });

for (const path of ['/quotes', '/maintenance', '/faults', '/contracts', '/customers']) {
  test(`${path}: bant kaydırınca gizlenir, geri çekince üst çubuğun altına iner, başta yerine oturur`, async ({ page }) => {
    await loginOwner(page);
    await page.goto(path);
    const b = band(page);
    await expect(b).toBeVisible();
    await page.waitForLoadState('networkidle');
    await tall(page);
    const home = (await b.boundingBox())!;

    await scrollBy(page, 800);
    await expect(b).not.toBeInViewport();
    await expect(b).not.toHaveAttribute('data-pin');

    // Küçük titreme bandı indirmez; asıl geri çekme indirir ve sayfa zıplamaz.
    const before = await y(page);
    await scrollBy(page, -20);
    await expect(b).not.toHaveAttribute('data-pin');
    await scrollBy(page, -60);
    expect(await y(page)).toBe(before - 80);
    await expect(b).toHaveAttribute('data-pin', 'shown');
    const bar = await page.locator('[data-shell-header]').evaluate((e) => e.getBoundingClientRect().bottom);
    await expect.poll(async () => Math.round((await b.boundingBox())!.y - bar)).toBe(8);

    await scrollBy(page, 60);
    await expect(b).not.toHaveAttribute('data-pin');
    await expect(b).not.toBeInViewport();

    // Başa dönünce kendi yerinde.
    await scrollBy(page, -900);
    await expect(b).not.toHaveAttribute('data-pin');
    expect((await b.boundingBox())!.y).toBeCloseTo(home.y, 0);
  });
}

test('inen banttan süzgeç seçilince liste baştan görünür', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/quotes');
  const b = band(page);
  await expect(b.getByRole('button', { name: /Onaylanan/ })).toBeVisible();
  await tall(page);
  await scrollBy(page, 800);
  await scrollBy(page, -80);
  await expect(b).toHaveAttribute('data-pin', 'shown');
  await b.getByRole('button', { name: /Onaylanan/ }).click();
  await expect(b.getByRole('button', { name: /Onaylanan/ })).toHaveAttribute('aria-pressed', 'true');
  expect(await y(page)).toBe(0);
  await expect(b).not.toHaveAttribute('data-pin');
});

test('tablette bant kendi yerinde kalır', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1100 });
  await loginOwner(page);
  await page.goto('/faults');
  await expect(band(page)).toBeVisible();
  await tall(page);
  await scrollBy(page, 800);
  await scrollBy(page, -100);
  await expect(band(page)).not.toHaveAttribute('data-pin');
});

test('form ve rapor alt sayfasında bant yapışmaz', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/reports/exports');
  await expect(band(page)).toBeVisible();
  await page.addStyleTag({ content: '#main{min-height:2600px}' });
  await scrollBy(page, 800);
  await scrollBy(page, -100);
  await expect(band(page)).not.toHaveAttribute('data-pin');
});
