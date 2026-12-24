import { expect, test } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * Kişi rehberi (20.12.2026, Cenk isteği): cari açılınca yazılan yetkili rehbere girer; rehberden kişi eklenip cari
 * formunda seçilir; kişi kartında Ara / WhatsApp / E-posta ve görevli olduğu yerler görünür.
 */
test('cari yetkilisi rehbere girer; rehberden seçilen kişi cariye ve binaya bağlanır', async ({ page }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  const phone = randomPhone();
  const digits = phone.replace(/^0/, '');
  await loginOwner(page);

  // 1) Cari formunda ad yazılır (rehberden seçilmeden): kaydedince rehbere kendiliğinden girer.
  const cari = `E2E Gökçe Apartmanı ${tag}`;
  await page.goto('/customers/new');
  await page.getByLabel('Firma / bina adı').fill(cari);
  await page.getByLabel('Yetkili / muhatap').fill(`E2E Ayşe ${tag}`);
  await expect(page.getByRole('button', { name: new RegExp(`E2E Ayşe ${tag}.*yeni kişi olarak eklensin`) })).toBeVisible();
  await page.getByLabel('Sıfatı').selectOption('BUILDING_MANAGER');
  await page.getByLabel('Telefon', { exact: true }).fill(phone);
  await page.getByRole('button', { name: 'Cariyi kaydet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: cari })).toBeVisible();
  const header = page.getByTestId('customer-contact');
  await expect(header).toContainText('Bina yöneticisi');
  await expect(header.getByRole('link', { name: `E2E Ayşe ${tag}`, exact: true })).toBeVisible();
  await expect(header.getByRole('link', { name: `E2E Ayşe ${tag} kişisini ara` })).toHaveAttribute('href', `tel:+90${digits}`);
  await expect(header.getByRole('link', { name: /WhatsApp/ })).toHaveAttribute('href', `https://wa.me/90${digits}`);
  // Düzenleme formunda kişi kart olarak görünür.
  await page.getByTestId('record-edit').click();
  await expect(page.getByTestId('contact-picked')).toContainText(`E2E Ayşe ${tag}`);

  // Rehberde Türkçe harfsiz arama ile bulunur; nerede görevli olduğu yazar.
  await page.goto('/contacts');
  await page.getByPlaceholder('Ad, telefon, e-posta veya kurum ara').fill(`ayse ${tag}`);
  const row = page.getByTestId('contact-list').getByRole('row').filter({ hasText: `E2E Ayşe ${tag}` });
  await expect(row).toContainText(`Bina yöneticisi · ${cari}`);
  await expect(row.getByRole('link', { name: /WhatsApp/ })).toHaveAttribute('href', `https://wa.me/90${digits}`);

  // 2) Rehberden kişi ekle (görevli), sonra yeni cari formunda listeden seç.
  const phone2 = randomPhone();
  await page.goto('/contacts');
  await page.getByRole('button', { name: 'Kişi ekle' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Ad soyad').fill(`E2E Mehmet ${tag}`);
  await dialog.getByLabel('Telefon').fill(phone2);
  await dialog.getByLabel('E-posta').fill(`mehmet${tag}@test.local`);
  await dialog.getByLabel('Kişi türü').selectOption('CARETAKER');
  await dialog.getByRole('button', { name: 'Kişiyi ekle' }).click();
  await expect(page).toHaveURL(/\/contacts\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`E2E Mehmet ${tag}`);
  await expect(page.getByRole('link', { name: `E2E Mehmet ${tag} kişisine e-posta gönder` })).toHaveAttribute('href', `mailto:mehmet${tag}@test.local`);
  await expect(page.getByText('Bu kişi henüz bir cariye ya da binaya bağlı değil.')).toBeVisible();

  const cari2 = `E2E Lale Sitesi ${tag}`;
  await page.goto('/customers/new');
  await page.getByLabel('Firma / bina adı').fill(cari2);
  await page.getByLabel('Yetkili / muhatap').fill(`mehmet ${tag}`);
  await page.getByRole('option').filter({ hasText: `E2E Mehmet ${tag}` }).click();
  await expect(page.getByTestId('contact-picked')).toContainText(`E2E Mehmet ${tag}`);
  // Carinin boş telefon ve e-postası kişiden dolar.
  await expect(page.getByLabel('Telefon', { exact: true })).not.toHaveValue('');
  await expect(page.getByLabel('E-posta', { exact: true })).toHaveValue(`mehmet${tag}@test.local`);
  await page.getByLabel('Sıfatı').selectOption('CARETAKER');
  await page.getByRole('button', { name: 'Cariyi kaydet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: cari2 })).toBeVisible();
  await expect(page.getByTestId('customer-contact')).toContainText('Görevli');

  // 3) Bina ekle: yönetici caride seçili kişiden gelir ve aynı kişiye bağlanır.
  await page.getByRole('link', { name: 'Bina ekle' }).click();
  await expect(page.getByTestId('contact-picked')).toContainText(`E2E Mehmet ${tag}`);
  await page.getByRole('button', { name: 'Binayı kaydet' }).click();
  await expect(page.getByRole('link', { name: 'Asansör ekle' })).toBeVisible();

  // Kişi kartında cari ve bina görünür.
  await page.goto('/contacts');
  await page.getByPlaceholder('Ad, telefon, e-posta veya kurum ara').fill(`mehmet ${tag}`);
  await page.getByRole('link', { name: new RegExp(`E2E Mehmet ${tag}`) }).first().click();
  const links = page.getByTestId('contact-links');
  await expect(links.getByRole('link', { name: new RegExp(cari2) })).toHaveCount(2);
  await expect(links).toContainText('Görevli');
  await expect(links).toContainText('Bina yöneticisi');
});

/** Kişi kartından "Portala ekle" (20.12.2026, Cenk onayı): onaysız eklenir, kart portal durumunu gösterir. */
test('kişi kartından portala ekle', async ({ page }) => {
  test.setTimeout(90_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  await page.goto('/customers/new');
  const cari = `E2E Portal Sitesi ${tag}`;
  await page.getByLabel('Firma / bina adı').fill(cari);
  await page.getByLabel('Yetkili / muhatap').fill(`E2E Portal Kişi ${tag}`);
  await page.getByLabel('Telefon', { exact: true }).fill(randomPhone());
  await page.getByRole('button', { name: 'Cariyi kaydet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: cari })).toBeVisible();
  await page.getByTestId('customer-contact').getByRole('link', { name: `E2E Portal Kişi ${tag}`, exact: true }).click();

  const card = page.getByTestId('contact-portal');
  await expect(card).toContainText('Portalda değil.');
  await card.getByRole('button', { name: 'Portala ekle' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Nereye')).toHaveValue(/^customer:/);
  await expect(dialog.getByLabel('Yetkisi')).toBeDisabled();
  await dialog.getByRole('button', { name: 'Portala ekle' }).click();
  await expect(page.getByText(/portala eklendi, şifre belirleme SMS/)).toBeVisible();
  await expect(card).toContainText('Portalda');
  await expect(page.getByTestId('contact-portal-places')).toContainText(`Bina yöneticisi · ${cari} (tüm binalar)`);
});
