import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Arıza erteleme (Cenk 23.12.2026: "Popup takvim açılsın, tarihi seçeyim"). Telefonda (390 px) listede basılı tut →
 * Ertele → takvimden gün seç → "Ertelendi" rozeti; arıza sayfasından da açılır ve kaldırılır.
 */
const H = { 'x-requested-with': 'artlift' };
const SHOTS = process.env.E2E_SHOT_DIR;
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: SHOTS ? 2 : 1, colorScheme: process.env.E2E_DARK ? 'dark' : 'light' });

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

async function press(page: Page, target: Locator, ms = 700) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const x = box.x + Math.min(60, box.width / 2);
  const y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** Bugünden `n` gün sonrası (Türkiye günü). */
const istanbulDay = (n: number) => new Date(Date.now() + 3 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);

test('listede basılı tut → Ertele → takvimden gün seç → rozet; ayrıntıdan kaldır', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Ertele Cari ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Ertele Blok ${tag}` });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Ertele ${tag}` });
  const f = await mk(page, '/api/v1/faults', { elevatorId: e.id, description: `E2E ertele kapı ${tag}` });
  const trapped = await mk(page, '/api/v1/faults', { elevatorId: e.id, description: `E2E ertele mahsur ${tag}`, trapped: true });

  await page.goto(`/faults?q=${tag}`);
  const row = page.locator('li', { hasText: `E2E ertele kapı ${tag}` });
  await expect(row).toBeVisible();

  // Mahsur arızada Ertele yok.
  await press(page, page.locator('li', { hasText: `E2E ertele mahsur ${tag}` }));
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Ertele' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);

  await press(page, row);
  await page.getByRole('menuitem', { name: 'Ertele' }).click();
  const dlg = page.getByRole('dialog', { name: 'Arızayı ertele' });
  await expect(dlg).toBeVisible();
  const cal = dlg.getByTestId('date-calendar');
  await expect(cal).toBeVisible();
  // Bugün ve geçmiş seçilemez; Ertele düğmesi gün seçilmeden kapalı.
  await expect(cal.locator(`[data-day="${istanbulDay(0)}"]`)).toBeDisabled();
  await expect(dlg.getByTestId('postpone-confirm')).toBeDisabled();
  // Pazartesi ile başlar.
  await expect(cal.getByRole('columnheader').first()).toHaveAttribute('aria-label', 'Pazartesi');

  // Hızlı seçim ve takvim aynı günü işaretler; sonra takvimden 4 gün sonrası seçilir (gerekirse sonraki ay).
  await dlg.getByRole('button', { name: /^Yarın/ }).click();
  await expect(cal.locator(`[data-day="${istanbulDay(1)}"]`)).toHaveAttribute('aria-pressed', 'true');
  const target = istanbulDay(4);
  if ((await cal.locator(`[data-day="${target}"]`).count()) === 0) await cal.getByRole('button', { name: 'Sonraki ay' }).click();
  await cal.locator(`[data-day="${target}"]`).click();
  await expect(cal.locator(`[data-day="${target}"]`)).toHaveAttribute('aria-pressed', 'true');
  await expect(dlg.getByTestId('postpone-selected')).toContainText('Seçilen gün');
  await dlg.getByRole('textbox').fill('Yönetici o gün binada');
  // Düğmeler 40 px'ten küçük değil.
  expect((await cal.locator(`[data-day="${target}"]`).boundingBox())!.height).toBeGreaterThanOrEqual(40);
  if (SHOTS) {
    await dlg.getByTestId('date-calendar').evaluate((el) => el.closest('.overflow-y-auto')?.scrollTo(0, 0));
    await page.screenshot({ path: `${SHOTS}/ertele-takvim-acik.png` });
  }

  await dlg.getByTestId('postpone-confirm').click();
  await expect(dlg).toHaveCount(0);
  await expect(row.getByTestId('fault-postponed')).toBeVisible();
  await expect(row.getByTestId('fault-postponed')).toContainText('Ertelendi:');
  if (SHOTS) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${SHOTS}/ertele-liste-rozet.png` });
  }
  const saved = await (await page.request.get(`/api/v1/faults/${f.id}`, { headers: H })).json();
  expect(saved).toMatchObject({ postponedUntil: target, postponeReason: 'Yönetici o gün binada' });

  // Ayrıntı: bilgi kutusu, rozet ve "Ertelemeyi kaldır".
  await page.goto(`/faults/${f.id}`);
  await expect(page.getByTestId('fault-postponed-alert')).toContainText('Yönetici o gün binada');
  await expect(page.getByTestId('fault-postponed')).toBeVisible();
  await page.getByRole('button', { name: 'Ertelemeyi kaldır' }).click();
  await expect(page.getByText('Erteleme kaldırıldı.')).toBeVisible();
  await expect(page.getByTestId('fault-postponed')).toHaveCount(0);

  // Ayrıntıdaki "Ertele" düğmesi aynı pencereyi açar.
  await page.getByRole('button', { name: 'Ertele', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Arızayı ertele' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: /^Gelecek hafta/ }).click();
  await page.getByTestId('postpone-confirm').click();
  await expect(page.getByTestId('fault-postponed')).toBeVisible();
  expect(trapped.id).toBeTruthy();
});
