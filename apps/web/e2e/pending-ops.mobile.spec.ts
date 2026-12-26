import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/** Bekleyen işlemler telefonda: Menü düğmesinde rozet, çekmecede madde ve sayı, satırlarda büyük dokunma alanı. */
test('telefonda Menü rozeti bekleyen işlemi sayar; çekmeceden liste açılır, düğmeler en az 44 px', async ({ page }) => {
  await loginOwner(page);
  await page.route('**/api/v1/payments', (r) => (r.request().method() === 'POST' ? r.abort('internetdisconnected') : r.continue()));
  await page.evaluate(() =>
    localStorage.setItem(
      'artlift.payment-queue',
      JSON.stringify(
        ['Lale Sitesi', 'Çınar Apartmanı'].map((customerName, i) => ({
          clientId: crypto.randomUUID(),
          customerName,
          createdAt: new Date(Date.now() - i * 60_000).toISOString(),
          body: { customerId: '00000000-0000-7000-8000-000000000000', amount: '750.00', method: 'CASH', payerName: 'Deneme' },
        })),
      ),
    ),
  );
  await page.goto('/');
  const tabs = page.getByRole('navigation', { name: 'Hızlı geçiş' });
  const menu = tabs.getByRole('button', { name: /Menü/ });
  await expect(menu).toContainText('2 bekleyen işlem');
  await expect(page.getByTestId('pending-notice')).toContainText('2 işlem gönderilmeyi bekliyor');
  await menu.click();
  await page.getByRole('dialog').getByRole('button', { name: /^Genel/ }).click();
  const item = page.getByRole('dialog').getByRole('link', { name: /Bekleyen işlemler/ });
  await expect(item).toContainText('2');
  await item.click();
  await expect(page).toHaveURL(/\/pending$/);
  const rows = page.getByTestId('pending-list').getByRole('listitem');
  await expect(rows).toHaveCount(2);
  // Tek elle kullanım: dokunma alanı en az 44 px.
  for (const b of [rows.first().getByRole('button', { name: 'Yeniden gönder' }), page.getByRole('button', { name: 'Hepsini şimdi gönder' })]) {
    const box = await b.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  // Sayfa telefonda yana taşmaz.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.evaluate(() => localStorage.removeItem('artlift.payment-queue'));
});
