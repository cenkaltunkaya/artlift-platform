import { expect, test, type Page } from '@playwright/test';
import { loginOwner, STRONG } from './helpers';

/** Denetim 24.12.2026 — web kod kalitesi ve hız/erişilebilirlik maddelerinin testleri (madde kimliği test adında). */

const fail500 = { status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL', messageKey: 'errors.internal' }) };

/** Verilen API ucu hata verirken sayfada "kayıt yok/bulunamadı" yerine hata kutusu çıkar; düzelince kaybolur. */
async function expectLoadError(page: Page, url: string, apiRe: RegExp, emptyText: RegExp) {
  let fail = true;
  await page.route(apiRe, (route) => (fail ? route.fulfill(fail500) : route.continue()));
  await page.goto(url);
  const box = page.getByTestId('load-error').first();
  await expect(box).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(emptyText)).toHaveCount(0);
  fail = false;
  await box.getByRole('button', { name: 'Tekrar dene' }).click();
  await expect(page.getByTestId('load-error')).toHaveCount(0, { timeout: 30_000 });
  await page.unroute(apiRe);
}

test('web-kod-04: stok, personel ve cari ekranları sunucu hatasında "kayıt yok" demez', async ({ page }) => {
  test.setTimeout(180_000);
  await loginOwner(page);
  await expectLoadError(page, '/stock/materials', /\/api\/v1\/materials\?/, /malzeme yok|Henüz malzeme/i);
  await expectLoadError(page, '/stock/suppliers', /\/api\/v1\/stock\/suppliers/, /tedarikçi yok|Henüz tedarikçi/i);
  await expectLoadError(page, '/staff', /\/api\/v1\/staff(\?|$)/, /personel yok|kayıt yok/i);
  // Ayrıntı sayfası: sunucu hatası "bulunamadı" sayılmaz.
  await expectLoadError(page, '/account/payments/00000000-0000-4000-8000-000000000000', /\/api\/v1\/payments\/0000/, /bulunamadı/i);
});

test('web-kod-04: gerçekten olmayan kayıt (404) hâlâ "bulunamadı" der', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/account/payments/00000000-0000-4000-8000-000000000000');
  await expect(page.getByText(/bulunamadı/i)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('load-error')).toHaveCount(0);
});

