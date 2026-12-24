import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

const H = { 'x-requested-with': 'artlift' };

/**
 * Ar-Ge 19.12: Ayarlar'daki firma rengi panelde uygulanmıyordu (belirteç html'de çözülüyordu).
 * Renk tüm düğmelere ve seçili menüye geçer; açık renkte düğme yazısı koyu olur.
 */
test('firma rengi panele uygulanır; açık renkte düğme yazısı koyu', async ({ page }) => {
  await loginOwner(page);
  const original = await (await page.request.get('/api/v1/settings', { headers: H })).json();
  const put = (primaryColor: string) => page.request.put('/api/v1/settings', { headers: H, data: { ...original, primaryColor } });
  // Liste boşken aynı bağlantı boş durum kartında da çıkar (taze veritabanı): başlıktaki düğme ölçülür.
  const primary = () => page.getByTestId('page-header-row').getByRole('link', { name: 'Yeni malzeme' });
  try {
    expect((await put('#C62828')).status()).toBe(200);
    await page.goto('/stock/materials');
    await expect(primary()).toHaveCSS('background-color', 'rgb(198, 40, 40)');
    await expect(primary()).toHaveCSS('color', 'rgb(255, 255, 255)');

    expect((await put('#F2C200')).status()).toBe(200);
    await page.goto('/stock/materials');
    await expect(primary()).toHaveCSS('background-color', 'rgb(242, 194, 0)');
    await expect(primary()).toHaveCSS('color', 'rgb(35, 31, 32)');

    // Ayar ekranında örnek düğme ve okunurluk uyarısı.
    await page.goto('/settings#appearance');
    const input = page.locator('input[name="primaryColor"]');
    await input.fill('#E53935');
    await expect(page.getByText('Bu renk ne beyaz ne koyu yazıyla rahat okunuyor.', { exact: false })).toBeVisible();
    await expect(page.getByTestId('brand-preview')).toHaveCSS('background-color', 'rgb(229, 57, 53)');
  } finally {
    await put(original.primaryColor ?? '#3E6CBD');
  }
});
