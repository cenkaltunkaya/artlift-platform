import { expect, test } from '@playwright/test';
import { istanbulDay, loginOwner } from './helpers';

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

/** 22.12 canlı kontrol bulguları: telefonda sayfa sağa taşmaz; geçmiş gün başlıkları "Bugün" demez; görüşmeler bölümü. */
test('gün sonu özeti: telefonda taşmaz, geçmiş gün başlıkları, görüşmeler', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loginOwner(page);
  await page.goto('/reports/day-summary');
  await expect(page.getByRole('heading', { name: 'Görüşmeler' })).toBeVisible();
  await expect(page.getByText('Bugün açılan arızalar')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  // Telefonda gün seçimi başlıkta kalır; Kopyala / Yazdır "Diğer işlemler" altındadır.
  await expect(page.getByRole('button', { name: 'Kopyala' })).toBeHidden();
  await page.getByRole('button', { name: 'Diğer işlemler' }).click();
  await expect(page.getByRole('menuitem', { name: 'Kopyala' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Yazdır' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByLabel('Gün').fill(istanbulDay(-30));
  await expect(page.getByText('O gün açılan arızalar')).toBeVisible();
  await expect(page.getByText('O güne planlı, yapılmadı')).toBeVisible();
  await expect(page.getByText('Bugün açılan arızalar')).toHaveCount(0);
});
