import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { istanbulMonth, loginOwner } from './helpers';
import { PORTAL_PASS, mk, portalUser, tagOf } from './portal-kit';

/**
 * 24.12.2026 denetimi, müşteri portalı maddeleri (ekran-portal-*). Telefon ekranında (mobil proje) çalışır.
 * Tek bir site + bina + asansör kurulur; bina yöneticisi ve görevli (kapıcı) davet koduyla kaydolur.
 */
const tag = tagOf();
const world = { customerId: '', buildingId: '', elevatorId: '', elevatorCode: '', manager: '', caretaker: '', resident: '' };
const states: Record<string, Awaited<ReturnType<BrowserContext['storageState']>>> = {};

test.describe.configure({ mode: 'serial' });

/** Portal kullanıcısı olarak sayfa (oturum bir kez açılır, sonraki testlerde çerezle sürer: giriş sınırı dakikada 10). */
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
async function as(browser: Browser, who: 'manager' | 'caretaker' | 'resident'): Promise<Page> {
  // iPhone kimliği: Android'de PDF yeni sekmede açılır; müşterilerin çoğu gibi sayfa içi önizleme denenir.
  const ctx = await browser.newContext({ userAgent: IPHONE, locale: 'tr-TR', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', ...(states[who] ? { storageState: states[who] } : {}) });
  const p = await ctx.newPage();
  if (!states[who]) {
    await p.goto('/login');
    await p.getByLabel('Telefon numarası').fill(world[who]);
    await p.getByLabel('Şifre', { exact: true }).fill(PORTAL_PASS);
    await p.getByRole('button', { name: 'Giriş yap' }).click();
    await expect(p).toHaveURL(/\/portal$/, { timeout: 20_000 });
    states[who] = await ctx.storageState();
  }
  return p;
}

test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext({ locale: 'tr-TR' });
  const owner = await ctx.newPage();
  await loginOwner(owner);
  const c = await mk(owner, '/api/v1/customers', { name: `Denetim Portal Sitesi ${tag}` });
  const b = await mk(owner, '/api/v1/buildings', { customerId: c.id, name: `Denetim Blok ${tag}` });
  const e = await mk(owner, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  Object.assign(world, { customerId: c.id, buildingId: b.id, elevatorId: e.id, elevatorCode: e.code });
  world.manager = (await portalUser(owner, 'BUILDING', b.id, 'building_manager', 'Nurten', `Yonetici${tag}`)).phone;
  world.caretaker = (await portalUser(owner, 'BUILDING', b.id, 'building_staff', 'Ramazan', `Gorevli${tag}`)).phone;
  world.resident = (await portalUser(owner, 'BUILDING', b.id, 'resident', 'Zeynep', `Sakin${tag}`)).phone;
  // Borç: yöneticinin "Hesabım"ında ödeme yolu kutusu çıksın.
  await mk(owner, '/api/v1/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '900', description: 'Aralık bakımı', reason: 'E2E deneme' });
  await ctx.close();
});

/** /me yanıtındaki firma bilgisini değiştirir (firma telefonu boş / dolu durumlarını denemek için). */
async function withTenant(p: Page, patch: Record<string, unknown>) {
  await p.route('**/api/v1/me', async (route) => {
    const r = await route.fetch();
    const body = await r.json();
    await route.fulfill({ response: r, json: { ...body, tenant: { ...body.tenant, ...patch } } });
  });
}

test('ekran-portal-01: firma telefonu yokken mahsur bildiriminde 112 düğmesi çıkar', async ({ browser }) => {
  const p = await as(browser, 'caretaker');
  await withTenant(p, { phone: null, callPhone: null });
  await p.goto(`/portal/elevators/${world.elevatorId}?report=1`);
  await p.getByRole('switch', { name: /İçeride mahsur kalan var/ }).click();
  const call = p.getByTestId('call-112');
  await expect(call).toBeVisible();
  await expect(call).toHaveAttribute('href', 'tel:112');
  await p.context().close();
});

test('ekran-portal-02: QR sayfasında kayıtsız kişi mahsur için 112 yolunu ve giriş bağlantısını görür', async ({ browser }) => {
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  await p.goto(`/q/${world.elevatorCode}`);
  await expect(p.getByTestId('qr-112')).toHaveAttribute('href', 'tel:112');
  await expect(p.getByRole('link', { name: 'Kayıtlıysanız giriş yapıp arıza bildirin' })).toBeVisible();
  // Bugünkü kural değişmedi: oturumsuz sayfada bina/müşteri adı görünmez.
  await expect(p.getByText(`Denetim Blok ${tag}`)).toHaveCount(0);
  await ctx.close();
});

/** Hesap yanıtında ödeme yollarını değiştirir (online ödeme / banka bilgisi durumlarını denemek için). */
async function withAccount(p: Page, patch: Record<string, unknown>) {
  await p.route('**/api/v1/portal/account', async (route) => {
    const r = await route.fetch();
    const body = await r.json();
    await route.fulfill({ response: r, json: { ...body, ...patch, customers: body.customers.map((c: Record<string, unknown>) => ({ ...c, canPay: false })) } });
  });
}

test('ekran-portal-04: borçlu yönetici her durumda bir ödeme yolu görür (IBAN kopyala ya da firmayı ara)', async ({ browser }) => {
  const p = await as(browser, 'manager');
  await withAccount(p, { onlinePayment: false, bank: { bankName: 'Ziraat Bankası', accountHolder: 'Artlift Asansör Ltd.', iban: 'TR330006100519786457841326' } });
  await p.goto('/portal/account');
  const how = p.getByTestId('how-to-pay');
  await expect(how.getByRole('heading', { name: 'Nasıl öderim?' })).toBeVisible();
  await expect(how.getByText('TR33 0006 1005 1978 6457 8413 26')).toBeVisible();
  await expect(how.getByRole('button', { name: 'IBAN kopyala' })).toBeVisible();
  await expect(how.getByText('Artlift Asansör Ltd.')).toBeVisible();
  // Kutu hareketlerin üstünde: kaydırmadan önce görülür.
  const top = await how.evaluate((el) => el.getBoundingClientRect().top);
  const tabs = await p.getByRole('tablist').evaluate((el) => el.getBoundingClientRect().top);
  expect(top).toBeLessThan(tabs);

  // Banka bilgisi de yoksa: firma telefonu.
  await p.unroute('**/api/v1/portal/account');
  await withAccount(p, { onlinePayment: false, bank: null });
  await withTenant(p, { phone: '0224 555 00 00', callPhone: '0224 555 00 00' });
  await p.reload();
  await expect(p.getByTestId('how-to-pay').getByRole('link', { name: 'Firmayı ara' })).toHaveAttribute('href', 'tel:02245550000');
  await p.context().close();
});

test('ekran-portal-04: sakin ödeme yolu kutusunu görmez (ödeme yöneticinin işi)', async ({ browser }) => {
  const p = await as(browser, 'resident');
  await p.goto('/portal/account');
  await expect(p.getByText('Güncel bakiye')).toBeVisible();
  await expect(p.getByTestId('how-to-pay')).toHaveCount(0);
  await p.context().close();
});

test('ekran-portal-20: hesap hareketlerinde tarih kutuları başlıklı, hazır dönem düğmeleri ve Borç/Ödeme yazısı var', async ({ browser }) => {
  const p = await as(browser, 'manager');
  await p.goto('/portal/account');
  await expect(p.getByLabel('Başlangıç')).toBeVisible();
  await expect(p.getByLabel('Bitiş')).toBeVisible();
  const row = p.getByRole('listitem').filter({ hasText: 'Aralık bakımı' });
  await expect(row.getByText('Borç', { exact: true })).toBeVisible();
  await p.getByRole('button', { name: 'Bu yıl' }).click();
  await expect(p.getByLabel('Başlangıç')).toHaveValue(/^\d{4}-01-01$/);
  await expect(p.getByRole('button', { name: 'Bu yıl' })).toHaveAttribute('aria-pressed', 'true');
  await expect(row).toBeVisible();
  await p.getByRole('button', { name: 'Tümü' }).click();
  await expect(p.getByLabel('Başlangıç')).toHaveValue('');
  expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await p.context().close();
});

/** Belgelerim yanıtına gecikmiş bir bakım planı ve bir bakım formu ekler (gerçek bakım kurmadan ekranı denemek için). */
async function withDocuments(p: Page) {
  await p.route('**/api/v1/portal/documents?*', async (route) => {
    const r = await route.fetch();
    const body = await r.json();
    const el = body.header.elevators[0];
    const ref = { id: el.id, name: el.name, code: el.code, building: el.building };
    await route.fulfill({
      response: r,
      json: {
        ...body,
        header: { elevators: [{ ...el, nextMaintenance: { date: '2026-01-08', period: '2026-01' } }] },
        maintenance: [{ id: '00000000-0000-7000-8000-000000000001', number: 'BK-2026-0001', period: '2026-01', completedAt: '2026-01-05T09:00:00.000Z', elevator: ref }],
      },
    });
  });
  // Tek sayfalık en küçük PDF: önizleme penceresi açık kalsın.
  const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
  await p.route('**/api/v1/portal/maintenance/*/pdf', (route) => route.fulfill({ status: 200, contentType: 'application/pdf', body: pdf }));
}

test('ekran-portal-07: Belgelerim geçmiş tarihi "sonraki bakım" diye göstermez, gecikmeyi söyler', async ({ browser }) => {
  const p = await as(browser, 'manager');
  await withDocuments(p);
  await p.goto('/portal/documents?year=2026');
  await expect(p.getByTestId('maintenance-overdue')).toHaveText(/gecikti, henüz yapılmadı \(planlanan gün: 8 Oca 2026\)/);
  await p.context().close();
});

test('ekran-portal-12: belge satırına dokununca ara menü olmadan belge açılır, başlık düzgün', async ({ browser }) => {
  const p = await as(browser, 'manager');
  await withDocuments(p);
  await p.goto('/portal/documents?year=2026&tab=maintenance');
  // Satırın yazısına (düğmeye değil) dokunulur.
  await p.getByRole('listitem').filter({ hasText: /Ocak 2026 bakım formu/ }).click({ position: { x: 60, y: 24 } });
  const viewer = p.getByTestId('pdf-viewer');
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole('heading', { name: 'BK-2026-0001 bakım formu' })).toBeVisible();
  await expect(p.getByRole('button', { name: 'Görüntüle' })).toHaveCount(0);
  await viewer.getByRole('button', { name: 'Kapat' }).click();
  await expect(viewer).toHaveCount(0);
  await p.context().close();
});

test('ekran-portal-08: aylık özet yeni müşteride içinde bulunulan ayla açılır; boş geçmiş ay "yapılmadı" demez', async ({ browser }) => {
  const p = await as(browser, 'manager');
  await p.goto('/portal/reports/monthly');
  const now = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', month: 'long', year: 'numeric' }).format(new Date());
  // Geçen ayda kayıt yok (bina bugün açıldı): bu ay gösterilir.
  await expect(p.locator('[aria-live=polite]').filter({ hasText: new RegExp(now, 'i') })).toBeVisible();
  await expect(p.getByRole('button', { name: 'Bu ay' })).toHaveCount(0);
  await p.getByRole('button', { name: 'Önceki ay' }).click();
  await expect(p.getByText(/için hizmet kaydı yok/)).toBeVisible();
  await expect(p.getByText('Bakım henüz yapılmadı')).toHaveCount(0);
  await p.getByRole('button', { name: 'Bu ay' }).click();
  await expect(p.getByText(/için hizmet kaydı yok/)).toHaveCount(0);
  await p.context().close();
});

test('ekran-portal-08: görevli aylık özeti göremez', async ({ browser }) => {
  const p = await as(browser, 'caretaker');
  const r = await p.request.get(`/api/v1/portal/reports/monthly?buildingId=${world.buildingId}&month=${istanbulMonth()}`, { headers: { 'x-requested-with': 'artlift' } });
  expect([403, 404]).toContain(r.status());
  await p.context().close();
});

test('ekran-portal-09: müşteri karnesi sade; yeni asansörde "henüz yeterli veri yok", imzalı/fotoğraflı form oranı yok', async ({ browser }) => {
  const p = await as(browser, 'manager');
  await p.goto('/portal/reports/scorecard');
  const card = p.getByTestId('scorecard');
  await expect(card.getByTestId('scorecard-uptime')).toContainText('henüz yeterli veri yok');
  await expect(card.getByTestId('scorecard-uptime')).not.toContainText('%');
  await expect(card.getByTestId('scorecard-elevator')).toHaveCount(1);
  await expect(card.getByText(/İmzalı|Fotoğraflı/)).toHaveCount(0);
  await expect(card.locator('table')).toHaveCount(0);
  // Yaşlı kullanıcı: karnede 14 pikselden küçük yazı yok; yana taşma yok.
  const small = await card.evaluate((root) => [...root.querySelectorAll('*')].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && parseFloat(getComputedStyle(el).fontSize) < 14).length);
  expect(small).toBe(0);
  expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await p.context().close();
});