test('web-kod-05: oturum bilgisi eldeyken arka plan tazelemesi başarısız olursa açık form kaybolmaz', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  await page.goto('/customers/new');
  const name = page.locator('main input[type=text], main input:not([type])').first();
  await name.fill('Kaybolmamalı A.Ş.');
  await page.route(/\/api\/v1\/me$/, (route) => route.fulfill(fail500));
  // İnternet gidip geldiğinde React Query oturum bilgisini yeniden ister.
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  await page.waitForResponse((r) => /\/api\/v1\/me$/.test(r.url()) && r.status() === 500, { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  await expect(name).toHaveValue('Kaybolmamalı A.Ş.');
  await expect(page.getByRole('navigation').first()).toBeVisible();
});

test('web-kod-03: teknisyen listeleri yüklenemeyince "iş yok" demez', async ({ page }) => {
  test.setTimeout(180_000);
  await loginOwner(page);
  await expectLoadError(page, '/field', /\/api\/v1\/maintenance\/mine/, /bakım yok/i);
  await expectLoadError(page, '/field/faults', /\/api\/v1\/faults\/mine/, /arıza yok/i);
  await expectLoadError(page, '/field/work-orders', /\/api\/v1\/work-orders\?/, /iş emri yok|iş yok/i);
});

test('web-kod-09: ana sayfa kutusu hata olunca sonsuz gri kutu yerine "Tekrar dene" gösterir', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  let fail = true;
  // Kutular tek istekten gelir (mimari-10): yalnız arıza kutusu alınamamış gibi yanıt verilir, öbür kutular gelir.
  await page.route(/\/api\/v1\/home-summary$/, async (route) => {
    if (!fail) return route.continue();
    const response = await route.fetch();
    return route.fulfill({ response, json: { ...(await response.json()), faults: null, failed: ['faults'] } });
  });
  await page.goto('/');
  const row = page.getByTestId('load-error-inline').first();
  await expect(row).toBeVisible({ timeout: 40_000 });
  fail = false;
  await row.getByRole('button', { name: 'Tekrar dene' }).click();
  await expect(page.getByTestId('load-error-inline')).toHaveCount(0, { timeout: 30_000 });
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('web-kod-08: beklenmedik hatada çevrilmiş hata ekranı ve Tekrar dene çıkar, menü yerinde kalır', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  let broken = true;
  // Sunucu beklenmeyen biçimde yanıt verirse sayfa çizilirken çöker.
  await page.route(/\/api\/v1\/customers\?/, (route) => (broken ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: 5, counts: null }) }) : route.continue()));
  await page.goto('/customers');
  const screen = page.getByTestId('error-screen');
  await expect(screen).toBeVisible({ timeout: 40_000 });
  await expect(screen.getByRole('heading', { name: 'Bir sorun oluştu' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ana sayfaya dön' })).toBeVisible();
  broken = false;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await screen.getByRole('button', { name: 'Tekrar dene' }).click();
  await page.reload();
  await expect(page.getByTestId('error-screen')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('web-kod-07: değişiklik varken başka sayfaya geçişte sorulur; vazgeçince form yerinde kalır', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  await page.goto('/customers/new');
  const name = page.locator('main input[type=text], main input:not([type])').first();
  await name.fill('Yarım Kalan Cari');
  let asked = 0;
  page.once('dialog', (d) => {
    asked++;
    expect(d.message()).toContain('Kaydedilmemiş değişiklikler var');
    void d.dismiss();
  });
  await page.locator('nav a[href^="/"]:visible').first().click();
  await expect.poll(() => asked).toBe(1);
  await expect(page).toHaveURL(/\/customers\/new/);
  await expect(name).toHaveValue('Yarım Kalan Cari');
  // Onaylanınca çıkılır.
  page.once('dialog', (d) => void d.accept());
  await page.locator('nav a[href^="/"]:visible').first().click();
  await expect(page).not.toHaveURL(/\/customers\/new/);
});

test('web-kod-07: değişiklik yokken soru sorulmaz', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/customers/new');
  let asked = 0;
  page.on('dialog', (d) => {
    asked++;
    void d.dismiss();
  });
  await page.locator('nav a[href^="/"]:visible').first().click();
  await expect(page).not.toHaveURL(/\/customers\/new/);
  expect(asked).toBe(0);
});

test('web-kod-07: yarım kalan yeni teklif cihazda saklanır, sayfa yenilenince geri gelir', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  await page.goto('/quotes/new');
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('artlift.quote-draft.')).forEach((k) => localStorage.removeItem(k)));
  await page.reload();
  await page.getByRole('button', { name: 'Serbest kalem' }).click();
  const lineName = page.getByLabel('Kalem 1 adı');
  await lineName.fill('Halat değişimi (taslak testi)');
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('artlift.quote-draft.'))), { timeout: 10_000 }).toBe(true);
  await page.waitForTimeout(1200);
  page.once('dialog', (d) => void d.accept()); // sekme yenileme uyarısı
  await page.reload();
  const banner = page.getByTestId('quote-draft');
  await expect(banner).toBeVisible({ timeout: 30_000 });
  await banner.getByRole('button', { name: 'Kaldığım yerden devam et' }).click();
  await expect(page.getByLabel('Kalem 1 adı')).toHaveValue('Halat değişimi (taslak testi)');
  await expect(page.getByTestId('quote-draft')).toHaveCount(0);
});

