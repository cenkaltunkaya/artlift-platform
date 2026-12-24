import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/** Sayfadaki geri düğmesi gelinen kaydın adını taşıyabilir (22.12): kayıt bağlantısı ondan ayrılır. */
const notBack = (page: Page) => page.locator(':not([data-testid="back-link"])');
const H = { 'x-requested-with': 'artlift' };

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

/**
 * 19.12 satın alma siparişi: kritik listeden tedarikçiye göre sipariş, listede "Siparişte",
 * "Teslim al" ile dolu gelen stok girişi, kısmi teslim ve kalanı teslim alınca "Geldi".
 */
test('kritik listeden sipariş, kısmi ve tam teslim', async ({ page }) => {
  test.setTimeout(150_000);
  const tag = String(Date.now()).slice(-6);
  const supplier = `E2E Tedarik ${tag}`;
  await loginOwner(page);
  await mk(page, '/api/v1/materials', { name: `E2E Sipariş kontak ${tag}`, unit: 'PIECE', criticalLevel: 10, defaultSupplier: supplier, purchasePrice: '40.00' });
  await mk(page, '/api/v1/materials', { name: `E2E Sipariş halat ${tag}`, unit: 'METER', criticalLevel: 5, defaultSupplier: supplier, reorderQuantity: 50 });
  // Başka tedarikçinin kritik malzemesi: grup seçimi (radyo düğmeleri) yalnız 2+ tedarikçi grubu varken görünür;
  // test, veritabanında önceden kaç kritik malzeme olduğuna bağlı kalmasın.
  await mk(page, '/api/v1/materials', { name: `E2E Sipariş fren ${tag}`, unit: 'PIECE', criticalLevel: 3, defaultSupplier: `E2E Diğer tedarikçi ${tag}` });

  // Kritik listeden "Sipariş oluştur": bu tedarikçinin grubu seçilir, satırlar sipariş önerisiyle dolar.
  await page.goto('/stock/materials?belowCritical=true');
  await page.getByRole('link', { name: 'Sipariş oluştur' }).click();
  await expect(page).toHaveURL(/\/stock\/purchase-orders\/new\?from=critical/);
  await page.getByRole('radio', { name: new RegExp(supplier) }).click();
  await expect(page.getByRole('combobox', { name: 'Tedarikçi' })).toHaveValue(supplier);
  await expect(page.getByLabel(`E2E Sipariş kontak ${tag} miktarı`)).toHaveValue('10');
  await expect(page.getByLabel(`E2E Sipariş halat ${tag} miktarı`)).toHaveValue('50');
  await expect(page.getByLabel(`E2E Sipariş kontak ${tag} birim fiyatı`)).toHaveValue('40,00');
  await page.getByRole('button', { name: 'Siparişi kaydet' }).click();
  await expect(page).toHaveURL(/\/stock\/purchase-orders\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/SAS-\d{4}-\d{4}/);
  await expect(page.getByText('Bekliyor', { exact: true })).toBeVisible();

  // Kritik listede "Siparişte" görünür.
  await page.goto('/stock/materials?belowCritical=true');
  await page.getByPlaceholder('Kod, ad, marka veya barkod ara').fill(`kontak ${tag}`);
  const row = page.getByRole('row', { name: new RegExp(`E2E Sipariş kontak ${tag}`) });
  await expect(row.getByTestId('on-order')).toHaveText(/Siparişte: 10\s*adet/);

  // Teslim al: giriş formu siparişten dolu; halattan yalnız 20 m geldi.
  await page.goto('/stock/purchase-orders');
  await page.getByRole('link', { name: /SAS-/ }).first().waitFor();
  await page.getByPlaceholder('Sipariş no veya tedarikçi ara').fill(supplier);
  await page.getByRole('link', { name: /SAS-/ }).first().click();
  await page.getByRole('link', { name: 'Teslim al' }).click();
  await expect(page.getByText(/siparişini teslim alıyorsunuz/)).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Tedarikçi' })).toHaveValue(supplier);
  await page.getByLabel(`E2E Sipariş halat ${tag} miktarı`).fill('20');
  await page.getByRole('button', { name: /Girişi kaydet|Kaydet/ }).click();
  await expect(page).toHaveURL(/\/stock\/movements\/[0-9a-f-]{36}$/);
  await page.getByRole('link', { name: /SAS-/ }).and(notBack(page)).click();
  await expect(page.getByText('Kısmen geldi', { exact: true })).toBeVisible();
  await expect(page.getByText('1/2 kalem geldi')).toBeVisible();

  // Kalanı teslim al: yalnız halatın kalan 30 m'si gelir → Geldi.
  await page.getByRole('link', { name: 'Kalanı teslim al' }).click();
  await expect(page.getByLabel(`E2E Sipariş halat ${tag} miktarı`)).toHaveValue('30');
  await expect(page.getByLabel(`E2E Sipariş kontak ${tag} miktarı`)).toHaveCount(0);
  await page.getByRole('button', { name: /Girişi kaydet|Kaydet/ }).click();
  await expect(page).toHaveURL(/\/stock\/movements\/[0-9a-f-]{36}$/);
  await page.getByRole('link', { name: /SAS-/ }).and(notBack(page)).click();
  await expect(page.getByText('Geldi', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /Teslim al/ })).toHaveCount(0);
});

/** 20.12 tedarikçi kartı: kartı olmayan addan kart açılır, kartta sipariş görünür, siparişte iletişim bilgisi çıkar. */
test('tedarikçi kartı: addan kart aç, kartta siparişler, siparişte telefon', async ({ page }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  const supplier = `E2E Kart Tedarik ${tag}`;
  await loginOwner(page);
  const depots = (await (await page.request.get('/api/v1/depots', { headers: H })).json()) as { id: string; isDefault: boolean }[];
  const central = depots.find((d) => d.isDefault)!.id;
  const m = await mk(page, '/api/v1/materials', { name: `E2E Kart malzeme ${tag}`, unit: 'PIECE', defaultSupplier: supplier });
  const po = await mk(page, '/api/v1/stock/purchase-orders', { supplier, depotId: central, lines: [{ materialId: m.id, quantity: 4 }] });

  await page.goto('/stock/purchase-orders');
  await page.getByRole('main').getByRole('link', { name: 'Çözüm ortakları' }).click();
  await expect(page).toHaveURL(/\/stock\/suppliers$/);
  await page.getByPlaceholder('Firma adı veya telefon ara').fill(tag);
  const row = page.getByRole('listitem').filter({ hasText: supplier });
  await row.getByRole('button', { name: 'Kart aç' }).click();
  await expect(page.getByLabel('Firma adı', { exact: true })).toHaveValue(supplier);
  await page.getByRole('dialog').getByLabel('Telefon').fill('0224 555 11 22');
  await page.getByRole('dialog').getByLabel('E-posta').fill('satis@e2e.test');
  await page.getByRole('button', { name: 'Firmayı kaydet' }).click();
  await expect(page).toHaveURL(/\/stock\/suppliers\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(supplier);
  await expect(page.getByRole('link', { name: new RegExp(po.number) })).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(`E2E Kart malzeme ${tag}`) })).toBeVisible();

  // Siparişte kart bağlantısı ve telefon.
  await page.getByRole('link', { name: new RegExp(po.number) }).click();
  await expect(page.getByRole('link', { name: supplier }).and(notBack(page))).toBeVisible();
  await expect(page.getByRole('link', { name: '0224 555 11 22' })).toHaveAttribute('href', 'tel:02245551122');
});
