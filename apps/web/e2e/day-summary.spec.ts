import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/** 20.12 ofis gün sonu özeti: Raporlar'dan açılır, bugün açılan arıza listede, Kopyala düz metin üretir. */
test('gün sonu özeti: raporlardan açılır, bugünkü arıza görünür, kopyalanır', async ({ page, context }) => {
  test.setTimeout(90_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const H = { 'x-requested-with': 'artlift' };
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await (await page.request.post('/api/v1/customers', { headers: H, data: { name: `E2E Gün ${tag}` } })).json();
  const b = await (await page.request.post('/api/v1/buildings', { headers: H, data: { customerId: c.id, name: `E2E Gün Blok ${tag}` } })).json();
  const e = await (await page.request.post('/api/v1/elevators', { headers: H, data: { buildingId: b.id, name: 'Yolcu' } })).json();
  const f = await (await page.request.post('/api/v1/faults', { headers: H, data: { elevatorId: e.id, description: 'E2E gün sonu' } })).json();

  await page.goto('/reports');
  await page.getByRole('link', { name: /Gün sonu özeti/ }).click();
  await expect(page).toHaveURL(/\/reports\/day-summary$/);
  await expect(page.getByRole('heading', { name: 'Gün sonu özeti' })).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(f.number) })).toContainText(`E2E Gün Blok ${tag}`);
  await page.getByRole('button', { name: 'Kopyala' }).click();
  await expect(page.getByText('Özet kopyalandı.', { exact: false })).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/gün sonu\nArıza: \d+ açıldı/);
});