test('web-kod-13: ana ekran uygulamasında satır menüsündeki PDF yeni sekme yerine Kapat düğmeli görüntüleyicide açılır', async ({ page, context }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const H = { 'x-requested-with': 'artlift' };
  const mk = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.ok(), `${url} ${await r.text()}`).toBeTruthy();
    return (await r.json()) as { id: string };
  };
  const c = await mk('/api/v1/customers', { name: `E2E PDF Menü ${tag}` });
  await mk('/api/v1/quotes', { type: 'REPAIR', customerId: c.id, title: `E2E pdf ${tag}`, lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '1', unitPrice: '400' }] });
  // Ana ekrana eklenmiş uygulama gibi davran (display-mode: standalone).
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q: string) => (q.includes('display-mode: standalone') ? ({ matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false } as unknown as MediaQueryList) : real(q));
  });
  await page.goto(`/quotes?q=${tag}`);
  const row = page.locator('[data-record-menu]').filter({ visible: true }).filter({ hasText: `E2E PDF Menü ${tag}` });
  await row.first().getByTestId('record-menu-button').click();
  const item = page.getByRole('menu').getByRole('menuitem', { name: 'Görüntüle', exact: true });
  await expect(item).not.toHaveAttribute('target', '_blank');
  const pages = context.pages().length;
  await item.click();
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('dialog').getByRole('button', { name: /Kapat/ }).first()).toBeVisible();
  expect(context.pages().length).toBe(pages);
});

test('web-kod-18/19: bildirim kaydı açılışta sessizce eşitlenir, çıkışta kaldırılır', async ({ page }) => {
  test.setTimeout(90_000);
  // Tarayıcının bildirim altyapısı taklit edilir (başsız tarayıcıda gerçek abonelik açılamaz).
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    Object.defineProperty(window, 'Notification', { configurable: true, value: { permission: 'granted', requestPermission: async () => 'granted' } });
    w.PushManager = function PushManager() {};
    const sub = {
      endpoint: 'https://push.example.test/send/abc',
      toJSON: () => ({ endpoint: 'https://push.example.test/send/abc', keys: { p256dh: 'p'.repeat(40), auth: 'a'.repeat(16) } }),
      unsubscribe: async () => {
        localStorage.setItem('test.unsubscribed', '1');
        return true;
      },
    };
    const sw = navigator.serviceWorker as unknown as Record<string, unknown>;
    const fake = async () => ({ pushManager: { getSubscription: async () => (localStorage.getItem('test.unsubscribed') ? null : sub) } });
    try {
      sw.getRegistration = fake;
    } catch {
      Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: fake, register: fake, ready: fake() } });
    }
  });
  const saved: string[] = [];
  const removed: string[] = [];
  await page.route(/\/api\/v1\/me\/push\/subscriptions$/, async (route) => {
    saved.push((route.request().postDataJSON() as { endpoint: string }).endpoint);
    await route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
  });
  await page.route(/\/api\/v1\/me\/push\/subscriptions\/remove$/, async (route) => {
    removed.push((route.request().postDataJSON() as { endpoint: string }).endpoint);
    await route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
  });
  await loginOwner(page);
  // web-kod-19: Profil > Bildirimler açılmadan, uygulama açılışında kayıt sunucuya yazılır.
  await expect.poll(() => saved.length, { timeout: 20_000 }).toBeGreaterThan(0);
  expect(saved[0]).toBe('https://push.example.test/send/abc');
  // web-kod-18: çıkışta kayıt sunucudan ve cihazdan kaldırılır.
  await page.getByTestId('user-menu').click();
  await page.getByRole('menuitem', { name: 'Çıkış yap' }).click();
  await page.waitForURL(/\/login/);
  // Çıkıştan sonra menü sayaçlarının geciken isteği sayfayı "geri dönüş adresiyle" yeniden yüklemez.
  await page.waitForTimeout(1500);
  expect(new URL(page.url()).search).toBe('');
  expect(removed).toEqual(['https://push.example.test/send/abc']);
  expect(await page.evaluate(() => localStorage.getItem('test.unsubscribed'))).toBe('1');
  expect(await page.evaluate(() => localStorage.getItem('artlift.push.wanted'))).toBeTruthy();
});

