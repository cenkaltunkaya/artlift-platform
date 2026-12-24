import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * 34. tur (kullanıcı denemesi): arıza önceliği Normal / Acil / Mahsur. Yeni arızada "Acil" seçilir, listede rozet ve
 * "Acil" süzgeci; ayrıntıda "Normale al" / "Acil yap".
 */
const H = { 'x-requested-with': 'artlift' };

test('acil öncelikli arıza açılır, listede süzülür, ayrıntıda normale alınır', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const post = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
    return r.json();
  };
  const c = await post('/api/v1/customers', { name: `E2E Öncelik Sitesi ${tag}` });
  const b = await post('/api/v1/buildings', { customerId: c.id, name: `E2E Öncelik Blok ${tag}` });
  const e = await post('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });

  await page.goto(`/faults/new?elevator=${e.id}`);
  const group = page.getByRole('group', { name: 'Öncelik' });
  await expect(group.getByRole('radio', { name: /^Normal/ })).toBeChecked();
  await group.locator('label').filter({ hasText: /^Acil/ }).click();
  await expect(group.getByRole('radio', { name: /^Acil/ })).toBeChecked();
  await page.getByLabel('Arıza açıklaması').fill(`E2E acil kapı ${tag}`);
  await page.getByRole('button', { name: 'Arızayı kaydet' }).click();
  await page.waitForURL(/\/faults\/[0-9a-f-]{36}$/);
  const id = page.url().split('/').pop()!;
  await expect(page.locator('#main').getByText('Acil', { exact: true })).toBeVisible();

  // Liste: "Acil olanlar" süzgeci adreste tutulur ve yalnız acilleri gösterir.
  await page.goto('/faults?urgent=true');
  await expect(page.getByRole('checkbox', { name: 'Acil olanlar' })).toBeChecked();
  await expect(page.getByRole('link', { name: new RegExp(`E2E acil kapı ${tag}`) })).toBeVisible();

  // Ayrıntı: normale al → rozet kalkar; yeniden acil yap.
  await page.goto(`/faults/${id}`);
  // 24.12.2026 (ekran-masaustu-saha-16): bilgisayarda bu işlem "Diğer işlemler" menüsünde.
  await page.getByTestId('fault-more').click();
  await page.getByRole('menuitem', { name: 'Normale al' }).click();
  await expect(page.locator('#main').getByText('Acil', { exact: true })).toHaveCount(0);
  await page.getByTestId('fault-more').click();
  await page.getByRole('menuitem', { name: 'Acil yap' }).click();
  await page.getByTestId('fault-more').click();
  await expect(page.getByRole('menuitem', { name: 'Normale al' })).toBeVisible();
});