test('ekran-portal-10: telefonda üst şeritte firma adı/logosu görünür', async ({ browser }) => {
  const p = await as(browser, 'manager');
  await p.goto('/portal');
  const brand = p.getByTestId('portal-brand');
  await expect(brand).toBeVisible();
  await expect(brand).toHaveAttribute('href', '/portal');
  // Logo yüklüyse resim, değilse firma adı yazısı.
  expect((await brand.locator('img').count()) + (await brand.innerText()).trim().length).toBeGreaterThan(0);
  expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await p.context().close();
});

test('ekran-portal-17: görevli Hesabım\'da müşteri diliyle uyarı görür; alt menüde yanlış sekme yanmaz', async ({ browser }) => {
  const p = await as(browser, 'caretaker');
  // Bu rol bunu görmemeli: görevli ekstreyi hiçbir yoldan göremez (sunucu da reddeder).
  const api = await p.request.get(`/api/v1/portal/account/${world.customerId}/statement`, { headers: { 'x-requested-with': 'artlift' } });
  expect([403, 404]).toContain(api.status());
  await p.goto('/portal/account');
  await expect(p.getByText('Bu bölüm bina yöneticisine açıktır.', { exact: false })).toBeVisible();
  await expect(p.getByText(/Rolünüz|yetki isteyin/)).toHaveCount(0);
  await expect(p.getByText('Güncel bakiye')).toHaveCount(0);
  // Alt menüde olmayan sayfada "Ana sayfa" seçili görünmez.
  await p.goto('/portal/documents');
  const nav = p.getByRole('navigation').filter({ has: p.getByRole('link', { name: 'Ana sayfa' }) }).last();
  await expect(nav.getByRole('link', { name: 'Ana sayfa' })).not.toHaveAttribute('aria-current', 'page');
  await p.goto('/portal');
  await expect(nav.getByRole('link', { name: 'Ana sayfa' })).toHaveAttribute('aria-current', 'page');
  await p.goto(`/portal/elevators/${world.elevatorId}`);
  await expect(nav.getByRole('link', { name: 'Ana sayfa' })).toHaveAttribute('aria-current', 'page');
  await p.context().close();
});

