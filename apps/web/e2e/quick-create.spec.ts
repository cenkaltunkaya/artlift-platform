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

test('hızlı oluştur: telefonda sayfa alt çubuğa bitişik açılır, çubuk görünür kalır, + ile kapanır (Cenk 19.12)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginOwner(page);
  const tabs = page.getByRole('navigation', { name: 'Hızlı geçiş' });
  await tabs.getByRole('button', { name: /Hızlı oluştur/ }).click();
  const sheet = page.getByTestId('quick-sheet');
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(400); // açılış animasyonu
  const nav = page.locator('nav').filter({ has: page.locator('[data-quick-tab]') });
  const s = (await sheet.boundingBox())!;
  const n = (await nav.boundingBox())!;
  // Sayfanın altı ile alt çubuğun üstü aynı çizgi; alt çubuk ekranda.
  expect(Math.abs(s.y + s.height - n.y)).toBeLessThanOrEqual(1);
  expect(n.y + n.height).toBeLessThanOrEqual(844 + 1);
  // "+" en üstte: noktasındaki öğe düğmenin kendisi; basınca sayfa kapanır.
  const plus = page.locator('[data-quick-tab]');
  await expect(plus).toHaveAttribute('aria-expanded', 'true');
  const p = (await plus.boundingBox())!;
  const top = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-quick-tab]'), [p.x + p.width / 2, p.y + p.height / 2]);
  expect(top).toBe(true);
  await plus.click();
  await expect(sheet).toHaveCount(0);
  await expect(plus).toHaveAttribute('aria-expanded', 'false');
  // Alt menüdeki başka sekme açıkken de çalışır: sayfa kapanır, sekmeye gidilir.
  await plus.click();
  await expect(sheet).toBeVisible();
  await nav.locator('a', { hasText: 'Teklif takip' }).click();
  await expect(page).toHaveURL(/\/quotes/);
  await expect(sheet).toHaveCount(0);
});
