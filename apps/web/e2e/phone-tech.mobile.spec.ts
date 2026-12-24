import { expect, test } from '@playwright/test';
import { loginOwner, twoWorkdaysAhead } from './helpers';
import { createTech, loginTech, mk } from './offline-kit';

/**
 * Denetim 24.12.2026: teknisyenin telefon ekranları (ekran-telefon-08/16/17, ekran-tablet-18). Tek teknisyen girişiyle
 * art arda denetlenir (giriş sınırı dakikada 10).
 */
test('teknisyen: alt çubuk vurgusu, puantaj, izin gün sayıları, yetkisiz istek yok', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const tag = Date.now().toString(36).slice(-5);
  await loginOwner(page);
  const tech = await createTech(page, `Tel${tag}`);
  const c = await mk(page, '/api/v1/customers', { name: `Tel ${tag} Sitesi` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `Tel ${tag} Blok` });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu', maintenanceTechnicianId: tech.id, faultTechnicianId: tech.id });

  const ctx = await browser.newContext({ locale: 'tr-TR', serviceWorkers: 'block', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const t = await ctx.newPage();
  const forbidden: string[] = [];
  t.on('response', (r) => {
    if (r.status() === 403) forbidden.push(new URL(r.url()).pathname + new URL(r.url()).search);
  });
  await loginTech(t, tech);

  // ekran-telefon-08: "Bakımlar" yalnız bakım ekranlarında seçili.
  const bar = t.locator('nav.fixed.bottom-0');
  await t.goto('/field');
  await expect(bar.locator('[aria-current=page]')).toHaveText(/Bakımlar/);
  for (const path of ['/field/work-orders', '/field/inspections']) {
    await t.goto(path);
    await expect(t.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(bar.locator('[aria-current=page]')).toHaveCount(0);
  }
  await t.goto('/field/faults');
  await expect(bar.locator('[aria-current=page]')).toHaveText(/Arızalar/);

  // ekran-telefon-16: kaydı olmayan ay tek satır; boş günler düğmeyle açılır; özet kutusunda süre tek satır.
  await t.goto('/me/timesheet');
  await expect(t.getByText('Bu ay kayıt yok.')).toBeVisible();
  await expect(t.getByText('Kayıt yok', { exact: true })).toHaveCount(0);
  await expect(t.getByTestId('ts-worked')).toHaveText('0 sa');
  expect(await t.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(1100);
  const more = t.getByRole('button', { name: /Kayıtsız \d+ iş gününü göster/ });
  if (await more.count()) {
    await more.click();
    await expect(t.getByText('Kayıt yok', { exact: true }).first()).toBeVisible();
  }

  // ekran-telefon-17: gün sayıları "1.0" değil "1".
  await t.goto('/me');
  await expect(t.getByText('Kalan yıllık izin: 0 gün')).toBeVisible();
  await t.goto('/me/leave/new');
  const [leaveFrom, leaveTo] = twoWorkdaysAhead();
  await t.getByLabel('Başlangıç').fill(leaveFrom);
  await t.getByLabel('Bitiş').fill(leaveTo);
  await expect(t.getByTestId('leave-days')).toHaveText('2');
  await expect(t.getByText('-2', { exact: true })).toBeVisible();
  await expect(t.getByText(/\d\.0\b/)).toHaveCount(0);

  // ekran-tablet-18: teknisyen asansör sayfasını açınca yetkisiz (403) istek yapılmaz.
  forbidden.length = 0;
  await t.goto(`/elevators/${e.id}`);
  await expect(t.getByRole('heading', { level: 1 })).toBeVisible();
  await t.waitForLoadState('networkidle');
  expect(forbidden).toEqual([]);
  await ctx.close();
});
