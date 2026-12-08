import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

const H = { 'x-requested-with': 'artlift' };

/** Saha akışı: QR bağlantısı → konum → kontrol listesi → imza → tamamla; ofiste listede ve detayda görünür. */
test('bakım QR ile başlar, kontrol listesi ve imzayla tamamlanır, ofis listesinde görünür', async ({ page, context }) => {
  const tag = String(Date.now()).slice(-6);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 40.2219, longitude: 28.9667, accuracy: 10 });
  await loginOwner(page);

  // Önceki bir çalıştırmadan açık kalmış bakım varsa geri alınır (aynı anda tek bakım kuralı).
  const mine = await (await page.request.get('/api/v1/maintenance/mine', { headers: H })).json();
  if (mine.active) await page.request.post(`/api/v1/maintenance/${mine.active.id}/cancel`, { headers: H });

  // Kayıtlar API ile hazırlanır (ekranları registry testi zaten deniyor).
  const c = await (await page.request.post('/api/v1/customers', { headers: H, data: { name: `E2E Bakım Sitesi ${tag}` } })).json();
  const b = await (await page.request.post('/api/v1/buildings', { headers: H, data: { customerId: c.id, name: `E2E Blok ${tag}` } })).json();
  const e = await (await page.request.post('/api/v1/elevators', { headers: H, data: { buildingId: b.id, name: 'A Asansörü' } })).json();

  // Telefonun kamerasıyla okutulan QR bağlantısı /field/scan?code=... ile aynı akışa düşer.
  await page.goto(`/field/scan?code=${e.code}`);
  await expect(page).toHaveURL(/\/field\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  await expect(page.getByText(/Bu binanın konumu yoktu/)).toBeVisible();

  const complete = page.getByRole('button', { name: 'Bakımı tamamla' });
  await expect(complete).toBeDisabled();
  for (const btn of await page.getByRole('button', { name: /: tümü uygun$/ }).all()) await btn.click();
  // Bir maddeyi "uygun değil" işaretle.
  await page.getByRole('button', { name: 'Kuyu dibi nem: Uygun değil' }).click();
  await page.getByLabel('Not', { exact: true }).fill('Kuyu dibinde nem var.');

  const pad = page.getByRole('img', { name: 'Müşteri imzası' });
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 100, { steps: 8 });
  await page.mouse.move(box.x + 200, box.y + 50, { steps: 8 });
  await page.mouse.up();
  await page.getByLabel('İmzalayanın adı soyadı').fill('Ayşe Yönetici');

  // Taslak telefonda tutulur: sayfa yenilense de işaretler kaybolmaz.
  await page.reload();
  await expect(page.getByLabel('İmzalayanın adı soyadı')).toHaveValue('Ayşe Yönetici');
  await expect(complete).toBeEnabled();
  await complete.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Bakımı tamamla' }).click();
  await expect(page.getByText(/Bakım tamamlandı: BK-\d{4}-\d{4}/).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /Bakım formunu aç/ })).toBeVisible();

  // Ofis listesi
  await page.goto('/maintenance');
  await page.getByLabel('Asansör, bina veya cari ara').fill(`E2E Blok ${tag}`);
  const row = page.getByRole('link', { name: `E2E Blok ${tag} – A Asansörü` });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByText('Ayşe Yönetici')).toBeVisible();
  await expect(page.getByText('1 madde uygun değil.')).toBeVisible();
  const pdf = await page.request.get(page.url().replace(/\/maintenance\//, '/api/v1/maintenance/') + '/pdf');
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()['content-type']).toBe('application/pdf');
});
