import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';
import { mk, portalPage, portalUser, tagOf } from './portal-kit';

test.use({ actionTimeout: 15_000 });

/** 22.12.2026 (Cenk): panelden ilçeye kritik duyuru; müşteri portalda renkli kart ve okunmamış rozet görür. */
test('duyuru: ofis ilçeye kritik duyuru gönderir, yönetici portalda kırmızı kart görür, okuyunca sayı düşer', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const tag = tagOf();
  const district = `E2E İlçe ${tag}`;
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Duyuru Cari ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Duyuru Blok ${tag}`, district });
  const other = await mk(page, '/api/v1/customers', { name: `E2E Başka Cari ${tag}` });
  const ob = await mk(page, '/api/v1/buildings', { customerId: other.id, name: `E2E Başka Blok ${tag}`, district: `E2E Uzak ${tag}` });
  const manager = await portalUser(page, 'BUILDING', b.id, 'building_manager', 'Nurten', `Y${tag}`);
  const outsider = await portalUser(page, 'BUILDING', ob.id, 'building_manager', 'Uzak', `Y${tag}`);

  await page.goto('/announcements');
  await expect(page.getByRole('heading', { level: 1, name: 'Duyurular' })).toBeVisible();
  await page.getByRole('link', { name: 'Yeni duyuru' }).first().click();
  await page.getByLabel('Başlık').fill(`Elektrik kesintisi ${tag}`);
  await page.getByLabel('Metin').fill('Yarın 09:00-12:00 arası asansörü kullanmayın.');
  await page.getByRole('radio', { name: /Kritik/ }).check();
  await page.getByRole('radio', { name: 'İlçeye göre' }).click();
  await page.getByRole('checkbox', { name: district }).or(page.locator('label', { hasText: district }).getByRole('checkbox')).first().check();
  const preview = page.getByTestId('announcement-preview');
  await expect(preview).toContainText('1 kişiye gider');
  await expect(preview).not.toContainText('SMS:');
  await page.getByRole('button', { name: 'Gönder', exact: true }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText('1 kişiye gönderilsin mi?');
  await dlg.getByRole('button', { name: 'Şimdi gönder' }).click();
  await expect(page).toHaveURL(/\/announcements\/[0-9a-f-]{36}$/);
  await expect(page.getByText(`Nurten Y${tag}`)).toBeVisible();
  await expect(page.getByText('Okumadı').last()).toBeVisible();

  const m = await portalPage(browser, manager.phone);
  await m.page.goto('/portal/messages');
  const card = m.page.getByTestId('announcement-card').filter({ hasText: `Elektrik kesintisi ${tag}` });
  await expect(card).toHaveAttribute('data-level', 'CRITICAL');
  await expect(card).toContainText('Yeni');
  await card.click();
  await expect(card).not.toContainText('Yeni');
  await m.ctx.close();

  // Başka ilçedeki yönetici görmez.
  const o = await portalPage(browser, outsider.phone);
  await o.page.goto('/portal/messages');
  await expect(o.page.getByText(`Elektrik kesintisi ${tag}`)).toHaveCount(0);
  await o.ctx.close();

  await page.reload();
  await expect(page.getByText(/Okudu ·/)).toBeVisible();
});
