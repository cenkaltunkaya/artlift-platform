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
