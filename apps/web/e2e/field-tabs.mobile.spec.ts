import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/** Denetim 24.12.2026, ekran-telefon-03: saha listelerinde seçili sekme adreste tutulur; geri dönünce aynı sekme açılır. */
test.use({ viewport: { width: 390, height: 844 } });

test('Arızalarım: Havuz sekmesinden başka sayfaya gidip geri dönünce yine Havuz seçili', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/field/faults');
  const pool = page.getByRole('tab', { name: /^Havuz/ });
  await pool.click();
  await expect(pool).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\/field\/faults\?tab=pool$/);
  await page.goto('/profile');
  await page.goBack();
  await expect(page).toHaveURL(/\/field\/faults\?tab=pool$/);
  await expect(page.getByRole('tab', { name: /^Havuz/ })).toHaveAttribute('aria-selected', 'true');
  // Varsayılan sekme adrese yazılmaz.
  await page.getByRole('tab', { name: /^Bana atanan/ }).click();
  await expect(page).toHaveURL(/\/field\/faults$/);
});

test('Bakımlarım: Tamamlanan sekmesi adrese yazılır ve geri dönünce korunur', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/field');
  const done = page.getByRole('tab', { name: /^Tamamlanan/ });
  await done.click();
  await expect(page).toHaveURL(/\/field\?tab=done$/);
  await page.goto('/profile');
  await page.goBack();
  await expect(page.getByRole('tab', { name: /^Tamamlanan/ })).toHaveAttribute('aria-selected', 'true');
});
