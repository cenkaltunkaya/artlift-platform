import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

const H = { 'x-requested-with': 'artlift' };

/**
 * Stok ekranları (kullanıcı denemesi 18.12, ofis): art arda malzeme girme, girişte satır tutarı ve toplamlar,
 * sayımda liste içi arama / "Farklı" süzgeci ve yarım kalan sayımın geri gelmesi.
 */
test('kaydet ve yenisini ekle, giriş toplamları, sayım süzgeci ve taslak', async ({ page }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);

  // 1) Art arda iki malzeme: kategori/birim ikinci kayıtta kalır, form boşalır.
  await page.goto('/stock/materials/new');
  await page.getByLabel('Malzeme adı').fill(`E2E Röle ${tag}`);
  await page.getByLabel('Kategori').fill(`E2E Elektrik ${tag}`);
  await page.getByLabel('Alış fiyatı').fill('100');
  await page.getByLabel('KDV (%)').fill('20');
  await page.getByRole('button', { name: 'Kaydet ve yenisini ekle' }).click();
  await expect(page.getByText(/kaydedildi \(E2E Röle/)).toBeVisible();
  await expect(page.getByLabel('Malzeme adı')).toHaveValue('');
  await expect(page.getByLabel('Malzeme adı')).toBeFocused();
  await expect(page.getByLabel('Kategori')).toHaveValue(`E2E Elektrik ${tag}`);
  await page.getByLabel('Malzeme adı').fill(`E2E Sigorta ${tag}`);
  await page.getByLabel('Alış fiyatı').fill('12,5');
  await page.getByRole('button', { name: 'Malzemeyi kaydet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: `E2E Sigorta ${tag}` })).toBeVisible();

  // 2) Giriş: seçince liste kapanır, imleç miktara gider; alış fiyatı dolu gelir; satır tutarı ve toplamlar.
  await page.goto('/stock/movements/new?type=IN');
  const search = page.getByPlaceholder('Malzeme ara ve ekle');
  await search.fill(`Röle ${tag}`);
  await page.locator('li button').filter({ hasText: `E2E Röle ${tag}` }).click();
  await expect(page.locator('li button').filter({ hasText: `E2E Sigorta ${tag}` })).toHaveCount(0);
  const qty = page.getByLabel(`E2E Röle ${tag} miktarı`, { exact: true });
  await expect(qty).toBeFocused();
  await qty.fill('3');
  await search.fill(`Sigorta ${tag}`);
  await page.locator('li button').filter({ hasText: `E2E Sigorta ${tag}` }).click();
  await page.getByLabel(`E2E Sigorta ${tag} miktarı`, { exact: true }).fill('4');
  const totals = page.getByTestId('movement-totals');
  // 3 × 100 + 4 × 12,50 = 350; KDV %20 = 70; toplam 420.
  await expect(totals).toContainText('350,00');
  await expect(totals).toContainText('70,00');
  await expect(totals).toContainText('420,00');
  // Kuruştan fazla hane kabul edilmez.
  await page.getByLabel(`E2E Sigorta ${tag} birim alış fiyatı`).fill('12,555');
  await expect(page.getByRole('button', { name: 'Girişi kaydet' })).toBeDisabled();
  await page.getByLabel(`E2E Sigorta ${tag} birim alış fiyatı`).fill('12,50');
  await page.getByRole('button', { name: 'Girişi kaydet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /SH-\d{4}-\d{4}/ })).toBeVisible();

  // 3) Sayım: arama, "Farklı" süzgeci; sayfa yenilenince yarım sayım geri gelir; "Baştan başla" temizler.
  const depots = (await (await page.request.get('/api/v1/depots?archived=false', { headers: H })).json()) as { id: string; isDefault: boolean }[];
  const def = depots.find((d) => d.isDefault) ?? depots[0]!;
  await page.goto(`/stock/count?depot=${def.id}`);
  await page.getByPlaceholder('Listede ara (ad veya kod)').fill(tag);
  await expect(page.locator('input[name^="counted-"]')).toHaveCount(2);
  await expect(page.getByLabel(`E2E Röle ${tag} sayılan miktar`)).not.toHaveAttribute('placeholder', /\d/);
  await page.getByLabel(`E2E Röle ${tag} sayılan miktar`).fill('2');
  await page.getByRole('button', { name: /^Farklı/ }).click();
  await expect(page.locator('input[name^="counted-"]')).toHaveCount(1);
  await page.reload();
  await expect(page.getByText('Yarım kalan sayımınız geri yüklendi.')).toBeVisible();
  await expect(page.getByLabel(`E2E Röle ${tag} sayılan miktar`)).toHaveValue('2');
  await page.getByRole('button', { name: 'Baştan başla' }).click();
  await expect(page.getByLabel(`E2E Röle ${tag} sayılan miktar`)).toHaveValue('');
  await page.reload();
  await expect(page.getByText('Yarım kalan sayımınız geri yüklendi.')).toHaveCount(0);
});
