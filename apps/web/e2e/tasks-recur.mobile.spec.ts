import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';
import { cleanupTasks, openTasks } from './tasks-todoist-flow';

const SHOTS = process.env.SHOTS_DIR;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test.afterEach(async ({ page }) => {
  await cleanupTasks(page);
});

/** Telefonda hızlı ekleme tanıma satırı ve ekler taşmadan görünür. */
test('telefon: "cuma saat 9 her ay" tanınır, ek eklenir', async ({ page }) => {
  await loginOwner(page);
  const tag = `E2E${Date.now().toString().slice(-5)}`;
  await openTasks(page);
  const quick = page.getByTestId('task-quick-add');
  await quick.fill(`${tag} Fatura kes cuma saat 9 her ay`);
  const chips = page.getByTestId('task-quick-parsed');
  await expect(chips).toContainText('09:00');
  await expect(chips).toContainText('Her ay');
  await chips.scrollIntoViewIfNeeded();
  const w = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(w).toBeLessThanOrEqual(1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/tekrar-tel-1-hizli.png` });
  await page.getByRole('button', { name: 'Ekle', exact: true }).click();
  const row = page.getByTestId('task-row').filter({ hasText: `${tag} Fatura kes` });
  await expect(row.getByTestId('task-recurrence-badge')).toHaveText('Her ay');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/tekrar-tel-2-liste.png` });
  await row.getByText(`${tag} Fatura kes`).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByTestId('task-files-input').setInputFiles([
    { name: 'fatura.png', mimeType: 'image/png', buffer: PNG },
    { name: 'teklif.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%test\n') },
  ]);
  await expect(dlg.getByTestId('task-files').getByRole('link')).toHaveCount(2);
  await dlg.getByTestId('task-files').scrollIntoViewIfNeeded();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/tekrar-tel-3-ekler.png` });
});