test('web-kod-17: bekleyen kayıt varken çıkışta sorulur; başka kişi girince öncekinin kişisel izleri silinir', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  const me = (await (await page.request.get('/api/v1/me', { headers: { 'x-requested-with': 'artlift' } })).json()) as { user: { id: string } };
  await page.evaluate((userId) => {
    // Önceki kullanıcıdan kalan izler + bu kişinin sunucunun kabul etmeyeceği bekleyen tahsilatı.
    localStorage.setItem('artlift.device-user', 'onceki-kisi');
    localStorage.setItem('artlift.search.recent.onceki-kisi', JSON.stringify(['gizli arama']));
    localStorage.setItem('artlift.exp-draft', JSON.stringify({ amount: '120' }));
    localStorage.setItem('artlift.mdraft.00000000-0000-4000-8000-000000000000', JSON.stringify({ note: 'işe bağlı taslak' }));
    localStorage.setItem(
      'artlift.payment-queue',
      JSON.stringify([{ clientId: '00000000-0000-4000-8000-0000000000aa', ownerId: userId, customerName: 'Deneme Cari', createdAt: new Date().toISOString(), body: { customerId: '00000000-0000-4000-8000-0000000000bb', amount: '100', method: 'CASH', clientId: '00000000-0000-4000-8000-0000000000aa' } }]),
    );
  }, me.user.id);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('artlift.device-user'))).toBe(me.user.id);
  const left = await page.evaluate(() => ({ search: localStorage.getItem('artlift.search.recent.onceki-kisi'), exp: localStorage.getItem('artlift.exp-draft'), job: localStorage.getItem('artlift.mdraft.00000000-0000-4000-8000-000000000000') }));
  expect(left.search).toBeNull();
  expect(left.exp).toBeNull();
  expect(left.job).not.toBeNull(); // işe bağlı taslak silinmez

  let message = '';
  page.once('dialog', (d) => {
    message = d.message();
    void d.dismiss();
  });
  await page.getByTestId('user-menu').click();
  await page.getByRole('menuitem', { name: 'Çıkış yap' }).click();
  await expect.poll(() => message, { timeout: 20_000 }).toContain('Gönderilmeyi bekleyen 1 kayıt var');
  await page.waitForTimeout(500);
  expect(page.url()).not.toContain('/login');
  await page.evaluate(() => localStorage.removeItem('artlift.payment-queue'));
});

