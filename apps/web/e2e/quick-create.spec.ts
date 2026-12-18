import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

// Tasarım 28. tur: her sayfadan tek tıkla kayıt açma (Cenk 18.12, kullanıcı denemesi).
test('hızlı oluştur: üst çubuktan teklif türü seçilir, Alt+N ve Ctrl+K ile açılır', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/faults');
  await page.getByRole('button', { name: /Hızlı oluştur/ }).click();
  const panel = page.getByRole('dialog', { name: 'Hızlı oluştur' });
  await expect(panel.getByRole('link', { name: 'Arıza aç' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Cari ekle' })).toBeVisible();
  await panel.getByRole('link', { name: /Revizyon/ }).click();
  await expect(page).toHaveURL(/\/quotes\/new\?type=REVISION/);
  await expect(page.getByRole('radio', { name: 'Revizyon' })).toHaveAttribute('aria-checked', 'true');

  // Alt+N her sayfada menüyü açar.
  await page.keyboard.press('Alt+KeyN');
  await expect(page.getByRole('dialog', { name: 'Hızlı oluştur' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Genel aramada "arıza aç" yazınca komut çıkar.
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Genel arama' }).fill('arıza aç');
  await expect(page.getByRole('group', { name: 'Hızlı oluştur' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/faults\/new$/);
});

test('hızlı oluştur: telefonda alt çubuğun ortasındaki + alttan sayfa açar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginOwner(page);
  const tabs = page.getByRole('navigation', { name: 'Hızlı geçiş' });
  await tabs.getByRole('button', { name: /Hızlı oluştur/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Hızlı oluştur' });
  await expect(sheet.getByRole('link', { name: /Bakım/ })).toBeVisible();
  await sheet.getByRole('link', { name: 'Tahsilat al' }).click();
  await expect(page).toHaveURL(/\/account\/payments\/new/);
  await expect(sheet).toHaveCount(0);
});
