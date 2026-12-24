import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';
import { cleanupTasks, openTasks } from './tasks-todoist-flow';

const SHOTS = process.env.SHOTS_DIR;
const H = { 'x-requested-with': 'artlift' };

test.afterEach(async ({ page }) => {
  await cleanupTasks(page);
});

/** 24.12.2026 (Cenk): görevde "Nerede / kimin için" (cari önerisi) ve "Çözüm ortağı" (bulunamazsa Ekle); firma kartında kişiler. */
test('görev: nerede / kimin için, çözüm ortağı ekle; firma kartında kişi ve görev', async ({ page }) => {
  await loginOwner(page);
  const tag = `E2E${Date.now().toString().slice(-5)}`;
  const cust = (await (await page.request.post('/api/v1/customers', { headers: H, data: { name: `${tag} Efe Plaza Yönetimi` } })).json()) as { id: string; name: string };
  await openTasks(page);
  await page.getByRole('button', { name: 'Görev ekle', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Ne yapılacak').fill(`${tag} Buton siparişi`);
  // 3 harf sonrası cari önerisi.
  await dlg.getByTestId('place-input').fill(tag);
  await dlg.getByRole('option', { name: new RegExp(cust.name) }).click();
  await expect(dlg.getByTestId('place-picked')).toHaveAttribute('data-summary', cust.name);
  // Firma yok: "Ekle" ile yalnız adla açılır.
  await dlg.getByTestId('partner-input').fill(`${tag} Ametal`);
  await dlg.getByTestId('partner-add').click();
  await expect(dlg.getByTestId('partner-picked')).toHaveAttribute('data-summary', `${tag} Ametal`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ortak-1-gorev-penceresi.png` });
  await dlg.getByRole('button', { name: 'Kaydet' }).click();

  const row = page.getByTestId('task-row').filter({ hasText: `${tag} Buton siparişi` });
  await expect(row).toContainText(cust.name);
  await expect(row.getByTestId('task-partner')).toHaveText(`${tag} Ametal`);

  // Serbest yazı: cari değilse olduğu gibi kalır.
  await page.getByRole('button', { name: 'Görev ekle', exact: true }).first().click();
  await dlg.getByLabel('Ne yapılacak').fill(`${tag} Halat ölçüsü`);
  await dlg.getByTestId('place-input').fill('Depo arkası');
  await dlg.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByTestId('task-row').filter({ hasText: `${tag} Halat ölçüsü` })).toContainText('Depo arkası');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ortak-2-liste.png`, fullPage: true });

  // Firma kartı: kişi ekle (bölüm), Ara düğmesi, görev listesi.
  await row.getByTestId('task-partner').click();
  await expect(page).toHaveURL(/\/stock\/suppliers\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('supplier-tasks')).toContainText(`${tag} Buton siparişi`);
  await page.getByRole('button', { name: 'Kişi ekle' }).click();
  const cd = page.getByRole('dialog');
  await cd.getByLabel('Ad soyad').fill('Ali Teknik');
  await cd.getByLabel('Telefon').fill('0532 000 00 77');
  await cd.getByRole('button', { name: 'Kaydet' }).click();
  const contacts = page.getByTestId('supplier-contacts');
  await expect(contacts).toContainText('Ali Teknik');
  await expect(contacts).toContainText('Teknik');
  await expect(contacts.getByRole('link', { name: /Ali Teknik/ }).first()).toHaveAttribute('href', 'tel:05320000077');
  // Tür ve IBAN.
  await page.getByRole('button', { name: 'Düzenle', exact: true }).click();
  await cd.getByLabel('Türü').selectOption('SUBCONTRACTOR');
  await cd.getByLabel('IBAN').fill('TR33 0006 1005 1978 6457 8413 26');
  await cd.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Taşeron');
  await expect(page.getByText('TR33 0006 1005 1978 6457 8413 26')).toBeVisible();
  await page.waitForTimeout(4500);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ortak-3-firma-karti.png`, fullPage: true });

  // Görev penceresinde firma ve kişisi, Ara düğmesiyle.
  await openTasks(page);
  await row.getByTestId('task-open').click();
  await expect(page.getByRole('dialog').getByTestId('task-partner-detail')).toContainText('Ali Teknik');
  await page.waitForTimeout(400);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ortak-4-ayrinti.png` });
});