test('web-kod-15: aylık özet raporunda bina yazarak aranır, klavyeyle seçilir', async ({ page }) => {
  test.setTimeout(90_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const H = { 'x-requested-with': 'artlift' };
  const c = (await (await page.request.post('/api/v1/customers', { headers: H, data: { name: `E2E Özet Cari ${tag}` } })).json()) as { id: string };
  const b = (await (await page.request.post('/api/v1/buildings', { headers: H, data: { customerId: c.id, name: `E2E Özet Blok ${tag}` } })).json()) as { id: string };
  await page.goto('/reports/monthly-summary');
  const search = page.getByTestId('building-search');
  await search.fill(tag);
  await expect(page.getByRole('option', { name: new RegExp(`E2E Özet Blok ${tag}`) })).toBeVisible({ timeout: 20_000 });
  await search.press('ArrowDown');
  await search.press('ArrowUp');
  await search.press('Enter');
  await expect(page).toHaveURL(new RegExp(`buildingId=${b.id}`));
  await expect(page.getByTestId('building-picked')).toContainText(`E2E Özet Blok ${tag}`);
});

test('web-kod-16: portal kaydı onaylanınca menüdeki Onaylar sayısı hemen tazelenir', async ({ page }) => {
  test.setTimeout(90_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const H = { 'x-requested-with': 'artlift' };
  const post = async (url: string, data: object) => (await page.request.post(url, { headers: H, data })).json();
  const c = await post('/api/v1/customers', { name: `E2E Rozet Sitesi ${tag}` });
  const b = await post('/api/v1/buildings', { customerId: c.id, name: `E2E Rozet Blok ${tag}` });
  const inv = await post('/api/v1/invite-codes', { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'building_staff' });
  const phone = `0539${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
  const reg = await page.request.post('/api/v1/public/portal/register', { headers: H, data: { code: inv.code, firstName: 'Rozet', lastName: `Kapici${tag}`, phone, password: 'Kapici2026', kvkk: true } });
  expect(reg.status(), await reg.text()).toBe(201);
  await page.goto('/portal-users');
  const row = page.locator('li, tr').filter({ hasText: `Kapici${tag}` }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1500); // açılış sorguları bitsin
  // Onaydan sonra menü rozetinin sayı isteği (mimari-10) 60 sn'lik tazelemeyi beklemeden yenilenir.
  let hits = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/me/approval-counts')) hits++;
  });
  await row.getByRole('button', { name: 'Onayla' }).click();
  await expect.poll(() => hits, { timeout: 8000 }).toBeGreaterThanOrEqual(1);
});

test('hiz-erisilebilirlik-04: sayfa HTML\'i çeviri verisini taşımaz, metinler yine doğru dilde gelir', async ({ page, request }) => {
  const html = await (await request.get('/login', { headers: { 'accept-language': 'tr' } })).text();
  // Eskiden ~509 KB idi (bütün metinler her sayfaya gömülüydü). Geliştirme kipinde HTML biraz daha büyüktür.
  expect(html.length).toBeLessThan(120_000);
  expect(html).toContain('Giriş yap'); // sunucuda çizilen sayfa çevrilmiş gelir
  expect(html).not.toContain('Kaldığım yerden devam et'); // başka ekranın metni HTML'de yok
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Giriş yap' })).toBeVisible();
  // Dil değişince öbür dilin metinleri yüklenir.
  await page.getByRole('button', { name: 'English' }).or(page.getByRole('link', { name: 'English' })).first().click();
  await expect(page.getByRole('button', { name: /Sign in|Log in/ })).toBeVisible({ timeout: 20_000 });
});

test('hiz-erisilebilirlik-05: menü rozet sorguları sayfanın kendi sorgusundan sonra başlar; aynı sorgu iki kez gitmez', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  const seen: { url: string; at: number }[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/')) seen.push({ url: r.url(), at: Date.now() });
  });
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const at = (part: string) => seen.find((s) => s.url.includes(part))?.at;
  await expect.poll(() => at('/me/approval-counts'), { timeout: 15_000 }).toBeTruthy();
  // Rozet sorgusu, oturum sorgusundan en az 2 sn sonra gider (eskiden aynı anda).
  expect(at('/me/approval-counts')! - at('/api/v1/me')!).toBeGreaterThan(2000);
  // Ana sayfa: üst şerit ve sayfadaki kutu aynı sorguyu paylaşır.
  seen.length = 0;
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForTimeout(5000);
  expect(seen.filter((s) => s.url.endsWith('/fault-part-requests/strip')).length).toBe(1);
});

test('hiz-erisilebilirlik-11: tarayıcı sekmesinin adı sayfaya göre değişir', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/login');
  await expect(page).toHaveTitle(/.+ · Artlift$/, { timeout: 30_000 });
  await loginOwner(page);
  await page.goto('/faults');
  await expect(page).toHaveTitle('Arıza listesi · Artlift', { timeout: 30_000 });
  // Sayfa içi geçişte (tam yükleme olmadan) de değişir.
  await page.getByRole('link', { name: 'Takvim', exact: true }).first().click();
  await expect(page).toHaveTitle(/^Takvim.* · Artlift$/, { timeout: 30_000 });
});

test('hiz-erisilebilirlik-12: form yazılırken oturum düşerse giriş sayfasına atılmaz; pencereden girince yazılanlar yerinde kalır', async ({ page, context }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  await page.goto('/customers/new');
  const name = page.locator('main input[type=text], main input:not([type])').first();
  await name.fill('Oturum Düşen Cari');
  // Yoldaki istekler bitsin: sonradan gelen bir yanıt silinen çerezi geri yazmasın.
  await page.waitForLoadState('networkidle');
  // Oturum başka yerden kapatılmış gibi: çerezler silinir; yazmaya devam edince mükerrer sorgusu 401 alır.
  await context.clearCookies();
  await name.pressSequentially(' 2');
  const dialog = page.getByRole('dialog', { name: 'Oturumunuz kapandı' });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/customers\/new/);
  await dialog.getByLabel('Şifre', { exact: true }).fill(STRONG);
  await dialog.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await expect(page).toHaveURL(/\/customers\/new/);
  await expect(name).toHaveValue('Oturum Düşen Cari 2');
  // Oturum gerçekten açıldı.
  expect(await page.evaluate(() => fetch('/api/v1/me', { headers: { 'x-requested-with': 'artlift' } }).then((r) => r.status))).toBe(200);
});

test('hiz-erisilebilirlik-07: Dağıtım panosu ve Yeni arıza açılırken içerik zıplamaz (kayma 0,10 altında)', async ({ page }) => {
  test.setTimeout(180_000);
  await loginOwner(page);
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) w.__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  for (const url of ['/dispatch', '/faults/new', '/reports']) {
    // Sunucu yanıtı geciktirilir: yükleme iskeleti gerçekten görünür, sonra veri gelir.
    await page.route(/\/api\/v1\/(dispatch|elevators|reports\/catalog)/, async (route) => {
      await new Promise((r) => setTimeout(r, 600));
      await route.continue();
    });
    await page.goto(url);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(500);
    if (url === '/dispatch') await expect(page.getByTestId('page-header-stats')).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls), url).toBeLessThan(0.1);
    await page.unroute(/\/api\/v1\/(dispatch|elevators|reports\/catalog)/);
  }
});

test('hiz-erisilebilirlik-13: yavaş çekimde "Gördüm"e iki kez basılınca sunucuya tek kayıt gider', async ({ page }) => {
  test.setTimeout(120_000);
  const H = { 'x-requested-with': 'artlift' };
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const mk = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), await r.text()).toBe(201);
    return r.json();
  };
  const c = await mk('/api/v1/customers', { name: `E2E Gördüm Sitesi ${tag}` });
  const b = await mk('/api/v1/buildings', { customerId: c.id, name: `E2E Gördüm Blok ${tag}` });
  const e = await mk('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const me = await (await page.request.get('/api/v1/me', { headers: H })).json();
  const f = await mk('/api/v1/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor', reporterName: 'Kapıcı', assigneeId: me.user.id });
  let calls = 0;
  await page.route(/\/api\/v1\/faults\/[^/]+\/seen$/, async (route) => {
    calls++;
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await page.goto(`/field/faults/${f.id}`);
  const seen = page.getByRole('button', { name: 'Gördüm' });
  await expect(seen).toBeVisible({ timeout: 30_000 });
  await seen.click();
  // Yanıt beklenirken düğme kilitli; ikinci basış işlenmez.
  await expect(seen).toBeDisabled();
  await seen.click({ force: true }).catch(() => undefined);
  await expect(page.getByText(/Görüldü|gördünüz/i).first()).toBeVisible({ timeout: 30_000 });
  expect(calls).toBe(1);
});

/** Öğenin yazı rengi ile (verilen zemin üstüne bindirilmiş) kendi zemin rengi arasındaki karşıtlık oranı. */
async function contrastOf(el: import('@playwright/test').Locator, base: string): Promise<number> {
  return el.evaluate((node, baseColor) => {
    const cs = getComputedStyle(node);
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const px = (...layers: string[]) => {
      ctx.clearRect(0, 0, 1, 1);
      for (const c of layers) {
        ctx.fillStyle = c;
        ctx.fillRect(0, 0, 1, 1);
      }
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      const lin = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
      return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
    };
    const bg = px(baseColor, cs.backgroundColor);
    const fg = px(baseColor, cs.backgroundColor, cs.color);
    return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
  }, base);
}

test('hiz-erisilebilirlik-10: yan menü başlıkları, soluk yazı ve takvim etiketleri okunabilirlik sınırının (4,5) üstünde', async ({ page }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
  // Yan menü bölüm başlığı (koyu zemin).
  const group = page.locator('aside p.uppercase, nav p.uppercase').first();
  await expect(group).toBeVisible();
  expect(await contrastOf(group, '#231f20')).toBeGreaterThanOrEqual(4.5);
  // Soluk yazı rengi, pembe (acil) ve açık mavi zeminde.
  const muted = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-muted').trim());
  const ratio = (fg: string, bg: string) =>
    page.evaluate(
      ([f, b]) => {
        const lum = (hex: string) => {
          const n = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
          return 0.2126 * n[0]! + 0.7152 * n[1]! + 0.0722 * n[2]!;
        };
        const [a, c] = [lum(f!), lum(b!)];
        return (Math.max(a, c) + 0.05) / (Math.min(a, c) + 0.05);
      },
      [fg, bg],
    );
  expect(await ratio(muted, '#fef0eb')).toBeGreaterThanOrEqual(4.5);
  expect(await ratio(muted, '#ebf0f9')).toBeGreaterThanOrEqual(4.5);
  // Takvimdeki renkli etiket (varsa): en az 12 piksel ve yeterli karşıtlık.
  const chip = page.locator('span.truncate.rounded.font-medium[style*="background-color"]').first();
  if (await chip.count()) {
    expect(parseFloat(await chip.evaluate((n) => getComputedStyle(n).fontSize))).toBeGreaterThanOrEqual(12);
    expect(await contrastOf(chip, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  }
});

test('hiz-erisilebilirlik-14: boş tablo başlığı kalmaz; arama düğmesi ve takvim gününün okunan adı görünen yazıyı içerir', async ({ page }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  for (const url of ['/customers', '/elevators']) {
    await page.goto(url);
    await expect(page.locator('main table thead').first()).toBeVisible({ timeout: 30_000 });
    const empty = await page.locator('main table thead th').evaluateAll((ths) => ths.filter((th) => !th.textContent?.trim() && !th.getAttribute('aria-label')).length);
    expect(empty, url).toBe(0);
  }
  await expect(page.getByRole('button', { name: /Cari, asansör, iş emri ara/ })).toBeVisible();
  await page.goto('/calendar');
  const today = page.locator('[role=gridcell][aria-selected]').filter({ has: page.locator('.bg-brand') }).first();
  await expect(today).toBeVisible({ timeout: 30_000 });
  await expect(today).not.toHaveAttribute('aria-label', /.*/);
  // Tam tarih (gün adıyla) ekran okuyucuya okunur.
  await expect(today).toContainText(/Aralık|Ocak|Şubat|Mart|Nisan|Mayıs|Haziran|Temmuz|Ağustos|Eylül|Ekim|Kasım/);
});

test('hiz-erisilebilirlik-16: sayfa değişince odak içeriğin başına gelir; asansör aramasında ok tuşlarıyla sonuçlarda gezilir', async ({ page }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  await page.goto('/faults');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
  const link = page.getByRole('link', { name: 'Takvim', exact: true }).first();
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/calendar/, { timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('main');

  await page.goto('/faults/new');
  const box = page.getByPlaceholder('Asansör, bina, cari veya kod ara');
  await expect(page.locator('main ul button').first()).toBeVisible({ timeout: 30_000 });
  await box.focus();
  await page.keyboard.press('ArrowDown');
  expect(await page.evaluate(() => document.activeElement === document.querySelectorAll('main ul button')[0])).toBe(true);
  await page.keyboard.press('ArrowUp');
  await expect(box).toBeFocused();
});
