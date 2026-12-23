import { expect, test } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

const H = { 'x-requested-with': 'artlift' };

/**
 * Ar-Ge tur 10: dağıtım panosu (salt okunur). Menüden açılır; mahsur arıza listenin en üstünde ve kırmızı; teknisyen
 * satırı görünür; harita anahtarı yokken (yerel/test) harita yerine bilgi kutusu çıkar, geri kalanı çalışır.
 */
test('dağıtım panosu: mahsur en üstte, teknisyen satırı, anahtar yokken bilgi kutusu; telefonda sekmeler', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  const stamp = Date.now().toString(36).slice(-5);
  const post = async (url: string, data: object) => {
    const r = await page.request.post(`/api/v1${url}`, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
    return r.json();
  };
  const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  await post('/users', { firstName: `Pano${stamp}`, lastName: 'Teknisyen', phone: randomPhone(), roleAssignments: [{ roleId: roles.find((r) => r.name === 'Teknisyen')!.id }] });
  const c = await post('/customers', { name: `Pano Cari ${stamp}` });
  const b = await post('/buildings', { customerId: c.id, name: `Pano Blok ${stamp}`, latitude: 40.19, longitude: 29.06 });
  const e = await post('/elevators', { buildingId: b.id, name: 'Pano Asansör' });
  await post('/faults', { elevatorId: e.id, description: 'Normal arıza' });
  const trapped = await post('/faults', { elevatorId: e.id, description: 'Kabinde kişi var', trapped: true });

  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Ana menü' });
  await nav.getByRole('button', { name: 'Saha işleri', exact: true }).click();
  await nav.getByRole('link', { name: 'Dağıtım panosu' }).click();
  await expect(page).toHaveURL(/\/dispatch$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Dağıtım panosu' })).toBeVisible();

  const first = page.getByTestId('dispatch-fault').first();
  await expect(first).toHaveAttribute('data-priority', 'TRAPPED');
  await expect(first).toHaveClass(/bg-danger-soft/);
  await expect(page.getByTestId('dispatch-fault').filter({ hasText: trapped.number })).toHaveAttribute('data-priority', 'TRAPPED');
  await expect(page.getByTestId('dispatch-tech').filter({ hasText: `Pano${stamp} Teknisyen` })).toBeVisible();
  await expect(page.getByTestId('dispatch-map-info')).toContainText('Google Haritalar anahtarı girilmemiş');

  // Kartta "Ata" düğmesi (ikinci adım: dispatch-assign.spec.ts) ve arızanın kendi sayfasına bağlantı.
  const trappedCard = page.getByTestId('dispatch-fault').filter({ hasText: trapped.number });
  await expect(trappedCard.getByRole('button', { name: `Ata: ${trapped.number}` })).toBeVisible();
  await trappedCard.getByRole('link', { name: 'Arızayı aç' }).click();
  await expect(page).toHaveURL(new RegExp(`/faults/${trapped.id}$`));

  // Telefonda sekmeli.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dispatch');
  const tabs = page.getByRole('tablist', { name: 'Pano bölümleri' });
  await expect(tabs.getByRole('tab')).toHaveText(['Liste', 'Teknisyenler', 'Harita']);
  await expect(page.getByTestId('dispatch-fault').first()).toBeVisible();
  await tabs.getByRole('tab', { name: 'Teknisyenler' }).click();
  await expect(page.getByTestId('dispatch-tech').filter({ hasText: `Pano${stamp} Teknisyen` })).toBeVisible();
  await expect(page.getByTestId('dispatch-fault').first()).toBeHidden();
  await tabs.getByRole('tab', { name: 'Harita' }).click();
  await expect(page.getByTestId('dispatch-map-info')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  // Gün seçici
  await page.getByRole('button', { name: 'Yarın' }).click();
  await expect(page.getByText('Yarın: arızalar şu anki açık arızalardır', { exact: false })).toBeVisible();
});
