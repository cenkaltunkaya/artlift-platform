import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

// Cenk 26.12.2026: bildirimler yukarıdan iner, sağında kolay basılan çarpı vardır, yukarı itince kaybolur.

const toasts = (page: Page) => page.locator('[data-sonner-toast]');

/** Menüde simge silinirken sunucu hata verir: pencere (menü) açıkken kırmızı bildirim çıkar. */
async function errorInMenu(page: Page) {
  await page.route('**/me/menu-favorites', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"INTERNAL"}' }));
  await page.goto('/');
  await page.locator('[data-tabbar] button', { hasText: 'Menü' }).tap();
  const menu = page.getByTestId('phone-menu');
  await menu.getByRole('button', { name: 'Düzenle' }).tap();
  await menu.getByRole('button', { name: /^Kaldır|^Sil/ }).first().tap();
  await expect(toasts(page)).toHaveCount(1);
  await expect(toasts(page)).toHaveAttribute('data-type', 'error');
  // İniş hareketi bitsin.
  await page.waitForTimeout(500);
  return menu;
}

test('bildirim üstten iner, çarpısı parmak boyunda; dokununca bildirim kapanır, açık pencere kapanmaz', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top: 62, bottom: 34, left: 0, right: 0 } } as never);
  await loginOwner(page);
  const menu = await errorInMenu(page);
  const box = (await toasts(page).boundingBox())!;
  // Telefonun saat/pil şeridinin altında, ekranın üst kısmında.
  expect(box.y).toBeGreaterThanOrEqual(62);
  expect(box.y).toBeLessThan(90);
  const close = toasts(page).getByRole('button', { name: 'Kapat' });
  const x = (await close.boundingBox())!;
  expect(x.width).toBeGreaterThanOrEqual(44);
  expect(x.height).toBeGreaterThanOrEqual(44);
  expect(x.x + x.width).toBeGreaterThan(box.x + box.width - 4);
  await close.tap();
  await expect(toasts(page)).toHaveCount(0, { timeout: 1500 });
  await expect(menu).toBeVisible();
});

test('bildirim yukarı itince kaybolur', async ({ page }) => {
  await loginOwner(page);
  const menu = await errorInMenu(page);
  const box = (await toasts(page).boundingBox())!;
  const at = { x: box.x + 80, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, y?: number) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: y === undefined ? [] : [{ x: at.x, y }] });
  await touch('touchStart', at.y);
  for (let i = 1; i <= 6; i++) await touch('touchMove', at.y - i * 9);
  await touch('touchEnd');
  await expect(toasts(page)).toHaveCount(0, { timeout: 1500 });
  await expect(menu).toBeVisible();
});
