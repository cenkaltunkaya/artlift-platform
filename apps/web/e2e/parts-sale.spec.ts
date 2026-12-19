import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

const H = { 'x-requested-with': 'artlift' };
test.use({ actionTimeout: 15_000 });

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

// Cenk 19.12.2026: depodan müşteriye parça satışı yedek parça teklifiyle; teslimde stoktan düşer, cariye borç yazılır.
test('onaylı yedek parça teklifi teslim edilince malzeme depodan düşer ve cariye borç yazılır', async ({ page }) => {
  test.setTimeout(90_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const depots = (await (await page.request.get('/api/v1/depots', { headers: H })).json()) as { id: string; isDefault: boolean }[];
  const central = depots.find((d) => d.isDefault)!.id;
  const c = await mk(page, '/api/v1/customers', { name: `E2E Parça Sitesi ${tag}` });
  const m = await mk(page, '/api/v1/materials', { name: `E2E Kapı kontağı ${tag}`, unit: 'PIECE', salePrice: 150, vatRate: 20, purchasePrice: 100 });
  await mk(page, '/api/v1/stock/movements', { type: 'IN', targetDepotId: central, supplier: 'E2E', documentNo: 'F-1', lines: [{ materialId: m.id, quantity: 5, unitCost: 100 }] });
  const q = await mk(page, '/api/v1/quotes', { type: 'PARTS', customerId: c.id, title: `E2E parça ${tag}`, lines: [{ materialId: m.id, quantity: 2, unitPrice: '150' }, { name: 'Kargo', unit: 'PIECE', quantity: '1', unitPrice: '100', vatRate: '20' }] });
  await mk(page, `/api/v1/quotes/${q.id}/send`, {});
  await mk(page, `/api/v1/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });

  await page.goto(`/quotes/${q.id}`);
  await expect(page.getByText(/Sıradaki adım: parçayı sipariş ettiyseniz/)).toBeVisible();
  // Sipariş verildi işareti; geri alınabilir.
  await page.getByRole('button', { name: 'Sipariş verildi' }).click();
  await expect(page.getByText(/Parçanın siparişi .* tarihinde verildi/)).toBeVisible();
  await page.getByRole('button', { name: 'Teslim edildi / takıldı' }).click();
  const dlg = page.getByRole('dialog');
  // Siparişi verilmiş parça varsayılan olarak doğrudan tedarikçiden gelir; depodan seçilince depo ve miktarlar görünür.
  await expect(dlg.getByRole('radio', { name: /Doğrudan tedarikçiden/ })).toHaveAttribute('aria-checked', 'true');
  await expect(dlg.getByTestId('deliver-lines')).toHaveCount(0);
  await dlg.getByRole('radio', { name: /Depodan/ }).click();
  const row = dlg.getByTestId('deliver-lines').getByRole('row');
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('cell')).toHaveText([`E2E Kapı kontağı ${tag}`, '2', '5']);
  await expect(dlg.getByText(/1 kalem \(ör. işçilik\) yalnız borca girer/)).toBeVisible();
  // 2 × 150 + 100 = 400 + %20 KDV = 480
  await expect(dlg.getByText(/480,00/)).toBeVisible();
  await page.screenshot({ path: 'test-results/parts-sale-dialog.png' });
  await dlg.getByRole('button', { name: 'Teslim edildi, kaydet' }).click();
  await expect(page.getByText(/Teslim kaydedildi\. Stok hareketi SH-/)).toBeVisible();
  await expect(page.getByText(/teslim edildi; stoktan düşüldü ve cariye borç yazıldı/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Teslim edildi / takıldı' })).toHaveCount(0);

  const mat = await (await page.request.get(`/api/v1/materials/${m.id}`, { headers: H })).json();
  expect(mat.balances.find((b: { depot: { id: string } }) => b.depot.id === central).quantity).toBe(3);
  const entries = await (await page.request.get(`/api/v1/account/entries?customerId=${c.id}`, { headers: H })).json();
  expect(entries.items).toHaveLength(1);
  expect(entries.items[0]).toMatchObject({ direction: 'DEBIT', totalAmount: '480.00' });

  // Çıkış formunda "Müşteriye satış" gerekçesi yok (satış teklifle yapılır).
  await page.goto('/stock/movements/new?type=OUT');
  await expect(page.getByText('Fire', { exact: true })).toBeVisible();
  await expect(page.getByText('Müşteriye satış')).toHaveCount(0);
});
