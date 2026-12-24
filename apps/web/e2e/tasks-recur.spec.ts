import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';
import { cleanupTasks, openTasks } from './tasks-todoist-flow';

const SHOTS = process.env.SHOTS_DIR;
// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test.afterEach(async ({ page }) => {
  await cleanupTasks(page);
});

/** 24.12.2026 (3. adım): hızlı eklemede tarih/saat/tekrar tanıma, tekrarlayan görev, fotoğraf eki. */
test('görev: "yarın 14:00 her hafta" tanınır; tamamlanınca sonraki açılır; fotoğraf eklenir', async ({ page }) => {
  await loginOwner(page);
  const tag = `E2E${Date.now().toString().slice(-5)}`;
  await openTasks(page);
  const quick = page.getByTestId('task-quick-add');
  await quick.fill(`${tag} Kasa sayımı yarın 14:00 her hafta`);
  const chips = page.getByTestId('task-quick-parsed');
  await expect(chips).toContainText('14:00');
  await expect(chips).toContainText('Her hafta');
  await expect(chips).toContainText(`Başlık: ${tag} Kasa sayımı`);
  await chips.scrollIntoViewIfNeeded();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/tekrar-1-hizli-ekleme.png` });
  await quick.press('Enter');

  const row = page.getByTestId('task-row').filter({ hasText: `${tag} Kasa sayımı` });
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId('task-recurrence-badge')).toHaveText('Her hafta');
  await expect(row).not.toContainText('yarın');

  // Ayrıntı: fotoğraf eki.
  await row.getByText(`${tag} Kasa sayımı`).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByTestId('task-files')).toBeVisible();
  await dlg.getByTestId('task-files-input').setInputFiles({ name: 'kasa.png', mimeType: 'image/png', buffer: PNG });
  await expect(dlg.getByTestId('task-files').getByRole('link', { name: 'kasa.png' })).toBeVisible();
  await expect(dlg).toContainText('Her hafta');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/tekrar-2-ayrinti-ek.png` });
  await page.keyboard.press('Escape');

  // Tamamla: sonraki hafta için yenisi açılır.
  await row.getByRole('checkbox').first().click();
  await expect(page.getByText(/Sonraki:/)).toBeVisible();
  await expect(page.getByTestId('task-row').filter({ hasText: `${tag} Kasa sayımı` })).toHaveCount(1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/tekrar-3-sonraki.png` });

  // Pencerede Tekrar seçimi: tarih yoksa kapalı.
  await page.getByRole('button', { name: 'Görev ekle', exact: true }).first().click();
  const nd = page.getByRole('dialog');
  await nd.getByRole('button', { name: 'Tarihsiz' }).click();
  await expect(nd.getByTestId('task-recurrence')).toBeDisabled();
  await nd.getByRole('button', { name: 'Bugün' }).click();
  await nd.getByTestId('task-recurrence').selectOption('MONTHLY');
  await nd.getByLabel('Ne yapılacak').fill(`${tag} Aylık rapor`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/tekrar-4-pencere.png` });
  await nd.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByTestId('task-row').filter({ hasText: `${tag} Aylık rapor` }).getByTestId('task-recurrence-badge')).toHaveText('Her ay');
});
