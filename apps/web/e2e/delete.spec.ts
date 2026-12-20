import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Cenk 20.12: "Sil" düğmesi. Kayıt listeden kalkar, saklanır; Yönetim > Silinenler'den geri getirilir.
 * Bağsız taslak teklif tamamen silinir.
 */
const H = { 'x-requested-with': 'artlift' };

async function api(page: Page, method: 'get' | 'post', url: string, data?: object) {
  const r = await page.request[method](url, { headers: H, ...(data ? { data } : {}) });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

async function confirmDelete(page: Page, reason?: string) {
  await page.getByRole('button', { name: 'Sil', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Silinsin mi?')).toBeVisible();
  if (reason) await dialog.getByRole('textbox').fill(reason);
  await dialog.getByTestId('delete-confirm').click();
}

test('gönderilmiş teklif silinir, Silinenler listesinden geri getirilir; taslak tamamen silinir', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await api(page, 'post', '/api/v1/customers', { name: `E2E Sil ${tag}` });
  const b = await api(page, 'post', '/api/v1/buildings', { customerId: c.id, name: `E2E Sil Blok ${tag}`, managerName: 'Ceren', managerPhone: '0532 999 88 77' });
  const body = { type: 'REPAIR', customerId: c.id, buildingId: b.id, title: `E2E sil ${tag}`, lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '1', unitPrice: '400' }] };

  // Taslak: onay metni "tamamen silinir" der; sonra kayıt hiç yoktur.
  const draft = await api(page, 'post', '/api/v1/quotes', body);
  await page.goto(`/quotes/${draft.id}`);
  await page.getByRole('button', { name: 'Sil', exact: true }).first().click();
  await expect(page.getByRole('dialog').getByText('Taslak tamamen silinir.')).toBeVisible();
  await page.getByTestId('delete-confirm').click();
  await page.waitForURL(/\/quotes(\?|$)/);
  expect((await page.request.get(`/api/v1/quotes/${draft.id}`, { headers: H })).status()).toBe(404);

  // Gönderilmiş teklif: iptal edilip gizlenir.
  const q = await api(page, 'post', '/api/v1/quotes', body);
  await api(page, 'post', `/api/v1/quotes/${q.id}/send`, {});
  await page.goto(`/quotes/${q.id}`);
  await confirmDelete(page, 'Yanlış hazırlandı');
  await page.waitForURL(/\/quotes(\?|$)/);
  await expect(page.getByText(q.number)).toHaveCount(0);

  // Ayrıntı: silindi bandı, düzenleme düğmeleri yok.
  await page.goto(`/quotes/${q.id}`);
  await expect(page.getByTestId('deleted-banner')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sil', exact: true })).toHaveCount(0);

  // Silinenler: satır görünür, geri getirilir.
  await page.goto('/deleted');
  await page.getByTestId('deleted-type').selectOption('quote');
  const row = page.getByTestId('deleted-row').filter({ hasText: q.number });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Geri getir' }).click();
  await expect(row).toHaveCount(0);
  const back = await api(page, 'get', `/api/v1/quotes/${q.id}`);
  expect(back.deletedAt).toBeNull();
  expect(back.status).toBe('CANCELLED');
});

test('stok hareketi silinince stok geri alınır; ayrıntıdaki banttan geri getirilir', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const depots = (await api(page, 'get', '/api/v1/depots')) as { id: string; isDefault: boolean }[];
  const depot = depots.find((d) => d.isDefault)!.id;
  const m = await api(page, 'post', '/api/v1/materials', { name: `E2E Sil malzeme ${tag}`, unit: 'PIECE' });
  const mv = await api(page, 'post', '/api/v1/stock/movements', { type: 'IN', targetDepotId: depot, supplier: 'Tedarikçi', documentNo: `E2E-${tag}`, lines: [{ materialId: m.id, quantity: 4 }] });
  const qty = async () => {
    const d = await api(page, 'get', `/api/v1/materials/${m.id}`);
    return Number((d.balances as { depot: { id: string }; quantity: string }[]).find((x) => x.depot.id === depot)?.quantity ?? 0);
  };
  expect(await qty()).toBe(4);

  await page.goto(`/stock/movements/${mv.id}`);
  await confirmDelete(page);
  await page.waitForURL((u) => !u.pathname.endsWith(mv.id));
  expect(await qty()).toBe(0);

  await page.goto(`/stock/movements/${mv.id}`);
  const banner = page.getByTestId('deleted-banner');
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: 'Geri getir' }).click();
  await expect(banner).toHaveCount(0);
  expect((await api(page, 'get', `/api/v1/stock/movements/${mv.id}`)).deletedAt).toBeNull();
  // Geri getirmek iptali geri almaz: stok sıfır kalır.
  expect(await qty()).toBe(0);
});
