import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

// Cenk 27.12.2026: telefonda liste kayarken arama ve süzgeç alanı üst çubuğun altında sabit kalır, yalnız kayıtlar kayar.
const bar = (page: Page) => page.locator('[data-list-bar]').first();
const topOf = async (page: Page) => Math.round((await bar(page).boundingBox())!.y);
const headerBottom = (page: Page) => page.locator('[data-shell-header]').evaluate((e) => Math.round(e.getBoundingClientRect().bottom));
/** Boş veritabanında da kaydırılabilsin diye liste kutusu uzatılır (bar onun içinde yapışır). */
const tall = (page: Page) => page.addStyleTag({ content: ':has(> [data-list-bar]){min-height:2600px !important}' });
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

const PAGES = [
  '/quotes', '/maintenance', '/faults', '/customers', '/elevators', '/contracts', '/work-orders', '/account', '/account/payments', '/calls', '/contacts',
  '/customer-messages', '/field', '/inspections', '/messages', '/portal-users', '/staff', '/staff/assets', '/stock/materials', '/stock/movements', '/stock/purchase-orders',
  '/stock/suppliers', '/tasks', '/users', '/contracts/uncovered', '/deleted',
];

test('bütün listelerde arama alanı sabit kalır, kayıtlar altından kayar', async ({ page }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  for (const path of PAGES) {
    await test.step(path, async () => {
      await page.goto(path);
      await expect(bar(page)).toBeVisible();
      await tall(page);
      const at = (await headerBottom(page)) - 1;
      await page.evaluate(() => window.scrollTo(0, 1100));
      await expect(bar(page)).toHaveAttribute('data-stuck');
      await expect.poll(() => topOf(page), { message: path }).toBe(at);
      expect((await bar(page).boundingBox())!.height, path).toBeLessThanOrEqual(175);
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(bar(page)).not.toHaveAttribute('data-stuck');
    });
  }
});

test('bant geri çekince arama alanının üstüne iner; yeniden inince arama üstte kalır', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/quotes');
  await expect(bar(page)).toBeVisible();
  await tall(page);
  const at = (await headerBottom(page)) - 1;
  await scrollBy(page, 900);
  await expect.poll(() => topOf(page)).toBe(at);
  await scrollBy(page, -80);
  const band = page.locator('[data-page-header]').first();
  await expect(band).toHaveAttribute('data-pin', 'shown');
  await expect.poll(async () => Math.round((await bar(page).boundingBox())!.y - ((await band.boundingBox())!.y + (await band.boundingBox())!.height))).toBeGreaterThanOrEqual(6);
  await scrollBy(page, 60);
  await expect.poll(() => topOf(page)).toBe(at);
});

test('listenin ortasında arama yapınca kutu yerinden oynamaz, liste baştan görünür', async ({ page }) => {
  await loginOwner(page);
  const tag = Date.now().toString().slice(-6);
  await Promise.all(
    Array.from({ length: 14 }, async (_, i) => {
      const r = await page.request.post('/api/v1/customers', { headers: { 'x-requested-with': 'artlift' }, data: { name: `E2E Sabit ${tag}-${i}` } });
      expect(r.status()).toBe(201);
    }),
  );
  await page.goto('/customers');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(1300);
  await page.evaluate(() => window.scrollTo(0, 700));
  await expect(bar(page)).toHaveAttribute('data-stuck');
  await expect.poll(async () => (await topOf(page)) - (await headerBottom(page))).toBe(-1);
  const at = await topOf(page);
  const box = bar(page).locator('input[type=search]');
  await box.click();
  // iPhone'da "Bu görünümü kaydet" satırı belirince kaydırma olayı ölçümden önce gelebiliyor: o sıra burada kesin kurulur.
  await page.evaluate(() => new MutationObserver(() => window.dispatchEvent(new Event('scroll'))).observe(document.body, { childList: true, subtree: true }));
  await box.pressSequentially('zzz-olmayan-cari');
  await expect(page.getByTestId('clear-search')).toBeVisible();
  await expect(page.getByTestId('clear-search')).toBeInViewport();
  await expect(box).toBeFocused();
  expect(Math.abs((await topOf(page)) - at)).toBeLessThanOrEqual(1);
  await bar(page).getByTestId('search-x').click();
  await expect(box).toHaveValue('');
  expect(Math.abs((await topOf(page)) - at)).toBeLessThanOrEqual(1);
});
