import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';
import { cleanupTasks, openTasks } from './tasks-todoist-flow';

const SHOTS = process.env.SHOTS_DIR;
const H = { 'x-requested-with': 'artlift' };

test.afterEach(async ({ page }) => {
  await cleanupTasks(page);
});

/** Telefonda görev penceresindeki iki yeni kutu ve firma kartı taşmadan sığar. */
test('telefon: nerede / kimin için ve çözüm ortağı kutuları, firma kartı taşmaz', async ({ page }) => {
  await loginOwner(page);
  const tag = `E2E${Date.now().toString().slice(-5)}`;
  const p = (await (await page.request.post('/api/v1/partners', { headers: H, data: { name: `${tag} Bursa Asansör Market` } })).json()) as { id: string };
  await page.request.post(`/api/v1/stock/suppliers/${p.id}/contacts`, { headers: H, data: { name: 'Ayşe Muhasebe', department: 'ACCOUNTING', phone: '0532 000 00 88', email: 'muhasebe@e2e.test' } });
  await openTasks(page);
  await page.getByRole('button', { name: 'Görev ekle', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Ne yapılacak').fill(`${tag} Fatura iste`);
  await dlg.getByTestId('place-input').fill('Gökçe Apartmanı');
  await dlg.getByTestId('partner-input').fill(tag);
  await dlg.getByRole('option', { name: new RegExp(`${tag} Bursa`) }).click();
  await page.waitForTimeout(300);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ortak-telefon-1-pencere.png` });
  await dlg.getByRole('button', { name: 'Kaydet' }).click();
  const row = page.getByTestId('task-row').filter({ hasText: `${tag} Fatura iste` });
  await expect(row).toContainText('Gökçe Apartmanı');
  await expect(row.getByTestId('task-partner')).toBeVisible();

  await page.goto(`/stock/suppliers/${p.id}`);
  await expect(page.getByTestId('supplier-contacts')).toContainText('Ayşe Muhasebe');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ortak-telefon-2-kart.png`, fullPage: true });
});
