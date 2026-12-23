import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * 23.12.2026 (docs/01 "Arama kutusu adreste"): ekranda kalan listelerde arama adrese (?q=) yazılır; kayda girip
 * geri dönünce arama kutusu dolu ve liste süzülü açılır. Ortak kanca: lib/url-filters.ts `useSearchInUrl`.
 */
const H = { 'x-requested-with': 'artlift' };

async function searchOpenBack(page: Page, opts: { path: string; box: string; text: string; open: RegExp; detail: RegExp; hidden?: string }) {
  await page.goto(opts.path);
  const box = page.getByPlaceholder(opts.box).first();
  await box.fill(opts.text);
  await expect(page).toHaveURL(new RegExp(`[?&]q=${encodeURIComponent(opts.text).replace(/%20/g, '(\\+|%20)')}`));
  if (opts.hidden) await expect(page.getByRole('link', { name: new RegExp(opts.hidden) })).toHaveCount(0);
  await page.getByRole('link', { name: opts.open }).first().click();
  await expect(page).toHaveURL(opts.detail);
  await page.goBack();
  await expect(page.getByPlaceholder(opts.box).first()).toHaveValue(opts.text);
  await expect(page.getByRole('link', { name: opts.open }).first()).toBeVisible();
  if (opts.hidden) await expect(page.getByRole('link', { name: new RegExp(opts.hidden) })).toHaveCount(0);
}

test('arama yaz → kayda gir → geri: arama kutusu dolu, liste süzülü (tedarikçi, kullanıcı, personel)', async ({ page }) => {
  await loginOwner(page);
  const tag = String(Date.now()).slice(-6);
  for (const name of [`Arama Elma ${tag}`, `Arama Armut ${tag}`]) {
    const r = await page.request.post('/api/v1/stock/suppliers', { headers: H, data: { name } });
    expect(r.ok()).toBe(true);
  }
  await searchOpenBack(page, {
    path: '/stock/suppliers',
    box: 'Ad, yetkili veya telefon ara',
    text: `Elma ${tag}`,
    open: new RegExp(`Arama Elma ${tag}`),
    detail: /\/stock\/suppliers\/[0-9a-f-]{36}/,
    hidden: `Arama Armut ${tag}`,
  });

  const me = (await (await page.request.get('/api/v1/me', { headers: H })).json()) as { user: { id: string; firstName: string } };
  await searchOpenBack(page, {
    path: '/users',
    box: 'Ad veya telefon ile ara',
    text: me.user.firstName,
    open: new RegExp(me.user.firstName),
    detail: new RegExp(`/users/${me.user.id}`),
  });

  await searchOpenBack(page, {
    path: '/staff',
    box: 'Ad veya telefon ara',
    text: me.user.firstName,
    open: new RegExp(me.user.firstName),
    detail: new RegExp(`/staff/${me.user.id}`),
  });

  // Arama silinince adresten de kalkar.
  await page.getByPlaceholder('Ad veya telefon ara').first().fill('');
  await expect(page).toHaveURL(/\/staff$/);
});
