import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/** Denetim 24.12.2026, ekran-telefon-03: saha listelerinde seçili sekme adreste tutulur; geri dönünce aynı sekme açılır. */
test.use({ viewport: { width: 390, height: 844 } });

test('Arızalarım: Havuz sekmesinden başka sayfaya gidip geri dönünce yine Havuz seçili', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/field/faults');
  const pool = page.getByRole('tab', { name: /^Havuz/ });
  await pool.click();
  await expect(pool).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\/field\/faults\?tab=pool$/);
  await page.goto('/profile');
  await page.goBack();
  await expect(page).toHaveURL(/\/field\/faults\?tab=pool$/);
  await expect(page.getByRole('tab', { name: /^Havuz/ })).toHaveAttribute('aria-selected', 'true');
  // Varsayılan sekme adrese yazılmaz.
  await page.getByRole('tab', { name: /^Bana atanan/ }).click();
  await expect(page).toHaveURL(/\/field\/faults$/);
});

test('Bakımlarım: Tamamlanan sekmesi adrese yazılır ve geri dönünce korunur', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/field');
  const done = page.getByRole('tab', { name: /^Tamamlanan/ });
  await done.click();
  await expect(page).toHaveURL(/\/field\?tab=done$/);
  await page.goto('/profile');
  await page.goBack();
  await expect(page.getByRole('tab', { name: /^Tamamlanan/ })).toHaveAttribute('aria-selected', 'true');
});

test('ekran-telefon-09: Onaylar satırında uzun cari adı en çok iki satır, durum etiketi adın altında', async ({ page }) => {
  await loginOwner(page);
  const H = { 'x-requested-with': 'artlift' };
  const mk = async (url: string, data: object) => {
    const r = await page.request.post(`/api/v1${url}`, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
    return r.json();
  };
  const tag = Date.now().toString(36).slice(-5);
  const c = await mk('/customers', { name: `Onay ${tag} Osmangazi Plaza İş Merkezi Yönetimi` });
  const b = await mk('/buildings', { customerId: c.id, name: 'Osmangazi Plaza' });
  const q = await mk('/quotes', { type: 'PARTS', customerId: c.id, buildingId: b.id, lines: [{ name: 'Buton', unit: 'PIECE', quantity: '1', unitPrice: '100', vatRate: '20' }] });
  await mk(`/quotes/${q.id}/send`, {});
  await mk(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'PHONE', byName: 'Ali Yönetici', byRole: 'BUILDING_MANAGER' });
  await page.goto('/staff/approvals');
  const row = page.getByRole('link', { name: new RegExp(`Onay ${tag}`) });
  await expect(row).toBeVisible();
  const title = row.getByText(new RegExp(`Onay ${tag} Osmangazi`));
  // En çok iki satır (satır yüksekliği 24 px) ve ad sütunu satırın çoğunu kaplar.
  const tb = (await title.boundingBox())!;
  expect(tb.height).toBeLessThanOrEqual(50);
  expect(tb.width).toBeGreaterThan(220);
  const badge = (await row.getByText('Teknisyen bekliyor').boundingBox())!;
  expect(badge.y).toBeGreaterThan(tb.y + tb.height - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
