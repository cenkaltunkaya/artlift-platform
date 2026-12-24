import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Saha taraması 19.12 (hata 10): sunucu hata verince liste "kayıt yok" dememeli;
 * açık bir hata kutusu ve "Tekrar dene" görünmeli, sunucu düzelince liste gelmeli.
 */
const LISTS = [
  { page: '/faults', api: /\/api\/v1\/faults\?/, empty: /Açık arıza yok/ },
  { page: '/maintenance', api: /\/api\/v1\/maintenance\?/, empty: /Bu süzgece uyan bakım yok/ },
  { page: '/customers', api: /\/api\/v1\/customers\?/, empty: /Henüz cari yok|Aramaya uyan cari bulunamadı/ },
  { page: '/quotes', api: /\/api\/v1\/quotes\?/, empty: /teklif yok/i },
];

for (const l of LISTS) {
  test(`${l.page}: sunucu hatasında "kayıt yok" yerine hata kutusu ve Tekrar dene`, async ({ page }) => {
    test.setTimeout(60_000);
    await loginOwner(page);
    let fail = true;
    await page.route(l.api, (route) =>
      fail ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL', messageKey: 'errors.internal' }) }) : route.continue(),
    );
    await page.goto(l.page);
    const box = page.getByTestId('load-error');
    await expect(box).toBeVisible({ timeout: 20_000 });
    await expect(box.getByText('Liste yüklenemedi')).toBeVisible();
    await expect(page.getByText(l.empty)).toHaveCount(0);
    fail = false;
    await box.getByRole('button', { name: 'Tekrar dene' }).click();
    await expect(page.getByTestId('load-error')).toHaveCount(0, { timeout: 20_000 });
  });
}
