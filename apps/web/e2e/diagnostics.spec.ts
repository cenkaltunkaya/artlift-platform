import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Sorunları tara (21.12.2026; mimari 15.10). Sahip Ayarlar'dan açar, bölüm seçip tarar, sonuçları görür. Tarama yalnız
 * bakar; bu test hiçbir düzeltme yapmaz.
 */
const SHOTS = process.env.E2E_SCREENSHOT_DIR;
async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, name), fullPage: true });
}

test.use({ actionTimeout: 15_000 });

test('sahip Ayarlar > Sorunları tara: seçilen bölüm ve tüm sistem taranır', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/settings');
  await page.getByRole('main').getByRole('link', { name: /Sorunları tara/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sorunları tara' })).toBeVisible();
  await expect(page.getByText('Tarama yalnız bakar, hiçbir şeyi değiştirmez.', { exact: false })).toBeVisible();

  // Yalnız Stok bölümü
  await page.getByRole('group', { name: 'Hangi bölümler taransın?' }).getByRole('button', { name: 'Stok', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Seçilenleri tara (1)' })).toBeVisible();
  await page.getByRole('button', { name: 'Seçilenleri tara (1)' }).click();
  const stock = page.locator('[data-section="stock"]');
  await expect(stock).toBeVisible();
  await expect(stock.locator('[data-check="stock.balance_mismatch"]')).toHaveAttribute('data-status', 'OK');
  await expect(page.locator('[data-section="server"]')).toHaveCount(0);

  // Tümü: seçimi kaldır, tara
  await page.getByRole('group', { name: 'Hangi bölümler taransın?' }).getByRole('button', { name: 'Stok', exact: true }).click();
  await page.getByRole('button', { name: /Yeniden tara|Tümünü tara/ }).click();
  await expect(page.locator('[data-section="server"]')).toBeVisible();
  await expect(page.locator('[data-check="server.database"]')).toHaveAttribute('data-status', 'OK');
  // Tohum yetkilisinde iki adımlı doğrulama kapalı: uyarı ve "Ne yapmalı?" görünür
  const tfa = page.locator('[data-check="users.owner_2fa"]');
  await expect(tfa).toHaveAttribute('data-status', 'WARN');
  await expect(tfa.getByText('Ne yapmalı?')).toBeVisible();
  await shot(page, 'sorunlari-tara.png');
});
