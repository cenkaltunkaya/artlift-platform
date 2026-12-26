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

test('gorsel-01: kaynaklardan yalnız biri (sözleşmeler) alınamazsa da "iş yok" yazılmaz', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  const none = { count: 0, more: false };
  await page.route(/\/api\/v1\/home-summary$/, (r) =>
    r.fulfill(
      json({
        faults: { counts: { OPEN: 0, ASSIGNED: 0, IN_PROGRESS: 0, TRAPPED: 0 }, items: [] },
        maintenance: { counts: { PLANNED: 0, IN_PROGRESS: 0, COMPLETED: 0 }, overdue: 0 },
        quoteStats: { awaiting: 0 },
        quotesNotStarted: { count: 0 },
        quotesExpiring: { ...none, items: [] },
        contracts: null,
        labels: { counts: { VALID: 0, DUE_SOON: 0, EXPIRED: 0, NO_DATE: 0, NONE: 0 } },
        stockCritical: none,
        workOrdersOverdue: none,
        failed: ['contracts'],
      }),
    ),
  );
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

test('gorsel-06: uygulama açılırken bütün logo durur, kutusu dolar (boş gri ekran değil)', async ({ page }) => {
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
  await expect(splash.locator('.boot-water')).toHaveCSS('animation-name', 'boot-fill, boot-breathe');
  // Akıcılık: yalnız transform oynar (Cenk 26.12.2026: önceki animasyon telefonda takılıyordu).
  const props = await splash.evaluate((el) => el.getAnimations({ subtree: true }).flatMap((a) => (a.effect as KeyframeEffect).getKeyframes().flatMap((k) => Object.keys(k).filter((x) => !['offset', 'computedOffset', 'easing', 'composite'].includes(x)))));
  expect(new Set(props)).toEqual(new Set(['transform']));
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

test('gorsel-15: acil parça uyarısı ilgisiz sayfada da büyük hâliyle durur (küçültme kararı proje sahibinde)', async ({ page }) => {
  await loginOwner(page);
  await mockUrgentPart(page);
  for (const path of ['/account/cheques', '/faults']) {
    await page.goto(path);
    const alert = page.getByTestId('part-request-alert');
    await expect(alert, path).toBeVisible();
    expect((await alert.boundingBox())!.height, path).toBeGreaterThanOrEqual(48);
    await expect(alert.getByRole('button', { name: /Talebi aç/ })).toBeVisible();
  }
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
  // Arıza = uyarı üçgeni, bakım = anahtar (menü; ana sayfadaki kısayol kutusu kalktı, urun-28).
  await page.goto('/faults');
  await expect(page.locator('nav a[href="/faults"] svg').first()).toHaveClass(/lucide-triangle/);
  await expect(page.locator('nav a[href="/maintenance"] svg').first()).toHaveClass(/lucide-wrench/);
  // Profil ile Benim işlerim ayrı simge.
  await expect(page.locator('nav a[href="/me"] svg').first()).toBeVisible();
  const mine = await page.locator('nav a[href="/me"] svg').first().getAttribute('class');
  await page.goto('/profile');
  const profile = page.locator('[data-page-header] svg').first();
  await expect(profile).toBeVisible();
  const nameOf = (c: string | null) => /lucide-[a-z0-9-]+/.exec(c ?? '')?.[0];
  expect(nameOf(await profile.getAttribute('class'))).not.toBe(nameOf(mine));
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

test('gorsel-13: tahsilat listesinin başlığında dört özet sayı var; tarih kutularının başlığı görünür', async ({ page }) => {
  await loginOwner(page);
  await page.route(/\/api\/v1\/payments\/summary/, (r) => r.fulfill(json({ count: 3, total: '5000.00', cash: '2000.00', transferCard: '3000.00', cheque: '0.00', staffHeld: '750.00', staffHeldCount: 1 })));
  await page.goto('/account/payments');
  await expect(page.getByRole('heading', { level: 1, name: 'Tahsilatlar' })).toBeVisible();
  const header = page.getByRole('main');
  for (const label of ['toplam tahsilat', 'nakit', 'havale / kart', 'personelde bekleyen']) await expect(header.getByText(label, { exact: true })).toBeVisible();
  await expect(header.getByText('₺750,00')).toBeVisible();
  await expect(page.getByText('Başlangıç tarihi', { exact: true })).toBeVisible();
  await expect(page.getByText('Bitiş tarihi', { exact: true })).toBeVisible();
  // "Personelde bekleyen"e dokununca liste o süzgeçle açılır.
  const req = page.waitForRequest((r) => /\/api\/v1\/payments\?.*undelivered=true/.test(r.url()));
  await header.getByText('personelde bekleyen', { exact: true }).click();
  await req;
});

test('gorsel-14: performans tablosunun üstünde kişi kartları; sıfır süre "—", bir saatin altı yalnız dakika', async ({ page }) => {
  await loginOwner(page);
  const user = (id: string, firstName: string) => ({ id, firstName, lastName: 'Deneme' });
  const m = (o: Record<string, number | null>) => ({ maintCompleted: 0, maintAssignedRate: null, maintAvgMinutes: null, maintShort: 0, maintUnsignedRate: null, ...o });
  await page.route(/\/api\/v1\/performance\?/, (r) =>
    r.fulfill(
      json({
        period: 'MONTH',
        month: '2026-12',
        range: { from: '2026-12-01', to: '2026-12-31' },
        items: [
          { user: user('u1', 'Saha'), metrics: m({ maintCompleted: 4, maintAvgMinutes: 6, maintUnsignedRate: 0.25 }), context: { assignedElevators: 5, leaveDays: 0, onCallWeeks: 1 } },
          { user: user('u2', 'Sifir'), metrics: m({ maintCompleted: 2, maintAvgMinutes: 0, maintUnsignedRate: 0 }), context: { assignedElevators: 2, leaveDays: 0, onCallWeeks: 0 } },
          { user: user('u3', 'Ofis'), metrics: m({}), context: { assignedElevators: 0, leaveDays: 0, onCallWeeks: 0 } },
        ],
      }),
    ),
  );
  await page.goto('/staff/performance');
  const cards = page.getByTestId('performance-cards').getByRole('listitem');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText('Saha Deneme');
  await expect(cards.nth(0)).toContainText('6 dk');
  await expect(cards.nth(0)).toContainText('%25');
  await expect(cards.nth(1)).toContainText('—');
  await expect(page.getByTestId('performance-table')).not.toContainText('0 sa 0 dk');
  await expect(page.getByTestId('performance-table')).not.toContainText('Ofis Deneme');
});

test('gorsel-11: boş listeler ne yapılacağını söyler (çekler, demirbaş, portal kullanıcıları)', async ({ page }) => {
  await loginOwner(page);
  await page.route(/\/api\/v1\/cheques\?/, (r) => r.fulfill(json(emptyPage)));
  await page.goto('/account/cheques');
  await expect(page.getByText('Tahsilat girerken ödeme türü olarak Çek seçtiğinizde çek burada görünür.')).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'Tahsilat gir' })).toHaveAttribute('href', '/account/payments/new');
  await page.route(/\/api\/v1\/assets(\?|$)/, (r) => r.fulfill(json([])));
  await page.goto('/staff/assets');
  await expect(page.getByText(/firmaya ait eşyaları ekleyin/)).toBeVisible();
  await page.route(/\/api\/v1\/customer-users\?/, (r) => r.fulfill(json([])));
  await page.goto('/portal-users?q=zzzqqq');
  await expect(page.getByText('Aramaya uyan portal kullanıcısı bulunamadı')).toBeVisible();
  await page.getByTestId('clear-search').click();
  await expect(page.getByText('Onay bekleyen kayıt yok')).toBeVisible();
  await expect(page.getByText(/davet koduyla kaydolduğunda burada görünür/)).toBeVisible();
});

test('gorsel-17: bağlantı paylaşılınca önizleme görseli çıkar (oturumsuz erişilir, tam adresle)', async ({ request, baseURL }) => {
  const html = await (await request.get('/login')).text();
  const image = /<meta property="og:image" content="([^"]+)"/.exec(html)?.[1];
  expect(image).toBe(`${baseURL}/logo-paylasim.png`);
  expect(html).toContain('<meta property="og:description" content="Asansör bakım ve arıza takibi"');
  expect(html).toContain('<meta name="twitter:card" content="summary_large_image"');
  // Müşterinin açtığı sayfalarda başlık firma adıyla gelir; belge ya da kişi bilgisi yazılmaz.
  const { name } = (await (await request.get('/api/v1/public/branding')).json()) as { name: string };
  for (const [path, label] of [
    ['/anket/deneme', 'Memnuniyet anketi'],
    ['/belge/deneme', 'Belgeniz'],
    ['/q/AL-00001', 'Asansör bilgisi ve arıza bildirimi'],
  ]) {
    const page = await (await request.get(path!)).text();
    expect(page, path).toContain(`<meta property="og:title" content="${name} · ${label}"`);
    expect(page, path).toContain(`<meta property="og:image" content="${baseURL}/logo-paylasim.png"`);
  }
  const img = await request.get('/logo-paylasim.png', { maxRedirects: 0 });
  expect(img.status()).toBe(200);
  expect(img.headers()['content-type']).toBe('image/png');
});

test('gorsel-18: "hareketi azalt" açıkken yanıp sönme ve geçişler durur', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/login');
  const submit = page.getByRole('button', { name: 'Giriş yap' });
  await expect(submit).toBeVisible();
  expect(await submit.evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration))).toBeLessThan(0.001);
  const pulse = await page.evaluate(() => {
    const el = document.createElement('div');
    el.className = 'animate-pulse';
    document.body.append(el);
    const name = getComputedStyle(el).animationName;
    el.remove();
    return name;
  });
  expect(pulse).toBe('none');
});
