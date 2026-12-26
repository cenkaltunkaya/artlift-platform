import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

// Cenk 26.12.2026: arama kutusunda hepsini silen çarpı; kırmızı etiketli asansörde bakım yapılamaz uyarısı ve ayarı.
const H = { 'x-requested-with': 'artlift' };

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

test('arama kutusundaki çarpı yazılanın hepsini siler, klavye açık kalır', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/quotes');
  const box = page.locator('input[type=search]:visible').first();
  const clear = page.getByTestId('clear-search').filter({ visible: true });
  await expect(box).toBeVisible();
  await expect(clear).toHaveCount(0);
  await box.fill('uzun bir arama yazısı');
  await expect(clear).toHaveCount(1);
  await expect(page).toHaveURL(/q=uzun/);
  const b = (await clear.boundingBox())!;
  expect(b.width).toBeGreaterThanOrEqual(44);
  expect(b.height).toBeGreaterThanOrEqual(40);
  await clear.click();
  await expect(box).toHaveValue('');
  await expect(box).toBeFocused();
  await expect(clear).toHaveCount(0);
  await expect(page).not.toHaveURL(/q=/);
});

test('kırmızı etiketli asansörde bakım yerine uyarı çıkar; Ayarlar > Bakım ayarları anahtarı kapatınca engel kalkar', async ({ page }) => {
  await loginOwner(page);
  const tag = randomUUID().slice(0, 6);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Kırmızı ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `Kırmızı Blok ${tag}`, latitude: 40.2, longitude: 29.01 });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Sol ${tag}`, labelColor: 'RED', labelDate: new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10) });
  try {
    await page.goto(`/field/scan?code=${e.code}`);
    const block = page.getByTestId('red-label-block');
    await expect(block).toContainText('Kırmızı etiket: bakım yapılamaz');
    await expect(block).toContainText('kırmızı etiketli olduğu için bakım yapılamaz');
    await expect(block).toContainText(e.code);

    // Elle kodla da aynı uyarı.
    await page.goto('/field/scan');
    await page.getByRole('button', { name: 'QR okunmuyor: kodla başlat' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Asansör kodu').fill(e.code);
    await dialog.getByLabel('Neden QR okutulamadı?').fill('Etiket sökülmüş');
    await dialog.getByRole('button', { name: 'Başlat' }).click();
    await expect(block).toBeVisible();

    await page.goto('/settings');
    const box = page.getByRole('checkbox', { name: 'Kırmızı etiketli asansörde bakım yapılmasın' });
    if (!(await box.isVisible())) await page.getByRole('button', { name: /Bakım ayarları/ }).first().click();
    await expect(box).toBeChecked();
    await box.uncheck();
    await page.getByRole('button', { name: 'Bakım ayarlarını kaydet' }).click();
    await expect(page.getByText('Bakım ayarları kaydedildi.')).toBeVisible();
    const scan = await (await page.request.get(`/api/v1/maintenance/scan/${e.code}`, { headers: H })).json();
    expect(scan.maintenanceBlocked).toBeNull();
    expect(scan.suggestion.action).toBe('MAINTENANCE_START');
  } finally {
    await page.request.put('/api/v1/settings/maintenance', { headers: H, data: { redLabelBlocked: true } });
  }
});
