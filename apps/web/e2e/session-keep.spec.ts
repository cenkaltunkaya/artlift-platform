import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Denetim 24.12.2026, ekran-telefon-21: oturum yenileme isteği sunucu yoğunluğu (429), sunucu hatası (5xx) ya da
 * bağlantı kopması yüzünden başarısız olursa kullanıcı giriş ekranına ATILMAZ. Yalnız sunucu açıkça "oturum geçersiz"
 * (401) dediğinde girişe yönlendirilir.
 */
test('oturum yenileme 429/503/bağlantı hatası verince giriş ekranına atılmaz; 401 verince atılır', async ({ page }) => {
  await loginOwner(page);
  // Erişim süresi dolmuş gibi: cari listesi 401 döner, panel sessizce oturumu yenilemeye çalışır.
  await page.route('**/api/v1/customers?**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'UNAUTHENTICATED', messageKey: 'errors.unauthenticated' }) }));
  for (const fail of ['429', '503', 'abort'] as const) {
    await page.unroute('**/api/v1/auth/refresh');
    let asked = 0;
    await page.route('**/api/v1/auth/refresh', (r) => {
      asked++;
      return fail === 'abort' ? r.abort('internetdisconnected') : r.fulfill({ status: Number(fail), contentType: 'application/json', body: JSON.stringify({ code: 'RATE_LIMITED', messageKey: 'errors.rateLimited' }) });
    });
    await page.goto('/customers');
    await expect.poll(() => asked, { message: fail }).toBeGreaterThan(0);
    await page.waitForTimeout(1500);
    expect(new URL(page.url()).pathname, fail).toBe('/customers');
  }
  // Sunucu oturumu açıkça reddederse giriş ekranı.
  await page.unroute('**/api/v1/auth/refresh');
  await page.route('**/api/v1/auth/refresh', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'UNAUTHENTICATED', messageKey: 'errors.unauthenticated' }) }));
  await page.goto('/customers');
  await page.waitForURL(/\/login/);
});
