import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Arıza erteleme (Cenk 23.12.2026: "Popup takvim açılsın, tarihi seçeyim"). Telefonda (390 px) listede basılı tut →
 * Ertele → takvimden gün seç → "Ertelendi" rozeti; arıza sayfasından da açılır ve kaldırılır.
 */
const H = { 'x-requested-with': 'artlift' };
const SHOTS = process.env.E2E_SHOT_DIR;
const DARK = !!process.env.E2E_DARK;
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: SHOTS ? 2 : 1, colorScheme: DARK ? 'dark' : 'light' });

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
  const dlg = page.getByRole('dialog', { name: 'Ertele' });
  await expect(dlg).toBeVisible();
  const cal = dlg.getByTestId('date-calendar');
  await expect(cal).toBeVisible();
  // Bugün ve geçmiş seçilemez; ✓ gün seçilmeden kapalı; ertelenmemiş arızada "Tarih yok" yok.
  await expect(cal.locator(`[data-day="${istanbulDay(0)}"]`)).toBeDisabled();
  await expect(dlg.getByTestId('postpone-confirm')).toBeDisabled();
  await expect(dlg.getByTestId('postpone-selected')).toHaveText('Gün seçin');
  await expect(dlg.getByTestId('postpone-clear')).toHaveCount(0);
  // Pazartesi ile başlar; aylar alt alta (bu aydan 90. güne kadar), oklar yok.
  await expect(cal.getByRole('columnheader').first()).toHaveAttribute('aria-label', 'Pazartesi');
  expect(await cal.locator('[data-month]').count()).toBeGreaterThanOrEqual(3);
  await expect(cal.getByRole('button', { name: 'Sonraki ay' })).toHaveCount(0);
  await expect(cal.locator(`[data-day="${istanbulDay(91)}"]`)).toBeDisabled();

  // Kısayol satırı ve takvim aynı günü işaretler.
  await dlg.getByTestId('postpone-quick-tomorrow').click();
  await expect(dlg.getByTestId('postpone-quick-tomorrow')).toHaveAttribute('aria-pressed', 'true');
  await expect(cal.locator(`[data-day="${istanbulDay(1)}"]`)).toHaveAttribute('aria-pressed', 'true');
  await expect(dlg.getByTestId('postpone-confirm')).toBeEnabled();
  if (SHOTS && !DARK) await page.screenshot({ path: `${SHOTS}/yeni-takvim-acik.png` });

  // Kayan takvimden ~5 hafta sonrası seçilir (sonraki ayda olabilir; kaydırarak).
  const target = istanbulDay(35);
  const cell = cal.locator(`[data-day="${target}"]`);
  await cell.scrollIntoViewIfNeeded();
  await cell.click();
  await expect(cell).toHaveAttribute('aria-pressed', 'true');
  await expect(dlg.getByTestId('postpone-quick-tomorrow')).toHaveAttribute('aria-pressed', 'false');
  if (SHOTS && DARK) await page.screenshot({ path: `${SHOTS}/yeni-takvim-koyu.png` });
  // Gün başlıkları kaydırınca üstte kalır.
  const head = cal.getByRole('columnheader').first();
  await cal.evaluate((el) => {
    const box = el.closest('.overflow-y-auto')!;
    box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top + 300;
  });
  const body = (await dlg.locator('.overflow-y-auto').boundingBox())!;
  expect(Math.abs((await head.boundingBox())!.y - body.y)).toBeLessThan(4);
  // Dokunma hedefleri 40 px'ten küçük değil.
  expect((await cell.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  expect((await dlg.getByTestId('postpone-confirm').boundingBox())!.height).toBeGreaterThanOrEqual(40);
  if (SHOTS && !DARK) {
    const jan = cal.locator('[data-month]').nth(1);
    await jan.evaluate((el) => {
      const box = el.closest('.overflow-y-auto')!;
      box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 36;
    });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/yeni-takvim-asagi.png` });
  }
  // Neden kutusu en altta; odaklanınca görünür alanda, kesilmeden.
  const reason = dlg.getByPlaceholder('Neden (isteğe bağlı)');
  await reason.fill('Yönetici o gün binada');
  await reason.scrollIntoViewIfNeeded();
  const rb = (await reason.boundingBox())!;
  const db = (await dlg.boundingBox())!;
  expect(rb.y + rb.height).toBeLessThanOrEqual(db.y + db.height);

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

  // Ayrıntıdaki "Ertele" düğmesi aynı pencereyi açar; "Gelecek hafta" satırı + ✓.
  await page.getByRole('button', { name: 'Ertele', exact: true }).click();
  const dlg2 = page.getByRole('dialog', { name: 'Ertele' });
  await expect(dlg2).toBeVisible();
  await dlg2.getByTestId('postpone-quick-nextWeek').click();
  await dlg2.getByTestId('postpone-confirm').click();
  await expect(dlg2).toHaveCount(0);
  await expect(page.getByTestId('fault-postponed')).toBeVisible();

  // Ertelenmiş arızada pencerede "Tarih yok" satırı var ve ertelemeyi kaldırır.
  await page.getByRole('button', { name: 'Ertelemeyi değiştir' }).click();
  await expect(dlg2).toBeVisible();
  await expect(dlg2.getByTestId('postpone-quick-nextWeek')).toHaveAttribute('aria-pressed', 'true');
  await dlg2.getByTestId('postpone-clear').click();
  await expect(dlg2).toHaveCount(0);
  await expect(page.getByText('Erteleme kaldırıldı.').last()).toBeVisible();
  await expect(page.getByTestId('fault-postponed')).toHaveCount(0);
  const cleared = await (await page.request.get(`/api/v1/faults/${f.id}`, { headers: H })).json();
  expect(cleared.postponedUntil).toBeNull();
  expect(trapped.id).toBeTruthy();
});