test('ekran-portal-11: arıza formunda Gönder hep basılır; eksik soruyu kırmızı uyarıyla gösterir', async ({ browser }) => {
  const p = await as(browser, 'caretaker');
  // Tek asansörlü binada seçme adımı yok: ana sayfadaki düğme doğrudan forma götürür.
  await p.goto('/portal');
  await p.getByRole('link', { name: 'Arıza bildir' }).first().click();
  await expect(p).toHaveURL(new RegExp(`/portal/elevators/${world.elevatorId}\\?report=1`));
  const send = p.getByRole('button', { name: 'Bildirimi gönder' });
  await expect(send).toBeEnabled();
  let posted = 0;
  p.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/portal/faults')) posted++;
  });
  await send.click();
  await expect(p.getByText('Lütfen ne olduğunu yazın', { exact: false })).toBeVisible();
  await p.getByRole('button', { name: 'Kapı kapanmıyor' }).click();
  await expect(p.getByText('Lütfen ne olduğunu yazın', { exact: false })).toHaveCount(0);
  await send.click();
  const warn = p.getByText('Lütfen bu soruyu yanıtlayın', { exact: false });
  await expect(warn).toBeVisible();
  await expect(warn).toBeInViewport();
  expect(posted).toBe(0);
  // "Hiç çalışmıyor" seçilince soru kendiliğinden "Hayır" olur.
  await p.getByRole('button', { name: 'Hiç çalışmıyor' }).click();
  await expect(p.getByRole('radio', { name: 'Hayır, çalışmıyor' })).toHaveAttribute('aria-checked', 'true');
  await expect(warn).toHaveCount(0);
  await send.click();
  await expect(p.getByText(/Bildiriminiz alındı/)).toBeVisible();
  await p.context().close();
});

