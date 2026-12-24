import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

const H = { 'x-requested-with': 'artlift' };

// Konum izni ve sabit konum (Bursa) bağlam açılırken verilir.
test.use({ geolocation: { latitude: 40.2219, longitude: 28.9667, accuracy: 10 }, permissions: ['geolocation'] });

/** Saha akışı: QR bağlantısı → konum → kontrol listesi → imza → tamamla; ofiste listede ve detayda görünür. */
test('bakım QR ile başlar, kontrol listesi ve imzayla tamamlanır, ofis listesinde görünür', async ({ page }) => {
  test.setTimeout(90_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);

  // Önceki bir çalıştırmadan açık kalmış bakım varsa geri alınır (aynı anda tek bakım kuralı).
  const mine = await (await page.request.get('/api/v1/maintenance/mine', { headers: H })).json();
  if (mine.active) await page.request.post(`/api/v1/maintenance/${mine.active.id}/cancel`, { headers: H });

  // Kayıtlar API ile hazırlanır (ekranları registry testi zaten deniyor).
  const create = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
    return r.json();
  };
  const c = await create('/api/v1/customers', { name: `E2E Bakım Sitesi ${tag}` });
  const b = await create('/api/v1/buildings', { customerId: c.id, name: `E2E Blok ${tag}` });
  const e = await create('/api/v1/elevators', { buildingId: b.id, name: 'A Asansörü' });

  // Telefonun kamerasıyla okutulan QR bağlantısı /field/scan?code=... ile aynı akışa düşer.
  await page.goto(`/field/scan?code=${e.code}`);
  // Binanın konumu yok: bakım başlamadan önce kapatılamayan "konumu kaydet" penceresi (19.12.2026). Doğruluk 10 m.
  const locate = page.getByRole('dialog', { name: 'Asansörün konumunu kaydedin' });
  await expect(locate).toBeVisible({ timeout: 20_000 });
  await expect(locate.getByTestId('first-location-accuracy')).toHaveText('Doğruluk: yaklaşık 10 m');
  await locate.getByRole('button', { name: 'Konumu kaydet' }).click();
  // Başlatma takılır veya hata verirse ekrandaki metin test çıktısına yazılır.
  try {
    await page.waitForURL(/\/field\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  } catch {
    throw new Error(`Bakım başlamadı. Ekran: ${await page.locator('main').innerText().catch(() => '?')}`);
  }
  await expect(page.getByText('Binanın konumu kaydedildi.')).toBeVisible();
  expect((await (await page.request.get(`/api/v1/buildings/${b.id}`, { headers: H })).json()).latitude).toBeCloseTo(40.2219);

  const complete = page.getByRole('button', { name: 'Bakımı tamamla' });
  await expect(complete).toBeDisabled();
  for (const btn of await page.getByRole('button', { name: /: tümü uygun$/ }).all()) await btn.click();
  // Tamamlanan grup kendiliğinden kapanır (31. tur); "uygun değil" için grup yeniden açılır.
  await expect(page.getByRole('button', { name: 'Kuyu dibi nem: Uygun değil' })).toHaveCount(0);
  await page.getByRole('button', { name: /^Kuyu dibi/, expanded: false }).click();
  await page.getByRole('button', { name: 'Kuyu dibi nem: Uygun değil' }).click();
  await page.getByLabel('Not', { exact: true }).fill('Kuyu dibinde nem var.');

  const pad = page.getByRole('img', { name: 'Müşteri imzası' });
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 100, { steps: 8 });
  await page.mouse.move(box.x + 200, box.y + 50, { steps: 8 });
  await page.mouse.up();
  await page.getByLabel('İmzalayanın adı soyadı').fill('Ayşe Yönetici');
  // Yönetici bilgilendirilmeden kapanmaz.
  await page.getByRole('switch', { name: 'Yönetici / sorumlu bilgilendirildi' }).click();

  // Taslak telefonda tutulur: sayfa yenilense de işaretler kaybolmaz.
  await page.reload();
  await expect(page.getByLabel('İmzalayanın adı soyadı')).toHaveValue('Ayşe Yönetici');
  await expect(complete).toBeEnabled();
  await complete.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Bakımı tamamla' }).click();
  await expect(page.getByText(/Bakım tamamlandı: BK-\d{4}-\d{4}/).first()).toBeVisible();
  // Aynı yazıyı taşıyan bildirim çıkmaz (sıradaki bakım düğmelerini kapatıyordu; ekran-telefon-04): yalnız kart.
  await expect(page.getByText(/Bakım tamamlandı: BK-\d{4}-\d{4}/)).toHaveCount(1);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
  // PDF düğmesi menü açar (görüntüle / paylaş / indir).
  await expect(page.getByRole('button', { name: /Bakım formunu aç/ })).toBeVisible();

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

/**
 * Ofis "QR zorunlu" anahtarını kapatınca teknisyen listede "Başlat" görür; tekrar açılınca kaybolur.
 * Saha 19.12 (hata 18): tüm firmayı etkilediği için önce "Bu ayar tüm firmada geçerli" onayı sorulur; Vazgeç değiştirmez.
 */
test('QR zorunlu anahtarı bakım listesinden onayla kapatılıp açılır', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/maintenance');
  const qr = page.getByRole('switch', { name: /QR zorunlu/ });
  await expect(qr).toHaveAttribute('aria-checked', 'true');
  await qr.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/Bu ayar tüm firmada geçerli/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(qr).toHaveAttribute('aria-checked', 'true');
  await qr.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Evet, tüm firmada kapat' }).click();
  await expect(page.getByText('QR zorunlu: kapatıldı.', { exact: false })).toBeVisible();
  await expect(qr).toHaveAttribute('aria-checked', 'false');
  await page.goto('/settings#maintenance');
  await expect(page.getByLabel('QR zorunlu')).not.toBeChecked();
  await page.goto('/maintenance');
  await page.getByRole('switch', { name: /QR zorunlu/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Evet, tüm firmada aç' }).click();
  await expect(page.getByRole('switch', { name: /QR zorunlu/ })).toHaveAttribute('aria-checked', 'true');
});
