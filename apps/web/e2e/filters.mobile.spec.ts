import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Cenk 19.12: telefonda liste sayfalarının süzgeç ve sekme alanları ekranı kaplıyordu. Telefonda sekmeler tek
 * düğme ("Açık · 3 ▾"), süzgeçler arama yanında tek "Süzgeç" düğmesi + alttan açılan sayfa olur.
 * Dosya adı `.mobile.spec.ts`: yalnız "mobil" projesinde koşar. SHOT_DIR verilirse ekran görüntüsü alınır.
 */
const SHOTS = process.env.SHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(400); // açılış geçişi bitsin
  await page.screenshot({ path: `${SHOTS}${name}.png` });
};

test.describe('telefon (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('bakım listesinde süzgeçler tek satır; süzgeç sayfası adresi ve sayıyı günceller', async ({
    page,
  }) => {
    await loginOwner(page);
    await page.goto('/maintenance');
    const bar = page.getByTestId('mobile-filter-bar');
    await expect(bar).toBeVisible();
    // Eski görünümdeki ayrı satır seçim kutuları telefonda yok.
    await expect(page.getByRole('combobox')).toHaveCount(0);
    const search = bar.getByRole('searchbox', { name: 'Asansör, bina veya cari ara' });
    const button = bar.getByRole('button', { name: 'Süzgeç', exact: true });
    await expect(search).toBeVisible();
    await expect(button).toBeVisible();
    // Arama kutusu ve Süzgeç düğmesi aynı satırda.
    const [sb, bb] = [await search.boundingBox(), await button.boundingBox()];
    expect(Math.abs(sb!.y + sb!.height / 2 - (bb!.y + bb!.height / 2))).toBeLessThan(4);
    await shot(page, 'bakim-kapali');

    await button.click();
    const sheet = page.getByRole('dialog', { name: 'Süzgeçler' });
    await expect(sheet).toBeVisible();
    await shot(page, 'bakim-acik');
    await sheet.getByLabel('Teknisyen').selectOption('none');
    await expect(page).toHaveURL(/technicianId=none/);
    await sheet.getByRole('button', { name: 'Sonuçları göster' }).click();
    await expect(sheet).toBeHidden();
    await expect(bar.getByRole('button', { name: 'Süzgeç, 1 süzgeç açık' })).toBeVisible();
    const chip = bar.getByRole('button', { name: /^Süzgeci kaldır: Teknisyen atanmamış/ });
    await expect(chip).toBeVisible();
    await shot(page, 'bakim-suzgecli');

    // Temizle: süzgeç kalkar, adres temizlenir, sayı kaybolur.
    await bar.getByRole('button', { name: 'Süzgeç, 1 süzgeç açık' }).click();
    await sheet.getByRole('button', { name: 'Temizle' }).click();
    await expect(page).not.toHaveURL(/technicianId=/);
    await expect(sheet.getByLabel('Teknisyen')).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(bar.getByRole('button', { name: 'Süzgeç', exact: true })).toBeVisible();
    await expect(chip).toHaveCount(0);

    // Etiketteki çarpı da süzgeci kaldırır.
    await page.goto('/maintenance?technicianId=none');
    await bar.getByRole('button', { name: /^Süzgeci kaldır: Teknisyen atanmamış/ }).click();
    await expect(page).not.toHaveURL(/technicianId=/);
  });

  test('iş emirlerinde sekme seçici sekmeyi değiştirir', async ({ page }) => {
    await loginOwner(page);
    await page.goto('/work-orders');
    await expect(page.getByRole('tab')).toHaveCount(0);
    const picker = page.getByTestId('mobile-tab-select');
    await expect(picker).toHaveAccessibleName(/^İş emri görünümü: Genel bakış/);
    await shot(page, 'is-emirleri-kapali');
    await picker.click();
    const sheet = page.getByRole('dialog', { name: 'İş emri görünümü' });
    await expect(sheet.getByRole('button', { name: /Genel bakış/ }).first()).toHaveAttribute('aria-current', 'true');
    await shot(page, 'is-emirleri-sekme-acik');
    await sheet.getByRole('button', { name: /^Devam ediyor/ }).click();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/tab=IN_PROGRESS/);
    await expect(picker).toHaveAccessibleName(/^İş emri görünümü: Devam ediyor/);

    // Süzgeç sayfası: sorumlu seçilince sayı görünür (tür 24.12.2026'dan beri üstteki düğmelerde).
    await page.getByRole('button', { name: 'Süzgeç', exact: true }).click();
    const filters = page.getByRole('dialog', { name: 'Süzgeçler' });
    await filters.getByLabel('Sorumlu').selectOption({ index: 1 });
    await shot(page, 'is-emirleri-suzgec-acik');
    await filters.getByRole('button', { name: 'Sonuçları göster' }).click();
    await expect(page.getByRole('button', { name: 'Süzgeç, 1 süzgeç açık' })).toBeVisible();
  });

  test('acil parça taleplerinde sekme seçici', async ({ page }) => {
    await loginOwner(page);
    await page.goto('/part-requests');
    await expect(page.getByRole('tab')).toHaveCount(0);
    const picker = page.getByTestId('mobile-tab-select');
    await expect(picker).toHaveAccessibleName(/^Talep durumu: Açık/);
    await shot(page, 'parca-talepleri-kapali');
    await picker.click();
    const sheet = page.getByRole('dialog', { name: 'Talep durumu' });
    await shot(page, 'parca-talepleri-acik');
    await sheet.getByRole('button', { name: /^Fiyat bekleyen/ }).click();
    await expect(page).toHaveURL(/tab=AWAITING_PRICE/);
    await expect(picker).toHaveAccessibleName(/^Talep durumu: Fiyat bekleyen/);
    // Klavye: Escape kapatır.
    await picker.click();
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  });
});
