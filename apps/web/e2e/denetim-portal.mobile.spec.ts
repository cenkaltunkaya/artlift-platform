import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { loginOwner } from './helpers';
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
async function as(browser: Browser, who: 'manager' | 'caretaker' | 'resident'): Promise<Page> {
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', ...(states[who] ? { storageState: states[who] } : {}) });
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
