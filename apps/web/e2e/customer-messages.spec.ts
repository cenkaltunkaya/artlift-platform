import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';
import { mk, portalPage, portalUser, tagOf } from './portal-kit';

test.use({ actionTimeout: 15_000 });

/**
 * 22.12.2026 (Cenk): müşteri mesajları. Sakin portaldan İdari işlere yazar; ofis gelen kutusunda görür, iç not ve yanıt
 * yazar, çözüldü işaretler; sakin yanıtı görür, iç notu görmez; cari kartında Müşteri mesajları kartı.
 */
test('müşteri mesajı: portaldan yeni mesaj → panelde yanıt + iç not + çözüldü → portalda yanıt görünür, iç not görünmez', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const tag = tagOf();
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Mesaj Cari ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Mesaj Blok ${tag}` });
  const resident = await portalUser(page, 'BUILDING', b.id, 'resident', 'Sakin', `M${tag}`);

  const r = await portalPage(browser, resident.phone);
  await r.page.goto('/portal/messages');
  await r.page.getByTestId('portal-new-message').click();
  await expect(r.page.getByRole('heading', { level: 1, name: 'Yeni mesaj' })).toBeVisible();
  await r.page.getByTestId('message-send').click();
  await expect(r.page.getByText('Kime yazdığınızı seçin.')).toBeVisible();
  await r.page.getByTestId('recipient-OFFICE').click();
  await r.page.getByTestId('message-subject').fill(`Fatura adresi ${tag}`);
  await r.page.getByTestId('message-body').fill('Faturalarımızın yeni adrese gelmesini istiyoruz.');
  await r.page.getByTestId('message-send').click();
  await expect(r.page).toHaveURL(/\/portal\/messages\/[0-9a-f-]{36}$/);
  await expect(r.page.getByTestId('conversation-thread')).toContainText('Faturalarımızın yeni adrese');

  await page.goto('/customer-messages');
  await expect(page.getByRole('heading', { level: 1, name: 'Müşteri mesajları' })).toBeVisible();
  await page.getByPlaceholder('Konu, numara, cari veya bina ara').fill(tag);
  const row = page.getByTestId('conversation-list').getByRole('link', { name: new RegExp(`Fatura adresi ${tag}`) });
  await expect(row).toHaveAttribute('data-unread', 'true');
  await row.click();
  await expect(page.getByText(`Sakin M${tag}`).first()).toBeVisible();
  await page.getByTestId('conversation-internal').check();
  await page.getByTestId('conversation-reply').fill(`İç not ${tag}: muhasebeye ilettim`);
  await page.getByTestId('conversation-send').click();
  await expect(page.locator('[data-internal="true"]')).toContainText(`İç not ${tag}`);
  await page.getByTestId('conversation-reply').fill('Merhaba, adresinizi güncelledik.');
  await page.getByTestId('conversation-send').click();
  await expect(page.getByTestId('conversation-thread')).toContainText('adresinizi güncelledik');
  await page.getByTestId('conversation-resolve').click();
  await expect(page.getByRole('button', { name: 'Yeniden aç' })).toBeVisible();

  await r.page.goto('/portal/messages');
  const conv = r.page.getByTestId('portal-conversations').getByRole('link', { name: new RegExp(`Fatura adresi ${tag}`) });
  await expect(conv).toContainText('Yeni yanıt');
  await expect(conv).toContainText('Çözüldü');
  await conv.click();
  await expect(r.page.getByTestId('conversation-thread')).toContainText('adresinizi güncelledik');
  await expect(r.page.getByTestId('conversation-thread')).not.toContainText(`İç not ${tag}`);
  await r.ctx.close();

  // Cari kartında Müşteri mesajları kartı
  await page.goto(`/customers/${c.id}#conversations`);
  await expect(page.getByTestId('customer-conversations')).toContainText(`Fatura adresi ${tag}`);
});
