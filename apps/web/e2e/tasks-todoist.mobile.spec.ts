import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';
import { cleanupTasks, openTasks, seedTasks } from './tasks-todoist-flow';

const SHOTS = process.env.SHOTS_DIR;

test.afterEach(async ({ page }) => {
  await cleanupTasks(page);
});

test('telefonda görevler: basılı tutup sürükleyince alt görev olur; dokununca pencere alttan açılır', async ({ page }) => {
  await loginOwner(page);
  const tag = `E2E${Date.now().toString().slice(-5)}`;
  await seedTasks(page, tag);
  await openTasks(page);
  const row = (title: string) => page.getByTestId('task-row').filter({ hasText: title });
  // Telefonda soldaki saat bloğu yok; saat bilgi satırında.
  await expect(row(`${tag} Buton siparişi`).getByTestId('task-time')).toBeHidden();
  await expect(row(`${tag} Buton siparişi`).getByTestId('task-time-inline')).toContainText(/Bugün \d\d:\d\d/i);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/telefon-1-liste.png` });

  // Basılı tut (450 ms) + sürükle + bırak: dokunma olaylarını tarayıcıda üretir.
  await row(`${tag} Buton siparişi`).scrollIntoViewIfNeeded();
  const src = await row(`${tag} Kapı kontağı`).getByTestId('task-open').boundingBox();
  const dst = await row(`${tag} Buton siparişi`).getByTestId('task-open').boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const p0 = { x: src!.x + 40, y: src!.y + src!.height / 2 };
  const p1 = { x: dst!.x + 60, y: dst!.y + dst!.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p0] });
  await page.waitForTimeout(650);
  for (let i = 1; i <= 8; i++)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p0.x + ((p1.x - p0.x) * i) / 8, y: p0.y + ((p1.y - p0.y) * i) / 8 }] });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/telefon-2-surukle.png` });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByText(/alt görevi oldu/)).toBeVisible();
  await expect(row(`${tag} Kapı kontağı`)).toHaveCount(0);

  await row(`${tag} Buton siparişi`).getByTestId('task-open').click();
  await expect(page.getByRole('dialog').getByTestId('subtask-row')).toHaveCount(2);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/telefon-3-ayrinti.png` });
});
