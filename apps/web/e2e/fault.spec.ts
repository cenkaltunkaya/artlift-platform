import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

const H = { 'x-requested-with': 'artlift' };
test.use({ geolocation: { latitude: 40.2219, longitude: 28.9667, accuracy: 10 }, permissions: ['geolocation'] });

/** Ofis arıza açar → havuzdan üstlenilir → QR ile sahaya varılır → kapatılır → ofiste kapanmış görünür. */
test('arıza ofiste açılır, havuzdan üstlenilir, sahada kapatılır', async ({ page }) => {
  test.setTimeout(60_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  // Önceki bir çalıştırmadan sahada açık kalan arıza varsa geri alınır (aynı anda tek arıza kuralı).
  const mine = await (await page.request.get('/api/v1/faults/mine', { headers: H })).json();
  if (mine.active) await page.request.post(`/api/v1/faults/${mine.active.id}/undo-arrive`, { headers: H });
  // Mesai her zaman açık olsun (havuz akışı), sonra eski haline dönülür.
  const hours = await (await page.request.get('/api/v1/settings/work-hours', { headers: H })).json();
  await page.request.put('/api/v1/settings/work-hours', { headers: H, data: { ...hours, holidays: [], days: hours.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) } });

  const mk = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), await r.text()).toBe(201);
    return r.json();
  };
  const c = await mk('/api/v1/customers', { name: `E2E Arıza Sitesi ${tag}` });
  const b = await mk('/api/v1/buildings', { customerId: c.id, name: `E2E Arıza Blok ${tag}`, managerName: 'Ceren', managerPhone: '0532 999 88 77' });
  const e = await mk('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });

  try {
    // Ofis: yeni arıza
    await page.goto('/faults/new');
    await page.getByPlaceholder('Asansör, bina, cari veya kod ara').fill(e.code);
    await page.getByRole('button', { name: new RegExp(`E2E Arıza Blok ${tag}`) }).click();
    await page.getByLabel('Arıza açıklaması').fill('Kapı kapanmıyor');
    await page.getByLabel('Bildiren kişi').fill('Kapıcı');
    await page.getByRole('button', { name: 'Arızayı kaydet' }).click();
    await expect(page.getByRole('heading', { level: 1, name: `E2E Arıza Blok ${tag} – Yolcu` })).toBeVisible();
    await expect(page.getByText('Havuzda', { exact: true }).first()).toBeVisible();
    const faultId = page.url().split('/').pop()!;

    // Saha: havuzdan üstlen
    await page.goto('/field/faults');
    await page.getByRole('tab', { name: /Havuz/ }).click();
    const item = page.locator('li', { hasText: `E2E Arıza Blok ${tag}` });
    await item.getByRole('button', { name: 'Üstlen' }).click();
    await expect(page.getByText('Arızayı üstlendiniz.')).toBeVisible();

    // QR okutma (telefon kamerasından gelen bağlantıyla aynı akış)
    await page.goto(`/field/scan?mode=fault&fault=${faultId}&code=${e.code}`);
    // Binanın konumu yok: varıştan önce "konumu kaydet" penceresi çıkar; kaydedince varış kaldığı yerden sürer.
    const locate = page.getByRole('dialog', { name: 'Asansörün konumunu kaydedin' });
    await expect(locate).toBeVisible({ timeout: 20_000 });
    await locate.getByRole('button', { name: 'Konumu kaydet' }).click();
    await expect(page).toHaveURL(new RegExp(`/field/faults/${faultId}$`), { timeout: 30_000 });
    await page.getByRole('button', { name: 'Kat kapısı ve kilitleri' }).click();
    await page.getByRole('radio', { name: 'Çalışıyor' }).click();
    await page.getByRole('radio', { name: 'Olağan', exact: true }).click();
    const close = page.getByRole('button', { name: 'Arızayı kapat' });
    await expect(close).toBeDisabled();
    await page.getByRole('switch', { name: 'Yönetici / sorumlu bilgilendirildi' }).click();
    await close.click();
    await page.getByRole('dialog').getByRole('button', { name: 'Arızayı kapat' }).click();
    await expect(page.getByText(/Arıza kapatıldı: AR-\d{4}-\d{4}/).first()).toBeVisible();

    // Ofis: kapandı, süreç ve imzasız SMS bilgisi
    await page.goto(`/faults/${faultId}`);
    await expect(page.getByText('Kapandı', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Kat kapısı ve kilitleri')).toBeVisible();
    await expect(page.getByText(/Yöneticiye form bağlantısı SMS ile gönderildi/)).toBeVisible();
  } finally {
    await page.request.put('/api/v1/settings/work-hours', { headers: H, data: hours });
  }
});

/** Cari kayıtlı ama asansörü yokken arıza formu nedenini söyler ve cariye yönlendirir; asansör eklenince arıza açılır. */
test('asansörü olmayan cari için arıza formu yol gösterir', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const mk = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), await r.text()).toBe(201);
    return r.json();
  };
  const name = `E2E Boş Cari ${tag}`;
  const c = await mk('/api/v1/customers', { name });

  await page.goto('/faults/new');
  const save = page.getByRole('button', { name: 'Arızayı kaydet' });
  await expect(save).toBeDisabled();
  await expect(page.getByText('Önce asansörü seçin.')).toBeVisible();
  await page.getByPlaceholder('Asansör, bina, cari veya kod ara').fill(name);
  await expect(page.getByText('Bu aramaya uyan asansör bulunamadı.')).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(name) })).toHaveAttribute('href', `/customers/${c.id}`);

  // Bina ve asansör eklenince aynı arama asansörü bulur ve arıza açılabilir.
  const b = await mk('/api/v1/buildings', { customerId: c.id, name: `E2E Boş Blok ${tag}` });
  await mk('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  await page.reload();
  await page.getByPlaceholder('Asansör, bina, cari veya kod ara').fill(name);
  await page.getByRole('button', { name: new RegExp(`E2E Boş Blok ${tag}`) }).click();
  await page.getByLabel('Arıza açıklaması').fill('Kabin sarsıntılı');
  await expect(page.getByText('Önce asansörü seçin.')).toBeHidden();
  await expect(save).toBeEnabled();
});
