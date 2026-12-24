import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/** Denetim 24.12.2026, "görsel" grubu (gorsel-XX): vitrin alanları, boş/hata durumları, simge dili. */

const fail500 = { status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL', messageKey: 'errors.internal' }) };
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const emptyPage = { items: [], nextCursor: null };

/** Panel verisini (oturum ve firma bilgisi hariç) sunucu hatasına çevirir. */
const failData = (page: Page) => page.route(/\/api\/v1\/(?!me\b|auth\/|public\/)/, (route) => route.fulfill(fail500));

test('gorsel-01: sunucu hatasında ana sayfa "dikkat isteyen iş yok" demez; sayı kutuları "yüklenemedi" der', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  await failData(page);
  await page.goto('/');
  const card = page.getByTestId('attention-card');
  await expect(card.getByTestId('load-error-inline')).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText('Şu an dikkat isteyen bir iş yok.')).toHaveCount(0);
  // Sayılar: sonsuz "…" yerine "—" (bilgisayarda karşılama kutusunda, telefonda kutuda "Bilgi yüklenemedi." ile).
  const openFaults = page.getByRole('link', { name: /Açık arıza/ }).first();
  await expect(openFaults).toContainText('—', { timeout: 40_000 });
  await expect(openFaults).not.toContainText('…');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('tile-load-error').first()).toBeVisible();
});

test('gorsel-01: kaynaklardan yalnız biri (etiketler) alınamazsa da "iş yok" yazılmaz', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  await page.route(/\/api\/v1\/faults\?tab=open/, (r) => r.fulfill(json({ ...emptyPage, counts: { OPEN: 0, ASSIGNED: 0, IN_PROGRESS: 0 } })));
  await page.route(/\/api\/v1\/quotes\?view=expiring/, (r) => r.fulfill(json(emptyPage)));
  await page.route(/\/api\/v1\/quotes\/not-started/, (r) => r.fulfill(json({ count: 0, items: [] })));
  await page.route(/\/api\/v1\/contracts\?expiringWithin/, (r) => r.fulfill(json(emptyPage)));
  await page.route(/\/api\/v1\/work-orders\?overdue/, (r) => r.fulfill(json(emptyPage)));
  await page.route(/\/api\/v1\/materials\?/, (r) => r.fulfill(json(emptyPage)));
  await page.route(/\/api\/v1\/inspections\/overview/, (r) => r.fulfill(fail500));
  await page.goto('/');
  const card = page.getByTestId('attention-card');
  await expect(card.getByTestId('load-error-inline')).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText('Şu an dikkat isteyen bir iş yok.')).toHaveCount(0);
});

