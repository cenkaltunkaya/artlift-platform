import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { loginOwner } from './helpers';
import { PORTAL_PASS, mk, portalUser, tagOf } from './portal-kit';

/**
 * 24.12.2026 denetimi, müşteri portalı maddeleri (ekran-portal-*). Telefon ekranında (mobil proje) çalışır.
 * Tek bir site + bina + asansör kurulur; bina yöneticisi ve görevli (kapıcı) davet koduyla kaydolur.
 */
const tag = tagOf();
const world = { customerId: '', buildingId: '', elevatorId: '', elevatorCode: '', manager: '', caretaker: '' };
const states: Record<string, Awaited<ReturnType<BrowserContext['storageState']>>> = {};

test.describe.configure({ mode: 'serial' });

/** Portal kullanıcısı olarak sayfa (oturum bir kez açılır, sonraki testlerde çerezle sürer: giriş sınırı dakikada 10). */
async function as(browser: Browser, who: 'manager' | 'caretaker'): Promise<Page> {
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
