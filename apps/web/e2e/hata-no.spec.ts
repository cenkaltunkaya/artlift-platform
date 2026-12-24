import { expect, test } from '@playwright/test';

// Denetim test-01: sunucu beklenmeyen hata verince ekranda hata numarası görünür (kullanıcı aradığında kayıtta bulunur).
test('test-01: beklenmeyen sunucu hatasında hata numarası gösterilir', async ({ page }) => {
  await page.route('**/api/v1/auth/login', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL', messageKey: 'errors.internal', errorId: 'AB12CD34' }) }),
  );
  await page.goto('/login');
  await page.getByLabel('Telefon numarası').fill('0532 111 22 33');
  await page.getByLabel('Şifre', { exact: true }).fill('Deneme2026');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page.getByText(/AB12CD34/).first()).toBeVisible();
});
