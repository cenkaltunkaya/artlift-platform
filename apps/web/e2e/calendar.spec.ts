import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

const H = { 'x-requested-with': 'artlift' };

/**
 * Ar-Ge tur 11: tek takvim. Menüden (Saha işleri > Takvim) açılır; bugüne planlı bakım ızgarada ve gün ayrıntısında,
 * bakım kaydına bağlanır; hafta görünümü ve teknisyen süzgeci adrese yazılır; telefonda gün listesi, sayfa taşmaz.
 */
test('takvim: bugünün bakımı, gün ayrıntısı ve bağlantı; hafta görünümü adreste; telefonda gün listesi', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  const stamp = Date.now().toString(36).slice(-5);
  const post = async (url: string, data: object) => {
    const r = await page.request.post(`/api/v1${url}`, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
    return r.json();
  };
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
  const c = await post('/customers', { name: `Takvim Cari ${stamp}` });
  const b = await post('/buildings', { customerId: c.id, name: `Takvim Blok ${stamp}` });
  const e = await post('/elevators', { buildingId: b.id, name: 'Takvim Asansör' });
  const list = await (await page.request.get(`/api/v1/maintenance?q=${encodeURIComponent(`Takvim Blok ${stamp}`)}&limit=5`, { headers: H })).json();
  const m = (list.items as { id: string; elevator: { id: string } }[]).find((x) => x.elevator.id === e.id)!;
  expect((await page.request.post('/api/v1/maintenance/plan', { headers: H, data: { ids: [m.id], plannedDate: today } })).status()).toBe(201);

  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Ana menü' });
  await nav.getByRole('button', { name: 'Saha işleri', exact: true }).click();
  await nav.getByRole('link', { name: 'Takvim', exact: true }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Takvim' })).toBeVisible();

  await page.getByRole('button', { name: 'Bugün', exact: true }).click();
  const details = page.getByTestId('calendar-day-details').filter({ visible: true });
  const row = details.getByTestId('calendar-maintenance').filter({ hasText: `Takvim Blok ${stamp}` });
  await expect(row).toBeVisible();
  await row.getByRole('link').first().click();
  await expect(page).toHaveURL(new RegExp(`/maintenance/${m.id}$`));

  await page.goto('/calendar');
  await page.getByRole('button', { name: 'Hafta', exact: true }).click();
  await expect(page).toHaveURL(/view=week/);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Hafta', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // Telefonda gün listesi: bugün listede, basınca gün açılır.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/calendar');
  const day = page.locator(`li[data-date="${today}"]`);
  await day.getByRole('button').first().click();
  await expect(day.getByTestId('calendar-maintenance').filter({ hasText: `Takvim Blok ${stamp}` })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
