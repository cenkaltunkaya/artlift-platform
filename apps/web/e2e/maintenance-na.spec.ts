import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

const H = { 'x-requested-with': 'artlift' };
test.use({ geolocation: { latitude: 40.2219, longitude: 28.9667, accuracy: 10 }, permissions: ['geolocation'] });

/**
 * Denetim 24.12.2026, ekran-telefon-18: makine daireli halatlı asansörde "Makine dairesiz ise" ve "Hidrolik kontrolü"
 * bölümleri "Bu asansörde yok" olarak hazır gelir; "Kalan maddeler uygun" bunları "uygun" yapmaz.
 */
test('bakım kontrol listesi: asansöre uymayan bölümler "yok" gelir, "Kalan maddeler uygun" onlara dokunmaz', async ({ page }) => {
  test.setTimeout(90_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const mine = await (await page.request.get('/api/v1/maintenance/mine', { headers: H })).json();
  if (mine.active) await page.request.post(`/api/v1/maintenance/${mine.active.id}/cancel`, { headers: H });
  const create = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
    return r.json();
  };
  const c = await create('/api/v1/customers', { name: `E2E Yok Bölüm Sitesi ${tag}` });
  const b = await create('/api/v1/buildings', { customerId: c.id, name: `E2E Yok Blok ${tag}`, latitude: 40.2219, longitude: 28.9667 });
  const e = await create('/api/v1/elevators', { buildingId: b.id, name: 'Makine Daireli Asansör', driveType: 'TRACTION_MR' });

  await page.goto(`/field/scan?code=${e.code}`);
  await page.waitForURL(/\/field\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const id = page.url().split('/').pop()!;
  try {
    // Bölüm başlığı düğmesinin adı: "<bölüm> <özet>" (ör. "Makine dairesiz ise Bu asansörde yok").
    const group = (name: string) => page.getByRole('button', { name: new RegExp(`^${name} (?!:)`) }).and(page.locator('[aria-expanded]'));
    await expect(group('Makine dairesiz ise')).toContainText('Bu asansörde yok');
    await expect(group('Hidrolik kontrolü')).toContainText('Bu asansörde yok');
    await expect(group('Makine daireli ise')).toContainText('0/5');
    // Kalan sayısı yok sayılan 9 maddeyi içermez (56 - 9 = 47).
    const rest = page.getByRole('button', { name: /^Kalan \d+ madde uygun$/ });
    await expect(rest).toHaveText('Kalan 47 madde uygun');
    await rest.click();
    await expect(group('Makine daireli ise')).toContainText('5/5');
    await expect(group('Makine dairesiz ise')).toContainText('Bu asansörde yok');
    await expect(group('Hidrolik kontrolü')).toContainText('Bu asansörde yok');
    // Teknisyen isterse düzeltebilir: bölüm açılıp madde "uygun" yapılabilir.
    await page.getByRole('button', { name: 'Hidrolik kontrolü: tümü uygun', exact: true }).click();
    await expect(group('Hidrolik kontrolü')).toContainText('6/6');
  } finally {
    await page.request.post(`/api/v1/maintenance/${id}/cancel`, { headers: H });
  }
});
