import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/** Denetim 24.12.2026 — web kod kalitesi ve hız/erişilebilirlik maddelerinin testleri (madde kimliği test adında). */

const fail500 = { status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL', messageKey: 'errors.internal' }) };

/** Verilen API ucu hata verirken sayfada "kayıt yok/bulunamadı" yerine hata kutusu çıkar; düzelince kaybolur. */
async function expectLoadError(page: Page, url: string, apiRe: RegExp, emptyText: RegExp) {
  let fail = true;
  await page.route(apiRe, (route) => (fail ? route.fulfill(fail500) : route.continue()));
  await page.goto(url);
  const box = page.getByTestId('load-error').first();
  await expect(box).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(emptyText)).toHaveCount(0);
  fail = false;
  await box.getByRole('button', { name: 'Tekrar dene' }).click();
  await expect(page.getByTestId('load-error')).toHaveCount(0, { timeout: 30_000 });
  await page.unroute(apiRe);
}

test('web-kod-04: stok, personel ve cari ekranları sunucu hatasında "kayıt yok" demez', async ({ page }) => {
  test.setTimeout(180_000);
  await loginOwner(page);
  await expectLoadError(page, '/stock/materials', /\/api\/v1\/materials\?/, /malzeme yok|Henüz malzeme/i);
  await expectLoadError(page, '/stock/suppliers', /\/api\/v1\/stock\/suppliers/, /tedarikçi yok|Henüz tedarikçi/i);
  await expectLoadError(page, '/staff', /\/api\/v1\/staff(\?|$)/, /personel yok|kayıt yok/i);
  // Ayrıntı sayfası: sunucu hatası "bulunamadı" sayılmaz.
  await expectLoadError(page, '/account/payments/00000000-0000-4000-8000-000000000000', /\/api\/v1\/payments\/0000/, /bulunamadı/i);
});

test('web-kod-04: gerçekten olmayan kayıt (404) hâlâ "bulunamadı" der', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/account/payments/00000000-0000-4000-8000-000000000000');
  await expect(page.getByText(/bulunamadı/i)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('load-error')).toHaveCount(0);
});

test('web-kod-05: oturum bilgisi eldeyken arka plan tazelemesi başarısız olursa açık form kaybolmaz', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  await page.goto('/customers/new');
  const name = page.locator('main input[type=text], main input:not([type])').first();
  await name.fill('Kaybolmamalı A.Ş.');
  await page.route(/\/api\/v1\/me$/, (route) => route.fulfill(fail500));
  // İnternet gidip geldiğinde React Query oturum bilgisini yeniden ister.
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  await page.waitForResponse((r) => /\/api\/v1\/me$/.test(r.url()) && r.status() === 500, { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  await expect(name).toHaveValue('Kaybolmamalı A.Ş.');
  await expect(page.getByRole('navigation').first()).toBeVisible();
});

test('web-kod-03: teknisyen listeleri yüklenemeyince "iş yok" demez', async ({ page }) => {
  test.setTimeout(180_000);
  await loginOwner(page);
  await expectLoadError(page, '/field', /\/api\/v1\/maintenance\/mine/, /bakım yok/i);
  await expectLoadError(page, '/field/faults', /\/api\/v1\/faults\/mine/, /arıza yok/i);
  await expectLoadError(page, '/field/work-orders', /\/api\/v1\/work-orders\?/, /iş emri yok|iş yok/i);
});

test('web-kod-09: ana sayfa kutusu hata olunca sonsuz gri kutu yerine "Tekrar dene" gösterir', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  let fail = true;
  await page.route(/\/api\/v1\/faults\?tab=open/, (route) => (fail ? route.fulfill(fail500) : route.continue()));
  await page.goto('/');
  const row = page.getByTestId('load-error-inline').first();
  await expect(row).toBeVisible({ timeout: 40_000 });
  fail = false;
  await row.getByRole('button', { name: 'Tekrar dene' }).click();
  await expect(page.getByTestId('load-error-inline')).toHaveCount(0, { timeout: 30_000 });
});
