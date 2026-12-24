import { expect, test } from '@playwright/test';
import { istanbulMonth, loginOwner } from './helpers';

/** Ar-Ge tur 9: patronun ay özeti — Raporlar'dan açılır, Kopyala WhatsApp metni üretir, telefonda taşmaz. */
test('ay özeti: raporlardan açılır, kopyalanır, telefonda taşmaz', async ({ page, context }) => {
  test.setTimeout(90_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await loginOwner(page);
  await page.goto('/reports');
  await page.getByRole('link', { name: /Ay özeti/ }).click();
  await expect(page).toHaveURL(/\/reports\/month-overview$/);
  await expect(page.getByRole('heading', { name: 'Ay özeti' })).toBeVisible();
  await expect(page.getByText('Gerçek kâr').first()).toBeVisible();
  await page.getByRole('button', { name: 'Kopyala' }).click();
  await expect(page.getByText('Özet kopyalandı.', { exact: false })).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/ay özeti\nBakım: \d+\/\d+ yapıldı/);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Ay özeti' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.getByLabel('Ay', { exact: true }).fill(istanbulMonth(-2));
  await expect(page.getByText('Geçmiş ay:', { exact: false })).toBeVisible();
});

test('ana sayfada yetkiliye küçük "Bu ay" bağlantısı', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Ay özetini aç' }).click();
  await expect(page).toHaveURL(/\/reports\/month-overview$/);
});
