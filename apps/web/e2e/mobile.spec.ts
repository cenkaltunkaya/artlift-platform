import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

test('telefon ekranında menü açılır ve sayfalar yatay taşmaz', async ({ page }) => {
  await loginOwner(page);
  for (const path of ['/', '/users', '/roles', '/settings', '/profile', '/audit', '/customers', '/customers/new', '/elevators', '/elevators/new', '/import', '/on-call', '/field', '/maintenance', '/faults', '/faults/new', '/field/faults', '/portal-users', '/stock/materials', '/stock/materials/new', '/stock/materials/import', '/stock/depots', '/stock/movements', '/stock/movements/new', '/stock/count', '/stock/my']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${path} yatay taşıyor`).toBeLessThanOrEqual(0);
  }
  await page.getByRole('button', { name: 'Menüyü aç' }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'Roller ve yetkiler' }).click();
  await expect(page).toHaveURL(/\/roles$/);
});
