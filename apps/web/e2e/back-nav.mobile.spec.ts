import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Geri düğmesi gelinen yere döner (Cenk 22.12 videosu: cari pasife alındıktan sonra geri Tekliflere atıyordu).
 * Telefon (390 px): üst çubuktaki "‹ …" düğmesi ve soldan çekme aynı hedefe gider.
 */
const H = { 'x-requested-with': 'artlift' };
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const headerBack = (page: Page) => page.getByTestId('header-back');
const h1 = (page: Page) => page.getByRole('heading', { level: 1 });

/** Sol kenardan sağa çekme; `nativeBack` iPhone'un kendi kenar hareketinin de bir geri adımı attığı durumu taklit eder. */
const swipe = (page: Page, nativeBack = false) =>
  page.evaluate((native) => {
    const mk = (x: number) => new Touch({ identifier: 1, target: document.body, clientX: x, clientY: 400 });
    const fire = (type: string, x: number) =>
      document.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : [mk(x)], changedTouches: [mk(x)], cancelable: true, bubbles: true }));
    fire('touchstart', 5);
    for (let i = 1; i <= 10; i++) fire('touchmove', 5 + 29.5 * i);
    if (native) history.back();
    fire('touchend', 300);
  }, nativeBack);

/** Uygulama içinden (bağlantı tıklar gibi) başka sayfaya geçiş. */
const appPush = (page: Page, href: string) =>
  page.evaluate((h) => {
    const a = Object.assign(document.createElement('a'), { href: h, textContent: 'git' });
    // Next bağlantısı değil: yönlendiriciye doğrudan ver (kullanıcının tıkladığı bir satır gibi).
    (window as unknown as { next: { router: { push: (u: string) => void } } }).next.router.push(a.pathname + a.search);
  }, href);

async function setup(page: Page) {
  await loginOwner(page);
  const mk = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), await r.text()).toBe(201);
    return r.json();
  };
  const tag = String(Date.now()).slice(-6);
  const c = await mk('/api/v1/customers', { name: `E2E Geri Cari ${tag}` });
  const b = await mk('/api/v1/buildings', { customerId: c.id, name: `E2E Geri Blok ${tag}` });
  const e = await mk('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const quote = await mk('/api/v1/quotes', { type: 'REPAIR', customerId: c.id, title: 'Kapı tamiri', lines: [{ name: 'Kontak', quantity: 1, unitPrice: '100' }] });
  return { tag, c, b, e, quote, mk };
}

test('geri, gelinen yere döner: cari pasife alınınca Cariler (süzgeçli), tekliften açılan cari teklife, çift geri yok', async ({ page }) => {
  test.setTimeout(180_000);
  const { tag, c, quote } = await setup(page);

  // Videodaki akış: Teklifler → (menü) Cariler → süzgeç → cari → Pasife al → ‹ Cariler.
  await page.goto('/quotes');
  await expect(h1(page)).toHaveText(/Teklifler/);
  await appPush(page, '/customers');
  await expect(h1(page)).toHaveText(/Cariler/);
  await expect(headerBack(page)).toHaveCount(0);
  await page.getByPlaceholder(/Ad, cari kodu/).fill(`Geri Cari ${tag}`);
  await expect(page).toHaveURL(new RegExp(`/customers\\?q=`));
  const row = page.locator('main a[href^="/customers/"]:visible', { hasText: `E2E Geri Cari ${tag}` }).first();
  await row.click();
  await expect(h1(page)).toContainText(`E2E Geri Cari ${tag}`);
  await expect(headerBack(page)).toHaveText(/Cariler/);
  await page.getByRole('button', { name: 'Pasife al' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Pasife al' }).click();
  await expect(page.getByText('Cari pasife alındı').first()).toBeVisible();
  // İşlemden sonra da hedef değişmez.
  await expect(headerBack(page)).toHaveText(/Cariler/);
  await headerBack(page).click();
  await expect(page).toHaveURL(/\/customers\?q=/);
  await expect(page.getByPlaceholder(/Ad, cari kodu/)).toHaveValue(`Geri Cari ${tag}`);

  // Aynı akış soldan çekmeyle ve telefonun kendi geri hareketi de devreye girerken: yalnız BİR adım geri (Teklifler değil).
  await row.click();
  await expect(h1(page)).toContainText(`E2E Geri Cari ${tag}`);
  await page.reload(); // yenileme hedefi değiştirmez
  await expect(headerBack(page)).toHaveText(/Cariler/);
  await swipe(page, true);
  await page.waitForTimeout(800);
  await expect(page).toHaveURL(/\/customers\?q=/);
  await expect(h1(page)).toHaveText(/Cariler/);

  // Teklifler → teklif → cari bağlantısı → geri = teklif (üst çubukta teklifin adı); soldan çekme de aynı yere.
  await appPush(page, '/quotes');
  await expect(h1(page)).toHaveText(/Teklifler/);
  await appPush(page, `/quotes/${quote.id}`);
  await expect(headerBack(page)).toHaveText(/Teklifler/);
  const quoteTitle = (await h1(page).innerText()).split('\n')[0]!.trim();
  await page.locator(`main a[href="/customers/${c.id}"]:visible`).first().click();
  await expect(h1(page)).toContainText(`E2E Geri Cari ${tag}`);
  await expect(headerBack(page)).not.toHaveText(/Cariler/);
  await expect(headerBack(page)).toContainText(quoteTitle.slice(0, 8));
  await headerBack(page).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.id}$`));
  await page.locator(`main a[href="/customers/${c.id}"]:visible`).first().click();
  await expect(h1(page)).toContainText(`E2E Geri Cari ${tag}`);
  await swipe(page);
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.id}$`));
  // Teklif sayfasından geri: Teklifler listesi.
  await headerBack(page).click();
  await expect(page).toHaveURL(/\/quotes$/);
});

