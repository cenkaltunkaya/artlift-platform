import { expect, test } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * Görüşme notları (20.12.2026, ofis kullanıcı denemesi): telefon yazılınca arayan tanınır, not cariye bağlanır,
 * "Geri dönülecek" listesinde bekler, "Geri dönüldü" ile kapanır; cari kartında da görünür.
 */
test('görüşme notu: arayan tanınır, geri dönülecek listesi, cari kartı', async ({ page }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  const phone = randomPhone();
  await loginOwner(page);

  const cari = `E2E Çınar Sitesi ${tag}`;
  await page.goto('/customers/new');
  await page.getByLabel('Firma / bina adı').fill(cari);
  await page.getByLabel('Yetkili / muhatap').fill(`E2E Selin ${tag}`);
  await page.getByLabel('Telefon', { exact: true }).fill(phone);
  await page.getByRole('button', { name: 'Cariyi kaydet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: cari })).toBeVisible();
  const customerUrl = page.url();

  // Görüşmeler sayfasından not: numara yazılınca rehberdeki kişi ve cari önerilir.
  await page.goto('/calls');
  await page.getByRole('button', { name: 'Görüşme notu' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Telefon', { exact: true }).fill(phone);
  await expect(dialog.getByText('Bu numara kayıtlı:')).toBeVisible();
  await dialog.getByRole('button', { name: new RegExp(`E2E Selin ${tag}.*Rehberde`) }).click();
  await expect(dialog.getByTestId('call-link')).toContainText(`E2E Selin ${tag} · ${cari}`);
  await dialog.getByRole('button', { name: 'Fatura / ödeme' }).click();
  await dialog.getByLabel('Not').fill(`E2E fatura kopyası istedi ${tag}`);
  await dialog.getByRole('switch', { name: /Geri dönülecek/ }).click();
  await dialog.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByText('Not kaydedildi; geri dönülecekler listesinde.')).toBeVisible();

  // Geri dönülecek sekmesinde bekler; "Geri dönüldü" ile kapanır.
  await page.getByRole('tab', { name: /Geri dönülecek/ }).click();
  const row = page.getByTestId('call-row').filter({ hasText: `E2E fatura kopyası istedi ${tag}` });
  await expect(row).toContainText('Fatura / ödeme');
  await expect(row).toContainText(cari);
  await expect(row.getByRole('link', { name: `E2E Selin ${tag} kişisini ara` })).toHaveAttribute('href', `tel:+90${phone.replace(/^0/, '')}`);
  await row.getByRole('button', { name: 'Geri dönüldü' }).click();
  await page.getByRole('dialog').getByLabel('Sonuç (isteğe bağlı)').fill('Mail ile gönderildi');
  await page.getByRole('dialog').getByRole('button', { name: 'Geri dönüldü' }).click();
  await expect(page.getByText('Geri dönüldü olarak işaretlendi.')).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.getByRole('tab', { name: 'Tümü' }).click();
  await expect(row).toContainText('Mail ile gönderildi');

  // Cari kartında "Görüşmeler": not görünür; buradan yazılan not cariye bağlı gelir.
  await page.goto(customerUrl);
  const card = page.getByTestId('customer-calls');
  await expect(card).toContainText(`E2E fatura kopyası istedi ${tag}`);
  await card.getByRole('button', { name: 'Not yaz' }).click();
  const d2 = page.getByRole('dialog');
  await expect(d2.getByTestId('call-link')).toContainText(cari);
  await expect(d2.getByText('Bu numarayla son görüşmeler')).toBeVisible();
  await d2.getByRole('radio', { name: 'Biz aradık' }).click();
  await d2.getByLabel('Not').fill(`E2E bakım günü bildirildi ${tag}`);
  await d2.getByRole('button', { name: 'Kaydet' }).click();
  await expect(card).toContainText(`E2E bakım günü bildirildi ${tag}`);
});
