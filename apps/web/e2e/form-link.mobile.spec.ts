import { expect, test } from '@playwright/test';

// SMS'le giden form bağlantısı (Cenk 23.12.2026): telefonda okunur sayfa, yazıcı ve PDF; geçersiz bağlantıda düz hata yazısı yok.
test('form bağlantısı: örnek bakım formu telefonda okunur sayfa açar, yazdır ve PDF var', async ({ page }) => {
  await page.goto('/f/ornek-bakim-formu');
  await expect(page).toHaveURL(/\/belge\/ornek-bakim-formu$/);
  await expect(page.getByRole('heading', { name: 'BK-ÖRNEK' })).toBeVisible();
  await expect(page.getByText('Bu bir örnek belgedir.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Yazdır' })).toBeVisible();
  const pdf = page.getByRole('link', { name: 'PDF' });
  await expect(pdf).toHaveAttribute('href', '/api/v1/public/forms/ornek-bakim-formu/pdf');
  const res = await page.request.get('/api/v1/public/forms/ornek-bakim-formu/pdf');
  expect(res.headers()['content-type']).toBe('application/pdf');
  // Kontrol listesi grupları kapalı gelir; biri açılınca maddeler görünür.
  const group = page.getByRole('button', { name: /Kabin kontrolleri/ });
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await group.click();
  await expect(page.getByText('Fotosel kontrolü')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test('form bağlantısı: geçersiz anahtarda sade "açılamıyor" sayfası', async ({ page }) => {
  await page.goto('/f/abcdefghijklmnop');
  await expect(page.getByRole('heading', { name: 'Bu belge açılamıyor' })).toBeVisible();
  await expect(page.getByText('NOT_FOUND')).toHaveCount(0);
});
