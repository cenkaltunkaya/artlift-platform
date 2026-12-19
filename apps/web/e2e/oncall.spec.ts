import { expect, test } from '@playwright/test';
import { loginOwner, randomPhone, pickTechnician } from './helpers';

/** Mesai saatleri ayarı ve nöbet takvimi: kişi atama, sırayla doldurma. */
test('mesai saatleri değiştirilir; nöbet haftasına kişi atanır ve liste sırayla doldurulur', async ({ page }) => {
  const tag = String(Date.now()).slice(-5);
  await loginOwner(page);

  // Nöbet tutacak personel.
  await page.goto('/users/new');
  await page.getByLabel('Ad', { exact: true }).fill('Nöbetçi');
  await page.getByLabel('Soyad').fill(`Usta${tag}`);
  await page.getByLabel('Cep telefonu').fill(randomPhone());
  await page.getByText('Teknisyen', { exact: true }).click();
  await page.getByRole('button', { name: 'Personeli ekle' }).click();
  await page.getByRole('button', { name: 'Tamam' }).click();
  const person = `Nöbetçi Usta${tag}`;

  // Mesai saatleri: cumartesi yarım gün açılır, kaydedilir, sonra eski haline döndürülür.
  await page.goto('/settings#work-hours');
  await expect(page.getByRole('heading', { name: 'Mesai saatleri' })).toBeVisible();
  const saturday = page.getByLabel('Cumartesi', { exact: true });
  await saturday.check();
  await page.getByLabel('Cumartesi bitiş').fill('13:00');
  await page.getByRole('button', { name: 'Mesai saatlerini kaydet' }).click();
  await expect(page.getByText('Mesai saatleri kaydedildi.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Cumartesi bitiş')).toHaveValue('13:00');
  await page.getByLabel('Cumartesi', { exact: true }).uncheck();
  await page.getByRole('button', { name: 'Mesai saatlerini kaydet' }).click();
  await expect(page.getByLabel('Cumartesi bitiş')).toHaveCount(0);

  // Nöbet takvimi: bu haftaya kişi atanır, üst kartta görünür.
  await page.goto('/on-call');
  await expect(page.getByRole('heading', { level: 1, name: 'Nöbet takvimi' })).toBeVisible();
  const thisWeek = page.locator('li', { has: page.getByText('Bu hafta', { exact: true }) });
  const field = thisWeek.getByRole('button', { name: /nöbetçi|Nöbet/i }).first();
  const before = (await field.textContent()) ?? '';
  await pickTechnician(page, field, person);
  // Saha 19.12 (hata 17): seçim kendiliğinden kaydedilmez; Vazgeç geri alır, Kaydet kaydeder.
  await expect(thisWeek.getByText(/Bu haftanın nöbetçisi değişiyor/)).toBeVisible();
  await thisWeek.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(field).toHaveText(before);
  await pickTechnician(page, field, person);
  await thisWeek.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByText(new RegExp(`haftası nöbetçisi: ${person}`)).first()).toBeVisible();
  await expect(page.getByText(person).first()).toBeVisible();
  await expect(page.locator('a[href^="tel:"]')).toBeVisible();

  // Sırayla doldurma: önümüzdeki 4 hafta, üzerine yazarak.
  await page.getByRole('button', { name: 'Sırayla doldur' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Kaç hafta').fill('4');
  await dialog.getByLabel(person).check();
  await dialog.getByLabel('Önceden atanmış haftaların da üzerine yaz').check();
  await dialog.getByRole('button', { name: 'Listeyi doldur' }).click();
  await expect(page.getByText(/4 hafta dolduruldu/)).toBeVisible();
  await expect(page.locator('li').getByRole('button', { name: /nöbetçi|Nöbet/i }).filter({ hasText: person })).toHaveCount(5);
});