test('gorsel-05: giriş ekranında tablet ve telefonda koyu marka bandı var; bilgisayarda yan panel kalır', async ({ page }) => {
  for (const [w, h, bandH] of [
    [390, 844, 120],
    [820, 1180, 240],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/login');
    const band = page.getByTestId('auth-band');
    await expect(band).toBeVisible();
    expect(Math.round((await band.boundingBox())!.height)).toBe(bandH);
    await expect(band.getByRole('img')).toBeVisible();
    await expect(band.getByText('Bakım, arıza ve montaj işleriniz tek yerde.')).toBeVisible();
    // Form ilk ekranda kalır, sayfa yana taşmaz.
    await expect(page.getByRole('button', { name: 'Giriş yap' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login');
  await expect(page.getByTestId('auth-band')).toBeHidden();
  await expect(page.getByRole('complementary').getByText('Bakım, arıza ve montaj işleriniz tek yerde.')).toBeVisible();
});

test('gorsel-06: uygulama açılırken logo ve ilerleme çizgisi görünür (boş gri ekran değil)', async ({ page }) => {
  await loginOwner(page);
  // Oturum denetimi geciksin: açılış ekranı görünür kalsın.
  await page.route(/\/api\/v1\/me$/, async (route) => {
    await new Promise((r) => setTimeout(r, 2500));
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  const splash = page.getByTestId('boot-splash');
  await expect(splash).toBeVisible();
  await expect(splash.getByRole('img', { name: 'Artlift' })).toBeVisible();
  await expect(splash.locator('.boot-line')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
  await expect(splash).toHaveCount(0);
});

/** Son bir saatte gelmiş, okunmamış acil parça talebi bildirimi ve fiyat bekleyen tek talep (taklit). */
async function mockUrgentPart(page: Page) {
  const note = {
    id: 'n-gorsel-1',
    type: 'fault.parts_requested',
    title: 'Acil parça talebi: Deneme Apartmanı',
    data: { partRequestId: 'pr-gorsel-1' },
    readAt: null,
    createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  };
  await page.route(/\/api\/v1\/notifications(\?.*)?$/, (r) => (r.request().method() === 'GET' ? r.fulfill(json({ items: [note], unread: 1 })) : r.continue()));
  await page.route(/\/api\/v1\/fault-part-requests\/strip/, (r) =>
    r.fulfill(
      json({
        count: 1,
        items: [{ id: 'pr-gorsel-1', minutesWaiting: 5, building: { name: 'Deneme Apartmanı' }, elevator: { name: 'Ana Asansör' }, requestedBy: { firstName: 'Hakan', lastName: 'Demir' } }],
      }),
    ),
  );
}

test('gorsel-08: ana sayfada acil parça talebi tek kez gösterilir; diğer sayfalarda üst şerit durur', async ({ page }) => {
  await loginOwner(page);
  await mockUrgentPart(page);
  await page.goto('/');
  await expect(page.getByRole('region', { name: /acil parça/i })).toBeVisible();
  await expect(page.getByTestId('part-request-alert')).toHaveCount(0);
  await page.goto('/faults');
  await expect(page.getByTestId('part-request-alert')).toBeVisible();
});

test('gorsel-15: acil parça uyarısı ilgisiz sayfada tek satırlık ince şerit; arıza sayfasında ayrıntılı kalır', async ({ page }) => {
  await loginOwner(page);
  await mockUrgentPart(page);
  await page.goto('/account/cheques');
  const slim = page.getByTestId('part-request-alert');
  await expect(slim).toBeVisible();
  await expect(slim).toHaveAttribute('data-slim', /.*/);
  expect((await slim.boundingBox())!.height).toBeLessThanOrEqual(34);
  await expect(slim.getByRole('button', { name: 'Aç', exact: true })).toBeVisible();
  await expect(slim.getByRole('button', { name: 'Uyarıyı kapat' })).toBeVisible();
  await page.goto('/faults');
  const full = page.getByTestId('part-request-alert');
  await expect(full).toBeVisible();
  await expect(full).not.toHaveAttribute('data-slim', /.*/);
  await expect(full.getByRole('button', { name: /Talebi aç/ })).toBeVisible();
});

test('gorsel-09: bilgisayarda karşılama kutusu alçak ve dört özet sayı içinde; telefonda kutular kalır', async ({ page }) => {
  await loginOwner(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const hero = page.getByTestId('home-hero');
  const stats = hero.getByTestId('hero-stats');
  await expect(stats.getByRole('link')).toHaveCount(4, { timeout: 20_000 });
  await expect(stats.getByRole('link', { name: /\d+\s*Açık arıza$/ })).toHaveAttribute('href', '/faults');
  await expect(stats.getByRole('link', { name: /\d+\/\d+\s*Bu ay yapılan bakım$/ })).toHaveAttribute('href', '/maintenance');
  expect((await hero.boundingBox())!.height).toBeLessThanOrEqual(130);
  await expect(page.getByTestId('home-tiles')).toBeHidden();
  // Tablet: sayılar yine kutunun içinde, sayfa yana taşmaz.
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(stats).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Telefon: karşılama tek satır, sayılar kutu olarak altında.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(stats).toBeHidden();
  await expect(page.getByTestId('home-tiles')).toBeVisible();
});

test('gorsel-10: asansör simgesi kabin kapısıdır ("sırala" oku değil); profil ile Benim işlerim farklı simge', async ({ page }) => {
  await loginOwner(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/elevators');
  const header = page.locator('[data-page-header]');
  await expect(header.locator('svg.lucide-elevator-door')).toBeVisible({ timeout: 20_000 });
  await expect(header.locator('svg.lucide-arrow-up-down')).toHaveCount(0);
  await page.goto('/');
  const shortcut = (href: string) => page.locator(`main a[href="${href}"] svg`).last();
  const cls = async (href: string) => (await shortcut(href).getAttribute('class')) ?? '';
  expect(await cls('/profile')).not.toBe(await cls('/me'));
  // Arıza = uyarı üçgeni, bakım = anahtar (ana sayfa kısayolları).
  expect(await cls('/faults')).toContain('lucide-triangle');
  expect(await cls('/maintenance')).toContain('lucide-wrench');
});

test('gorsel-12: arama sonuç vermeyince "Aramayı ve süzgeçleri temizle" düğmesi çıkar ve listeyi geri getirir', async ({ page }) => {
  test.setTimeout(180_000);
  await loginOwner(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const path of ['/customers', '/elevators', '/quotes', '/contracts', '/work-orders', '/contacts', '/stock/materials']) {
    await page.goto(`${path}?q=zzzqqqx`);
    const clear = page.getByTestId('clear-search');
    await expect(clear, path).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('main').getByText(/^Aramaya uyan .+ bulunamadı$/), path).toBeVisible();
    await clear.click();
    await expect(clear, path).toHaveCount(0, { timeout: 20_000 });
    await expect(page, path).not.toHaveURL(/q=zzzqqqx/);
  }
  // Uygun yerde yanında ilk adım düğmesi.
  await page.goto('/customers?q=zzzqqqx');
  await expect(page.getByTestId('clear-search').locator('..').getByRole('link', { name: 'Yeni cari' })).toBeVisible({ timeout: 30_000 });
});
