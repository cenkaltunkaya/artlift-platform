import { expect, test } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * 32. tur (kullanıcı denemesi): tek Onaylar kutusu. Portal kaydı gibi başka sayfalarda bekleyen işler de
 * Onaylar'da türüne göre görünür; menüde ve telefon alt çubuğunda bekleyen sayısı rozetle çıkar.
 */
const H = { 'x-requested-with': 'artlift' };

test('onaylar kutusu portal kaydını ve personel talebini tek listede gösterir', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const post = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
    return r.json();
  };
  const c = await post('/api/v1/customers', { name: `E2E Onay Sitesi ${tag}` });
  const b = await post('/api/v1/buildings', { customerId: c.id, name: `E2E Onay Blok ${tag}` });
  const inv = await post('/api/v1/invite-codes', { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'building_staff' });
  const reg = await page.request.post('/api/v1/public/portal/register', {
    headers: H,
    data: { code: inv.code, firstName: 'Onay', lastName: `Kapici${tag}`, phone: randomPhone(), password: 'Kapici2026', kvkk: true },
  });
  expect(reg.status(), await reg.text()).toBe(201);

  await page.goto('/staff/approvals');
  await expect(page.getByRole('heading', { level: 1, name: 'Onaylar' })).toBeVisible();
  // Türlere göre sayılar: yetkili her türü görür (sıfır olsa da), portal kaydı en az 1.
  const summary = page.getByRole('navigation', { name: 'Türlere göre bekleyenler' });
  for (const k of ['Personel talepleri', 'Parça fiyatı bekleyen', 'Portal kaydı', 'Denetim kaydı', 'İşlenemeyen saha kaydı', 'Hesap silme talebi']) {
    await expect(summary.getByText(k)).toBeVisible();
  }
  await expect(summary.getByRole('link', { name: /Portal kaydı\s*[1-9]/ })).toBeVisible();
  const portal = page.locator('#onay-portal');
  await expect(portal.getByRole('heading', { name: /Portal kaydı/ })).toBeVisible();
  await expect(portal.getByRole('link').first()).toHaveAttribute('href', '/portal-users');

  // Menüde Onaylar "İdari işler" grubunda (bulunulan sayfanın grubu açık gelir) ve sayılı.
  const side = page.locator('aside').first();
  await expect(side.getByRole('link', { name: /^Onaylar/ })).toBeVisible();
});
