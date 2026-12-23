import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';
import { installApp, mk, portalPage, portalUser, tagOf } from './portal-kit';

test.use({ actionTimeout: 15_000 });

/** 22.12.2026 (Cenk): ödeme hatırlatmasında uygulama bildirimi; uygulama kurulu değilse seçenek pasif ve nedeni yazılı. */
test('ödeme hatırlatması: uygulama bildirimi seçeneği, kurulu değilse pasif; gönderilince yöneticinin zilinde', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const tag = tagOf();
  await loginOwner(page);
  const withApp = await mk(page, '/api/v1/customers', { name: `E2E Uygulamalı ${tag}` });
  const noApp = await mk(page, '/api/v1/customers', { name: `E2E Uygulamasız ${tag}` });
  for (const c of [withApp, noApp]) await mk(page, '/api/v1/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '500', description: 'Bakım', reason: 'E2E' });
  const manager = await portalUser(page, 'CUSTOMER', withApp.id, 'building_manager', 'Yönetici', `Y${tag}`);
  await installApp(page, manager.phone);

  await page.goto('/account?filter=all');
  await page.getByLabel('Cari adı veya kodu ara').fill(tag);
  await page.getByRole('checkbox', { name: `E2E Uygulamasız ${tag} seç` }).check();
  await page.getByRole('button', { name: 'Ödeme hatırlatması gönder' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByTestId('reminder-app-status')).toContainText('uygulamasına giriş yapmamış');
  await expect(dlg.getByRole('checkbox').nth(2)).toBeDisabled();
  await dlg.getByRole('button', { name: 'Vazgeç' }).click();

  await page.getByRole('checkbox', { name: `E2E Uygulamasız ${tag} seç` }).uncheck();
  await page.getByRole('checkbox', { name: `E2E Uygulamalı ${tag} seç` }).check();
  await page.getByRole('button', { name: 'Ödeme hatırlatması gönder' }).click();
  await expect(dlg.getByTestId('reminder-app-status')).toContainText('1 kişi (1 cari)');
  const app = dlg.getByRole('checkbox').nth(2);
  await expect(app).toBeEnabled();
  await dlg.getByRole('checkbox').nth(0).uncheck();
  await app.check();
  await dlg.getByRole('button', { name: 'Hatırlatmayı gönder' }).click();
  await expect(page.getByRole('dialog')).toContainText('1 cariye hatırlatma gönderildi');

  const m = await portalPage(browser, manager.phone);
  await m.page.goto('/notifications');
  await m.page.getByText('Ödenmemiş bakiyeniz var').first().click();
  await expect(m.page).toHaveURL(/\/portal\/account/);
  await m.ctx.close();
});
