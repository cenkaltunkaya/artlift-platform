import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

const SHOTS = process.env.SHOT_DIR;

/**
 * 26.12.2026 (Cenk, ADR-0013): yönetim şirketi ayrı caridir; yönettiği binalar altına ayrı cari olarak eklenir,
 * her binanın hesabı kendine aittir, şirket sayfası hepsini toplamıyla gösterir.
 */
test('yönetim şirketi açılır, altına bina eklenir, bina kendi asansörleriyle ayrı cari olur', async ({ page }) => {
  test.setTimeout(90_000);
  const tag = String(Date.now()).slice(-6);
  const co = `E2E Gençsa Yönetim ${tag}`;
  const apt = `E2E Gençsa Apartmanı ${tag}`;
  await loginOwner(page);

  await page.goto('/customers/new');
  await page.getByRole('radio', { name: /Yönetim şirketi/ }).click();
  // Yönetim şirketinin kendi asansörü olmaz: sayaç gizlenir.
  await expect(page.getByText('Kaç asansör var?')).toHaveCount(0);
  await page.getByLabel('Firma / bina adı').fill(co);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}ys-1-yeni-sirket.png` });
  await page.getByRole('button', { name: 'Cariyi kaydet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: co })).toBeVisible();
  const managed = page.getByTestId('managed-buildings');
  await expect(managed).toContainText('Bu şirkete bağlı bina yok');
  await expect(page.getByTestId('customer-elevators')).toHaveCount(0);

  // Bina ekle: şirkete bağlı yeni cari, asansörleriyle birlikte.
  await managed.getByRole('link', { name: 'Bina ekle' }).click();
  await expect(page.getByTestId('locked-parent')).toContainText(co);
  await page.getByLabel('Firma / bina adı').fill(apt);
  await page.getByRole('button', { name: 'Artır' }).click();
  await page.getByRole('button', { name: 'Cariyi kaydet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: apt })).toBeVisible();
  await expect(page.getByTestId('customer-parent')).toContainText(co);
  await expect(page.getByTestId('customer-elevators')).toContainText('Asansör 2');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}ys-3-bina-carisi.png` });

  // Şirket sayfası binayı asansör sayısı ve bakiyesiyle listeler.
  await page.getByTestId('customer-parent').getByRole('link', { name: co }).click();
  await expect(page.getByRole('heading', { level: 1, name: co })).toBeVisible();
  await expect(managed.getByRole('link', { name: new RegExp(apt) })).toContainText('2 asansör');
  await expect(page.getByTestId('managed-total')).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}ys-2-sirket-sayfasi.png` });

  // Masaüstü cari listesinde şirket rozetiyle, bağlı bina şirket adıyla görünür (canlı denemede eksik çıkmıştı).
  await page.goto(`/customers?q=${tag}`);
  const table = page.locator('table');
  await expect(table.locator('tr', { has: page.getByRole('link', { name: co, exact: true }) }).getByText('Yönetim şirketi', { exact: true })).toBeVisible();
  await expect(table.locator('tr', { has: page.getByRole('link', { name: apt, exact: true }) })).toContainText(co);
  await table.getByRole('link', { name: co, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: co })).toBeVisible();

  // Bağ, binanın düzenleme formundan kaldırılabilir; bina şirket listesinden düşer, hesabı kendisinde kalır.
  await managed.getByRole('link', { name: new RegExp(apt) }).click();
  await expect(page.getByRole('heading', { level: 1, name: apt })).toBeVisible();
  const dialog = page.getByRole('dialog');
  await page.getByTestId('record-edit').first().click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Yönetim şirketi', { exact: true }).selectOption('');
  await dialog.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByTestId('customer-parent')).toHaveCount(0);
});
