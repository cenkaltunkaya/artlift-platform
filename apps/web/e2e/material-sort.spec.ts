import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

const H = { 'x-requested-with': 'artlift' };

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

/** 19.12 kullanıcı denemesi (depocu): malzeme listesi sütun başlığına basınca sıralanır. */
test('malzeme listesi miktar ve ada göre sıralanır', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const depots = (await (await page.request.get('/api/v1/depots', { headers: H })).json()) as { id: string; isDefault: boolean }[];
  const central = depots.find((d) => d.isDefault)!.id;
  const az = await mk(page, '/api/v1/materials', { name: `E2E Sıra A ${tag}`, unit: 'PIECE' });
  const cok = await mk(page, '/api/v1/materials', { name: `E2E Sıra B ${tag}`, unit: 'PIECE' });
  await mk(page, '/api/v1/stock/movements', { type: 'IN', targetDepotId: central, lines: [{ materialId: az.id, quantity: 1 }, { materialId: cok.id, quantity: 50 }] });

  await page.goto('/stock/materials');
  await page.getByPlaceholder('Kod, ad, marka veya barkod ara').fill(`Sıra ${tag}`);
  const rows = page.locator('table tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText(`E2E Sıra A ${tag}`);
  await page.getByRole('columnheader', { name: 'Toplam stok' }).getByRole('button').click();
  await expect(page.getByRole('columnheader', { name: 'Toplam stok' })).toHaveAttribute('aria-sort', 'descending');
  await expect(rows.first()).toContainText(`E2E Sıra B ${tag}`);
  await page.getByRole('columnheader', { name: 'Toplam stok' }).getByRole('button').click();
  await expect(rows.first()).toContainText(`E2E Sıra A ${tag}`);
  await page.getByRole('columnheader', { name: 'Malzeme' }).getByRole('button').click();
  await expect(page.getByRole('columnheader', { name: 'Malzeme' })).toHaveAttribute('aria-sort', 'ascending');
  await page.getByRole('columnheader', { name: 'Malzeme' }).getByRole('button').click();
  await expect(rows.first()).toContainText(`E2E Sıra B ${tag}`);
});