test('arıza: Yeni arıza → geri = Arıza listesi; kaydedince açılan arızadan geri = Arıza listesi (forma değil)', async ({ page }) => {
  test.setTimeout(180_000);
  const { tag, e } = await setup(page);
  await page.goto('/faults?tab=all');
  await expect(h1(page)).toHaveText(/Arıza/);
  await page.locator('main a[href="/faults/new"]').first().click();
  await expect(page).toHaveURL(/\/faults\/new$/);
  await expect(headerBack(page)).toHaveText(/Arıza/);
  await headerBack(page).click();
  await expect(page).toHaveURL(/\/faults\?tab=all$/);

  await page.locator('main a[href="/faults/new"]').first().click();
  await expect(page).toHaveURL(/\/faults\/new$/);
  await page.getByPlaceholder('Asansör, bina, cari veya kod ara').fill(e.code);
  await page.getByRole('button', { name: new RegExp(`E2E Geri Blok ${tag}`) }).click();
  // Telefonda yeni arıza adım adım (Formlar 2): Asansör → Arıza → Bildiren ve atama. İleri aynı sayfada kalır,
  // geri hedefini değiştirmez.
  await page.getByRole('button', { name: 'İleri: Arıza' }).click();
  await page.getByLabel('Arıza açıklaması').fill('Kapı kapanmıyor');
  await page.getByRole('button', { name: 'İleri: Bildiren ve atama' }).click();
  await page.getByLabel('Bildiren kişi').fill('Kapıcı');
  await expect(page).toHaveURL(/\/faults\/new$/);
  await page.getByRole('button', { name: 'Arızayı kaydet' }).click();
  await expect(page).toHaveURL(/\/faults\/[0-9a-f-]{36}$/);
  await expect(headerBack(page)).toHaveText(/Arıza/);
  await headerBack(page).click();
  await expect(page).toHaveURL(/\/faults\?tab=all$/);
  // Tarayıcının kendi geri adımı da kaydedilmiş forma değil listeye düşer.
  await page.goBack();
  await page.waitForTimeout(500);
  await expect(page).not.toHaveURL(/\/faults\/new$/);
});

test('ana sayfadan açılan bakım → geri = Ana sayfa; doğrudan adresle açılan kayıt → geri = üst liste', async ({ page }) => {
  test.setTimeout(120_000);
  const { tag, c, b, e } = await setup(page);
  // Bakım kaydı: önceki çalıştırmadan açık kalan bakım kapatılır, binaya konum verilip bakım başlatılır.
  const mine = await (await page.request.get('/api/v1/maintenance/mine', { headers: H })).json();
  if (mine.active) await page.request.post(`/api/v1/maintenance/${mine.active.id}/cancel`, { headers: H });
  const loc = { latitude: 40.2219, longitude: 28.9667 };
  expect((await page.request.patch(`/api/v1/buildings/${b.id}`, { headers: H, data: { ...loc, version: b.version } })).status()).toBe(200);
  const started = await page.request.post('/api/v1/maintenance/start', { headers: H, data: { code: e.code, method: 'QR', location: { ...loc, accuracy: 10 } } });
  expect(started.status(), await started.text()).toBe(201);
  const m = await started.json();
  try {
    await page.goto('/');
    await expect(h1(page)).toBeVisible();
    await appPush(page, `/maintenance/${m.id}`);
    await expect(headerBack(page)).toHaveText('Ana sayfa');
    await swipe(page);
    await expect(page).toHaveURL(/\/$/);
    await appPush(page, `/maintenance/${m.id}`);
    await headerBack(page).click();
    await expect(page).toHaveURL(/\/$/);
  } finally {
    await page.request.post(`/api/v1/maintenance/${m.id}/cancel`, { headers: H });
  }

  // Doğrudan adres (bildirim, paylaşılan bağlantı): uygulama içi geçmiş yok → sabit üst sayfa.
  await page.goto(`/customers/${c.id}`);
  await expect(h1(page)).toContainText(`E2E Geri Cari ${tag}`);
  await expect(headerBack(page)).toHaveText('Cariler');
  await headerBack(page).click();
  await expect(page).toHaveURL(/\/customers$/);
});