test('ekran-portal-14: portalda sayfa gövdesinde 14 pikselden küçük yazı yok, gövde yazısı 16 piksel', async ({ browser }) => {
  const p = await as(browser, 'manager');
  for (const path of ['/portal', '/portal/account', `/portal/elevators/${world.elevatorId}`, '/portal/documents']) {
    await p.goto(path);
    await expect(p.locator('main h1').first()).toBeVisible();
    await p.waitForLoadState('networkidle');
    const r = await p.evaluate(() => {
      const main = document.querySelector('main')!;
      const texts = [...main.querySelectorAll('*')].filter((el) => !el.closest('[data-page-header]') && el.getClientRects().length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()));
      return { small: texts.filter((el) => parseFloat(getComputedStyle(el).fontSize) < 14).map((el) => el.textContent!.trim().slice(0, 30)), overflow: document.documentElement.scrollWidth - window.innerWidth };
    });
    expect(r.small, path).toEqual([]);
    expect(r.overflow, path).toBeLessThanOrEqual(0);
  }
  // Asansör kodu (ikinci plan) da okunur boyutta.
  await p.goto('/portal');
  expect(await p.getByText(world.elevatorCode).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
  await p.context().close();
});

test('ekran-portal-14: büyük yazı ölçeği yalnız müşteri portalında; ofis kullanıcısının ekranı etkilenmez', async ({ browser }) => {
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  await loginOwner(p);
  await p.goto('/profile');
  await expect(p.getByRole('heading', { name: 'Profilim' })).toBeVisible();
  expect(await p.evaluate(() => 'portal' in document.documentElement.dataset)).toBe(false);
  // Ofiste ikincil yazı eski boyutunda (13 px) ve teknik bölümler açık durur.
  const hint = p.getByText('Numaranızı değiştirmek için yetkilinize başvurun.');
  expect(await hint.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeLessThan(14);
  await expect(p.getByTestId('profile-advanced')).toHaveCount(0);
  await expect(p.getByText('Oturumlarım')).toBeVisible();
  await ctx.close();
});

test('ekran-portal-13: bilgisayarda asansör sayfası ve hesap iki sütun; form okunur genişlikte', async ({ browser }) => {
  await (await as(browser, 'manager')).context().close();
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, storageState: states.manager });
  const p = await ctx.newPage();
  await p.goto(`/portal/elevators/${world.elevatorId}?report=1`);
  const form = (await p.getByRole('button', { name: 'Bildirimi gönder' }).boundingBox())!;
  const faults = (await p.getByRole('heading', { name: 'Arızalar' }).boundingBox())!;
  expect(form.width).toBeLessThanOrEqual(720);
  expect(faults.x).toBeGreaterThan(form.x + form.width);
  await p.goto('/portal/account');
  const balance = (await p.getByText('Güncel bakiye').boundingBox())!;
  const tabs = (await p.getByRole('tablist').boundingBox())!;
  expect(tabs.x).toBeGreaterThan(balance.x + 200);
  expect(Math.abs(tabs.y - balance.y)).toBeLessThan(200);
  await ctx.close();
});

