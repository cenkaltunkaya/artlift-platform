import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/** Cenk 26.12.2026: telefon menüsünde "Sık kullandıklarım"ı kişi kendi belirler (basılı tut, eksi, artı, sürükle). */
const H = { 'x-requested-with': 'artlift' };
const menu = (page: Page) => page.getByTestId('phone-menu');
const favs = (page: Page) => menu(page).getByTestId('menu-favorites');
const openMenu = async (page: Page) => {
  await page.locator('[data-tabbar] button', { hasText: 'Menü' }).tap();
  await expect(menu(page)).toBeVisible();
  // Alttan kayma bitsin; ölçülen yerler kaymasın.
  await page.waitForTimeout(400);
};
const reset = (page: Page, favorites: string[] | null) => page.request.put('/api/v1/me/menu-favorites', { headers: H, data: { favorites } });
const saved = async (page: Page) => (await (await page.request.get('/api/v1/me', { headers: H })).json()).user.menuFavorites as string[] | null;
const center = async (page: Page, key: string) => {
  const b = (await favs(page).locator(`[data-fav="${key}"] .fav-wiggle`).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + 26 };
};

test('basılı tutunca düzenleme açılır; eksi siler, artı ekler, sürükleyince sıra değişir ve hesaba kaydedilir', async ({ page }) => {
  await loginOwner(page);
  expect((await reset(page, ['faults', 'quotes', 'customers'])).status()).toBe(200);
  try {
    await page.goto('/');
    await openMenu(page);
    await expect(favs(page).getByRole('link')).toHaveText(['Arızalar', 'Teklif takip', 'Cariler']);

    // Basılı tut: sayfa açılmaz, düzenleme açılır.
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: { x: number; y: number }) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
    const first = (await favs(page).getByRole('link', { name: 'Arızalar' }).boundingBox())!;
    await touch('touchStart', { x: first.x + first.width / 2, y: first.y + 26 });
    await expect(favs(page)).toHaveAttribute('data-editing', 'true');
    await touch('touchEnd');
    await expect(page).toHaveURL(/\/$/);
    await page.waitForTimeout(1000);

    // Eksi: siler.
    await favs(page).getByRole('button', { name: 'Sil: Teklif takip' }).tap();
    await expect(favs(page).locator('[data-fav]')).toHaveCount(2);
    await expect.poll(() => saved(page)).toEqual(['faults', 'customers']);

    // Artı: menüdeki bölümlerle sayfa seçilir; listede olan yeniden önerilmez.
    await favs(page).getByRole('button', { name: 'Ekle', exact: true }).tap();
    const picker = menu(page).getByTestId('favorite-picker');
    await expect(picker.getByRole('button', { name: 'Ekle: Arızalar', exact: true })).toHaveCount(0);
    await picker.getByRole('button', { name: 'Ekle: Çekler' }).tap();
    await expect.poll(() => saved(page)).toEqual(['faults', 'customers', 'cheques']);

    // Sürükle: ilk simge sona gider.
    const from = await center(page, 'faults');
    const to = await center(page, 'cheques');
    await touch('touchStart', from);
    for (let i = 1; i <= 8; i++) await touch('touchMove', { x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 });
    await touch('touchEnd');
    await expect.poll(() => saved(page)).toEqual(['customers', 'cheques', 'faults']);

    // Bitti: simgeler yeniden sayfa açar; sayfa yenilenince seçim durur.
    await favs(page).getByRole('button', { name: 'Bitti' }).tap();
    await page.reload();
    await openMenu(page);
    await expect(favs(page).getByRole('link')).toHaveText(['Cariler', 'Çekler', 'Arızalar']);
    await favs(page).getByRole('link', { name: 'Çekler' }).tap();
    await expect(page).toHaveURL(/\/account\/cheques/, { timeout: 30_000 });
    await expect(menu(page)).toHaveCount(0);
  } finally {
    await reset(page, null);
  }
});

test('hepsi silinince artı kalır; bölüm satırında yalnız adı yazar, dokununca sayfaları açılır', async ({ page }) => {
  await loginOwner(page);
  await reset(page, []);
  try {
    await page.goto('/');
    await openMenu(page);
    await expect(favs(page).getByRole('link')).toHaveCount(0);
    await expect(favs(page).getByRole('button', { name: 'Ekle', exact: true })).toBeVisible();
    const row = menu(page).getByRole('button', { name: 'Müşteriler' });
    await expect(row).toHaveText(/^Müşteriler\d*/);
    await row.tap();
    await expect(menu(page).getByRole('link', { name: 'Cariler' })).toBeVisible();
  } finally {
    await reset(page, null);
  }
});

test('alt çubuk ve menü açık temada açık renktir; iPhone alt çizgi üstünde durur, seçili sekme bütün olarak renklenir', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top: 0, bottom: 34, left: 0, right: 0 } } as never);
  await loginOwner(page);
  await page.goto('/');
  await expect(page.locator('meta[name=viewport]')).toHaveAttribute('content', /viewport-fit=cover/);
  const bar = page.locator('[data-tabbar]');
  const white = 'rgb(255, 255, 255)';
  await expect(bar).toHaveCSS('background-color', white);
  await expect(bar).toHaveCSS('padding-bottom', '16px');
  const label = (await bar.getByText('Ana sayfa').boundingBox())!;
  expect(page.viewportSize()!.height - (label.y + label.height)).toBeGreaterThanOrEqual(20);
  // Seçili sekmede simge ve yazı aynı renktedir (yalnız simgenin arkası boyanmaz).
  const home = bar.getByRole('link', { name: 'Ana sayfa' });
  const color = await home.evaluate((e) => getComputedStyle(e).color);
  await expect(home.locator('svg')).toHaveCSS('stroke', color);
  expect(color).not.toBe(await bar.getByRole('link', { name: 'Teklif takip' }).evaluate((e) => getComputedStyle(e).color));
  await openMenu(page);
  await expect(menu(page)).toHaveCSS('background-color', white);
  const m = (await menu(page).boundingBox())!;
  expect(Math.abs(m.y + m.height - (await bar.boundingBox())!.y)).toBeLessThanOrEqual(1);
});

test('bölümler kapalıyken menü kaydırmadan sığar: Ayarlar tam görünür (8 ve 12 simge)', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top: 62, bottom: 34, left: 0, right: 0 } } as never);
  await loginOwner(page);
  const twelve = ['dashboard', 'me', 'tasks', 'partners', 'notifications', 'profile', 'quotes', 'contracts', 'reports', 'field', 'faults', 'dispatch'];
  try {
    for (const list of [null, twelve]) {
      await reset(page, list);
      await page.goto('/');
      await openMenu(page);
      await expect(menu(page).locator('[data-fav], [data-record-menu] li')).toHaveCount(list ? 12 : 8);
      const nav = menu(page).getByRole('navigation');
      await expect.poll(() => nav.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(0);
      await expect(menu(page).getByRole('button', { name: 'Ayarlar', exact: true })).toBeInViewport({ ratio: 1 });
    }
  } finally {
    await reset(page, null);
  }
});
