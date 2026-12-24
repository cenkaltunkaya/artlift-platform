import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/** Denetim 24.12.2026, marka grubu: kurumsal kimlik (logo, renk, başlık/düğme hiyerarşisi) kuralları. */

/** /me yanıtındaki firma logosunu değiştirir (ayar değiştirmeden iki durumu da denemek için). */
async function withTenantLogo(page: Page, logoUrl: string | null) {
  await page.route('**/api/v1/me', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, tenant: { ...body.tenant, logoUrl } } });
  });
}

test.describe('marka-03: yan menüdeki logo firma ayarından gelir', () => {
  test('logo yüklüyse o gösterilir (koyu zeminde beyaz kutuda), yoksa hazır logo', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginOwner(page);
    await withTenantLogo(page, '/logo.svg?firma=1');
    await page.goto('/');
    const logo = page.locator('aside img[data-brand-logo]').first();
    await expect(logo).toHaveAttribute('data-brand-logo', 'tenant');
    await expect(logo).toHaveAttribute('src', '/logo.svg?firma=1');
    await expect(logo).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    expect((await logo.boundingBox())!.height).toBeGreaterThanOrEqual(40);

    await page.unroute('**/api/v1/me');
    await withTenantLogo(page, null);
    await page.goto('/');
    await expect(page.locator('aside img[data-brand-logo]').first()).toHaveAttribute('src', '/logo-white.svg');
  });
});