test('ekran-portal-15: müşteri profili sade; iki adımlı doğrulama ve oturumlar "Gelişmiş" altında kapalı, IP adresi yok', async ({ browser }) => {
  const p = await as(browser, 'manager');
  await p.goto('/profile');
  await expect(p.getByText('Numaranızı değiştirmek için firmayı arayın.')).toBeVisible();
  await expect(p.getByText('yetkilinize başvurun')).toHaveCount(0);
  const adv = p.getByTestId('profile-advanced');
  await expect(adv).toBeVisible();
  await expect(adv).not.toHaveAttribute('open', '');
  await expect(p.getByText('Oturumlarım')).toBeHidden();
  await adv.locator('summary').click();
  await expect(p.getByText('Oturumlarım')).toBeVisible();
  await expect(adv.getByText(/Son işlem:/).first()).toBeVisible();
  // IP adresi (ör. 127.0.0.1 ya da ::1) müşteriye gösterilmez.
  await expect(adv.getByText(/\b\d{1,3}(\.\d{1,3}){3}\b|::1|::ffff/)).toHaveCount(0);
  await p.context().close();
});

test('ekran-portal-16: bildirim tercihlerinde SMS ile nelerin geldiği yazar; "cari" sözcüğü geçmez', async ({ browser }) => {
  const p = await as(browser, 'manager');
  await p.goto('/profile/notifications');
  const sms = p.getByTestId('sms-info');
  await expect(sms.getByRole('heading', { name: 'SMS ile haber verdiklerimiz' })).toBeVisible();
  await expect(sms.getByText(/SMS almak istemiyorsanız firmayı arayın/)).toBeVisible();
  await expect(p.getByText('E-posta bildirimleri')).toBeVisible();
  await expect(p.locator('main').getByText(/\bcari\b/i)).toHaveCount(0);
  await p.context().close();
});

test('ekran-portal-18: müşteriye iç dil gitmez (İşe dönüştü, bekleyen rozet)', async ({ browser }) => {
  const p = await as(browser, 'manager');
  await p.route('**/api/v1/portal/quotes', (route) =>
    route.fulfill({ json: [{ id: '0198a000-0000-7000-8000-000000000001', displayNumber: 'TKL-2026-0001', title: 'Bakım teklifi', type: 'MAINTENANCE', status: 'CONVERTED', canDecide: false, validUntil: '2026-12-31', building: null, customer: { name: 'Site' } }] }),
  );
  await p.route('**/api/v1/portal/inbox', async (route) => {
    const r = await route.fetch();
    const body = await r.json();
    await route.fulfill({ response: r, json: { ...body, announcements: 2, total: 2 } });
  });
  await p.goto('/portal/quotes');
  await expect(p.getByText('Onaylandı, sözleşme hazırlandı')).toBeVisible();
  await expect(p.getByText('İşe dönüştü')).toHaveCount(0);
  // Alt menüdeki Mesajlar rozeti "2 bekleyen" değil "2 okunmamış" diye okunur.
  await expect(p.locator('nav a[href="/portal/messages"] .sr-only').first()).toHaveText(/okunmamış/);
  await p.context().close();
});

test('ekran-portal-19: açık sayfalarda firma telefonu ve adresi alt bilgide görünür; boşsa alt bilgi çıkmaz', async ({ browser }) => {
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  const brand = async (patch: Record<string, unknown>) => {
    await p.unroute('**/api/v1/public/branding');
    await p.route('**/api/v1/public/branding', async (route) => {
      const r = await route.fetch();
      await route.fulfill({ response: r, json: { ...(await r.json()), ...patch } });
    });
  };
  await brand({ phone: '0224 555 00 11', address: 'Nilüfer / Bursa' });
  for (const path of ['/hesap-silme', '/belge/bozukbaglanti', '/olmayan-sayfa']) {
    await p.goto(path);
    const f = p.getByTestId('company-footer');
    await expect(f.getByRole('link', { name: '0224 555 00 11' }), path).toHaveAttribute('href', 'tel:02245550011');
    await expect(f.getByText('Nilüfer / Bursa'), path).toBeVisible();
  }
  await brand({ phone: null, address: null });
  await p.goto('/hesap-silme');
  await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(p.getByTestId('company-footer')).toHaveCount(0);
  await ctx.close();
});

test('ekran-portal-21: adres ilçe/ili yinelemez; şifre sıfırlamada yeni şifre kod yazılınca çıkar; kayıt başlığı sade', async ({ browser }) => {
  const p = await as(browser, 'manager');
  await p.route('**/api/v1/portal/home*', async (route) => {
    const r = await route.fetch();
    const body = await r.json();
    const patchB = (b: Record<string, unknown>) => ({ ...b, address: 'Yeşilvadi Sitesi A Blok, Nilüfer/Bursa', district: 'Nilüfer', city: 'Bursa' });
    await route.fulfill({ response: r, json: Array.isArray(body) ? body.map(patchB) : { ...body, buildings: (body.buildings ?? []).map(patchB) } });
  });
  await p.goto('/portal');
  await expect(p.getByText('Yeşilvadi Sitesi A Blok, Nilüfer/Bursa', { exact: true })).toBeVisible();
  await p.context().close();

  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const q = await ctx.newPage();
  await q.goto('/register');
  await expect(q.getByRole('heading', { name: 'Artlift müşteri sayfasına kayıt' })).toBeVisible();
  await q.route('**/api/v1/auth/password-reset/request', (route) => route.fulfill({ status: 201, json: { ok: true } }));
  await q.goto('/forgot-password');
  await q.getByLabel('Telefon numarası').fill('0532 000 00 00');
  await q.getByRole('button', { name: 'Kod gönder' }).click();
  await expect(q.getByTestId('code-first')).toBeVisible();
  await expect(q.getByLabel('Yeni şifre', { exact: true })).toHaveCount(0);
  await q.getByLabel('SMS kodu').fill('123456');
  await expect(q.getByLabel('Yeni şifre', { exact: true })).toBeVisible();
  await ctx.close();
});
