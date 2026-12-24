import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Tablet genişliğinde sayfa düzenleri (denetim 24.12.2026, ekran-tablet-*). Tablet: 820x1180 (dikey), 1024x768 ve
 * 1180x820 (yatay). Hiçbir sayfa yana taşmaz.
 */
const H = { 'x-requested-with': 'artlift' };
const TABLET = [
  { width: 820, height: 1180 },
  { width: 1024, height: 768 },
  { width: 1180, height: 820 },
];

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(`/api/v1${url}`, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

// Üç tablet boyutu + bilgisayar: tek testte birkaç sayfa açılışı.
test.setTimeout(90_000);

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Uzun adlı cari + bina + asansör + maliyetli, gönderilmiş revizyon teklifi. */
async function quoteWorld(page: Page) {
  const tag = Date.now().toString(36).slice(-5);
  const c = await mk(page, '/customers', { name: `Tablet ${tag} Osmangazi Plaza İş Merkezi Yönetimi` });
  const b = await mk(page, '/buildings', { customerId: c.id, name: 'Osmangazi Plaza Ana Bina' });
  const e = await mk(page, '/elevators', { buildingId: b.id, name: 'Yolcu Asansörü', stopCount: 8, capacityKg: '630' });
  const line = (name: string, unitPrice: string) => ({ name, unit: 'PIECE', quantity: '1', unitPrice, unitCost: '1000', vatRate: '20', elevatorId: e.id });
  const q = await mk(page, '/quotes', {
    type: 'REVISION',
    customerId: c.id,
    buildingId: b.id,
    title: 'Kabin kapısı ışık perdesi, kumanda panosu ve kuyu aydınlatması revizyonu',
    lines: [line('Kabin kapısı ışık perdesi (fotosel) montajı', '12400'), line('Kumanda panosu yenileme', '113500')],
  });
  // Taslak teklif düzenleme ekranında açılır; ayrıntı görünümü için gönderilmiş olmalı.
  await mk(page, `/quotes/${q.id}/send`, {});
  return { tag, customer: c as { id: string; name: string }, quote: q as { id: string; displayNumber: string } };
}

test('ekran-tablet-04: teklif ayrıntısı tablette yana taşmaz, genel toplam ekranın içinde', async ({ page }) => {
  await loginOwner(page);
  const w = await quoteWorld(page);
  for (const vp of TABLET) {
    await page.setViewportSize(vp);
    await page.goto(`/quotes/${w.quote.id}`);
    const total = page.getByText('Genel toplam').first();
    await expect(total).toBeVisible();
    expect(await overflow(page), `${vp.width}`).toBeLessThanOrEqual(0);
    const box = (await total.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
  }
  // Bilgisayarda toplam kutusu eskisi gibi sağ sütunda.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/quotes/${w.quote.id}`);
  const total = (await page.getByText('Genel toplam').first().boundingBox())!;
  const lines = (await page.locator('#main table').first().boundingBox())!;
  expect(total.x).toBeGreaterThan(lines.x + lines.width);
});

test('ekran-tablet-05: teklif listesi tablette yana taşmaz, cari adı kelime kelime bölünmez', async ({ page }) => {
  await loginOwner(page);
  const w = await quoteWorld(page);
  for (const vp of TABLET) {
    await page.setViewportSize(vp);
    await page.goto(`/quotes?q=${encodeURIComponent(`Tablet ${w.tag}`)}`);
    const name = page.locator('#main').getByText(w.customer.name).locator('visible=true').first();
    await expect(name).toBeVisible();
    expect(await overflow(page), `${vp.width}`).toBeLessThanOrEqual(0);
    // Cari adı en çok iki satır (eskiden dar sütunda 10-15 satıra bölünüyordu).
    expect((await name.boundingBox())!.height, `${vp.width}`).toBeLessThanOrEqual(52);
  }
});

test('ekran-tablet-06/07: dağıtım panosu tablette iki sütun (arızalar + teknisyenler), harita açılır şerit', async ({ page }) => {
  await loginOwner(page);
  for (const vp of TABLET) {
    await page.setViewportSize(vp);
    await page.goto('/dispatch');
    const list = page.getByTestId('dispatch-list');
    const techs = page.getByTestId('dispatch-techs');
    await expect(list).toBeVisible();
    await expect(techs).toBeVisible();
    // Telefon sekmeleri (Liste / Teknisyenler / Harita) tablette yok: ikisi aynı anda, yan yana ve eşit genişlikte.
    await expect(page.getByRole('tablist', { name: 'Pano bölümleri' })).toBeHidden();
    // İkisi aynı anda ölçülür: üstte sonradan beliren bir uyarı şeridi iki ölçüm arasında sayfayı kaydırabiliyor.
    const [a, b] = await page.evaluate(() =>
      ['dispatch-list', 'dispatch-techs'].map((id) => {
        const r = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width };
      }),
    );
    expect(Math.abs(a!.y - b!.y), `${vp.width}`).toBeLessThan(2);
    expect(b!.x).toBeGreaterThan(a!.x + a!.width - 1);
    expect(b!.width, `${vp.width}`).toBeGreaterThanOrEqual(320);
    // Harita kapalı başlar; düğmeyle iki sütunun üstünde açılır, yeniden basınca kapanır.
    // Harita anahtarı olmayan derlemede (CI) ne harita ne düğme vardır; boş harita kutusu gösterilmez.
    const map = page.locator('#dispatch-map');
    await expect(map).toBeHidden();
    const show = page.getByRole('button', { name: 'Haritayı göster' });
    if (await page.getByTestId('dispatch-no-map-note').count()) await expect(show).toHaveCount(0);
    else {
      await show.click();
      await expect(map).toBeVisible();
      expect((await map.boundingBox())!.y).toBeLessThan((await list.boundingBox())!.y);
      await page.getByRole('button', { name: 'Haritayı gizle' }).click();
      await expect(map).toBeHidden();
    }
    expect(await overflow(page), `${vp.width}`).toBeLessThanOrEqual(0);
  }
  // Bilgisayarda aç/kapa düğmesi yok: anahtar varsa harita hep açık (üç sütun), yoksa yerine kısa not yazar.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dispatch');
  await expect(page.getByTestId('dispatch-list')).toBeVisible();
  await expect(page.locator('#dispatch-map').or(page.getByTestId('dispatch-no-map-note')).locator('visible=true')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Haritayı göster' })).toBeHidden();
});

test('ekran-tablet-08: dokunmatik ekranda pano "sürükleyin" demez', async ({ browser, page }) => {
  await loginOwner(page);
  // Fare ile: sürükleme anlatılır.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dispatch');
  await expect(page.getByText(/teknisyenin üstüne sürükleyip bırakın/)).toBeVisible();
  // Dokunmatik (kaba işaretçi): sürükleme kapalıdır, yazı Ata düğmesini söyler.
  const ctx = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 1440, height: 900 }, hasTouch: true, isMobile: true, locale: 'tr-TR', serviceWorkers: 'block' });
  const touch = await ctx.newPage();
  await touch.goto('/dispatch');
  await expect(touch.getByText(/karttaki “Ata” düğmesine basın/).locator('visible=true')).toBeVisible();
  await expect(touch.getByText(/sürükleyip bırakın/)).toHaveCount(0);
  expect(await touch.locator('[draggable=true]').count()).toBe(0);
  await ctx.close();
});

test('ekran-tablet-11: dokunmatik tablette düğmeler en az 44 px; fareli bilgisayarda ölçü değişmez', async ({ browser, page }) => {
  await loginOwner(page);
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto('/dispatch');
  const dayBtn = (p: Page) => p.getByRole('button', { name: 'Yarın', exact: true });
  // Fare: gün düğmesi 36 px (h-9).
  expect((await dayBtn(page).boundingBox())!.height).toBe(36);
  const ctx = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true, locale: 'tr-TR', serviceWorkers: 'block' });
  const touch = await ctx.newPage();
  await touch.goto('/dispatch');
  await expect(dayBtn(touch)).toBeVisible();
  // Görünen her düğme, sekme ve açılır kutu en az 44 px yüksek.
  const small = await touch.evaluate(() =>
    [...document.querySelectorAll('#main button, #main select, #main [role=tab], header button')]
      .filter((e) => {
        const b = e.getBoundingClientRect();
        return b.width > 0 && b.height > 0 && b.height < 44 && !e.classList.contains('tap-inline') && e.getAttribute('role') !== 'switch';
      })
      .map((e) => `${(e as HTMLElement).innerText || e.getAttribute('aria-label')}: ${Math.round(e.getBoundingClientRect().height)}`),
  );
  expect(small).toEqual([]);
  await ctx.close();
});

test('ekran-tablet-16: dikey tablette yeni kayıt formu tek sayfa; adım adım yalnız telefonda', async ({ page }) => {
  await loginOwner(page);
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('/customers/new');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // Adım göstergesi ve İleri yok; kaydet düğmesi ilk ekrandan beri var.
  await expect(page.getByText(/^Adım \d+ \/ \d+$/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^İleri/ })).toHaveCount(0);
  await expect(page.locator('form button[type=submit]').first()).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  // Telefonda aynı form adım adım kalır.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText(/^Adım 1 \/ \d+$/)).toBeVisible();
  await expect(page.getByRole('button', { name: /^İleri/ })).toBeVisible();
});

test('ekran-tablet-12: dokunmatik tablette "..." menüsü büyük satırlı açılır, İptal çizgiyle ayrılır', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true, locale: 'tr-TR', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await loginOwner(page);
  const tag = Date.now().toString(36).slice(-5);
  const c = await mk(page, '/customers', { name: `Menü ${tag} Cari` });
  const b = await mk(page, '/buildings', { customerId: c.id, name: `Menü ${tag} Blok` });
  const e = await mk(page, '/elevators', { buildingId: b.id, name: 'Yolcu' });
  await mk(page, '/faults', { elevatorId: e.id, description: `Menü arızası ${tag}` });
  await page.goto(`/faults?q=${tag}`);
  const row = page.locator('li', { hasText: `Menü arızası ${tag}` });
  await row.getByTestId('record-menu-button').tap();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const items = menu.getByRole('menuitem');
  const n = await items.count();
  expect(n).toBeGreaterThan(1);
  for (let i = 0; i < n; i++) expect((await items.nth(i).boundingBox())!.height).toBeGreaterThanOrEqual(48);
  // Tehlikeli işlem (Arızayı iptal et) öncekilerden ayraçla ayrılır.
  await expect(menu.getByRole('separator')).toHaveCount(1);
  const sep = (await menu.getByRole('separator').boundingBox())!;
  const cancel = (await menu.getByRole('menuitem', { name: /iptal et/i }).boundingBox())!;
  expect(cancel.y).toBeGreaterThan(sep.y);
  await ctx.close();
});

test('ekran-tablet-15: arıza istatistikleri tablosu tablette sığar, ilk sütun sabit, "Tüm sütunlar" kalanını açar', async ({ page }) => {
  await loginOwner(page);
  const tag = Date.now().toString(36).slice(-5);
  const c = await mk(page, '/customers', { name: `İstatistik ${tag} Cari` });
  const b = await mk(page, '/buildings', { customerId: c.id, name: `İstatistik ${tag} Blok` });
  const e = await mk(page, '/elevators', { buildingId: b.id, name: 'Yolcu' });
  await mk(page, '/faults', { elevatorId: e.id, description: `İstatistik arızası ${tag}` });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/faults/stats');
  const table = page.getByTestId('fault-stats-table');
  await expect(table).toBeVisible();
  const fits = () => table.evaluate((t) => t.scrollWidth - t.parentElement!.clientWidth);
  expect(await fits()).toBeLessThanOrEqual(0);
  await expect(table.getByRole('columnheader', { name: 'Cari' })).toBeHidden();
  expect(await table.locator('tbody tr').first().locator('td').nth(1).evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
  await page.getByRole('button', { name: 'Tüm sütunlar' }).click();
  await expect(table.getByRole('columnheader', { name: 'Cari' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Az sütun' })).toBeVisible();
  // Bilgisayarda bütün sütunlar hep görünür, düğme yok.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole('button', { name: 'Az sütun' })).toBeHidden();
  await expect(table.getByRole('columnheader', { name: 'Cari' })).toBeVisible();
});

test('ekran-tablet-14: alçak ekranda (klavye açık) üst bant yer tutmaz, başlık tek satır, forma yer kalır', async ({ page }) => {
  await loginOwner(page);
  await page.setViewportSize({ width: 1180, height: 400 });
  await page.goto('/faults/new');
  const search = page.getByPlaceholder('Asansör, bina, cari veya kod ara');
  await expect(search).toBeVisible();
  expect(await page.locator('[data-shell-header]').evaluate((el) => getComputedStyle(el).position)).toBe('static');
  expect((await page.locator('[data-page-header]').boundingBox())!.height).toBeLessThanOrEqual(56);
  // İlk alan ilk ekranda, Kaydet şeridinin üstünde.
  const save = (await page.getByRole('button', { name: 'Arızayı kaydet' }).boundingBox())!;
  const field = (await search.boundingBox())!;
  expect(field.y + field.height).toBeLessThan(save.y);
  // Sayfa kayınca üst bant gider: forma ekranın tamamı kalır.
  await page.evaluate(() => window.scrollTo(0, 200));
  expect((await page.locator('[data-shell-header]').boundingBox())!.y).toBeLessThan(-60);
  // Normal yükseklikte üst bant yerinde durur.
  await page.setViewportSize({ width: 1180, height: 820 });
  expect(await page.locator('[data-shell-header]').evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
});

test('ekran-tablet-09: müşteri mesajında yatay tablette solda liste, sağda yazışma; dikeyde tek sütun', async ({ page }) => {
  await loginOwner(page);
  // Mesajı müşteri (portal) açar; burada var olan bir kayıt kullanılır (customer-messages.spec.ts oluşturur).
  const list = await (await page.request.get('/api/v1/conversations?filter=all&limit=2', { headers: H })).json();
  test.skip(!list.items?.length, 'müşteri mesajı yok');
  const id = list.items[0].id as string;
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto('/customer-messages?filter=all');
  await page.getByRole('button', { name: /Tümü/ }).first().click();
  await page.goto(`/customer-messages/${id}`);
  const side = page.getByTestId('conversation-side-list');
  await expect(side).toBeVisible();
  await expect(side.locator('a[aria-current=true]')).toHaveAttribute('href', `/customer-messages/${id}`);
  const thread = page.getByTestId('conversation-thread');
  await expect(thread).toBeVisible();
  expect((await thread.boundingBox())!.x).toBeGreaterThan((await side.boundingBox())!.x + 300);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  // Yandaki listeden başka mesaja geçilir; liste yerinde kalır.
  if (list.items[1]) {
    await side.locator(`a[href="/customer-messages/${list.items[1].id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/customer-messages/${list.items[1].id}$`));
    await expect(side.locator('a[aria-current=true]')).toHaveAttribute('href', `/customer-messages/${list.items[1].id}`);
  }
  // Dikey tablette yan liste yok.
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(side).toHaveCount(0);
  await expect(thread).toBeVisible();
});

test('ekran-tablet-15: personel performansı ve müşteri karnesi tablette az sütunla sığar, "Tüm sütunlar" kalanını açar', async ({ page }) => {
  await loginOwner(page);
  const tag = Date.now().toString(36).slice(-5);
  const c = await mk(page, '/customers', { name: `Karne ${tag} Cari` });
  const b = await mk(page, '/buildings', { customerId: c.id, name: `Karne ${tag} Blok` });
  await mk(page, '/elevators', { buildingId: b.id, name: 'Yolcu' });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`/customers/${c.id}`);
  const card = page.getByTestId('scorecard');
  const table = page.getByTestId('scorecard-table');
  await expect(table).toBeVisible();
  expect(await table.evaluate((t) => t.scrollWidth - t.parentElement!.clientWidth)).toBeLessThanOrEqual(0);
  await expect(table.getByRole('columnheader', { name: 'Hedef' })).toBeHidden();
  await card.getByRole('button', { name: 'Tüm sütunlar' }).click();
  await expect(table.getByRole('columnheader', { name: 'Hedef' })).toBeVisible();
  await page.goto('/staff/performance');
  await page.getByText(/saha işi olmayanları da göster/).click({ timeout: 5000 }).catch(() => undefined);
  const perf = page.getByTestId('performance-table');
  await expect(perf).toBeVisible();
  expect(await perf.evaluate((t) => t.scrollWidth - t.parentElement!.clientWidth)).toBeLessThanOrEqual(0);
  const visible = () => perf.locator('thead th:visible').count();
  const few = await visible();
  expect(few).toBeLessThanOrEqual(6);
  await page.getByRole('button', { name: 'Tüm sütunlar' }).click();
  expect(await visible()).toBeGreaterThan(few);
});

test('ekran-tablet-09: listeden açılan kaydın solunda liste durur; sıradakine geçilir, geri listeye döner, gizlenebilir', async ({ page }) => {
  await loginOwner(page);
  const tag = `Yan${Date.now().toString(36).slice(-5)}`;
  const c = await mk(page, '/customers', { name: `${tag} Cari` });
  const b = await mk(page, '/buildings', { customerId: c.id, name: `${tag} Blok` });
  const e1 = await mk(page, '/elevators', { buildingId: b.id, name: 'Birinci' });
  const e2 = await mk(page, '/elevators', { buildingId: b.id, name: 'İkinci' });
  const f1 = await mk(page, '/faults', { elevatorId: e1.id, description: `${tag} bir` });
  const f2 = await mk(page, '/faults', { elevatorId: e2.id, description: `${tag} iki` });
  await page.setViewportSize({ width: 1180, height: 820 });
  const side = page.getByTestId('record-side-list');
  // Süzgeçli listeden girilir: yandaki liste aynı süzgeçle gelir.
  for (const [path, one, two] of [
    ['/elevators', e1.id, e2.id],
    ['/faults', f1.id, f2.id],
  ] as const) {
    await page.goto(`${path}?q=${tag}`);
    await page.locator(`main a[href="${path}/${one}"]:visible`).first().click();
    await expect(side.locator('a[aria-current=true]')).toHaveAttribute('href', `${path}/${one}`);
    await expect(side.getByRole('listitem')).toHaveCount(2);
    await side.locator(`a[href="${path}/${two}"]`).click();
    await expect(page).toHaveURL(new RegExp(`${path}/${two}$`));
    await expect(side.locator('a[aria-current=true]')).toHaveAttribute('href', `${path}/${two}`);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.getByTestId('back-link').click();
    await expect(page).toHaveURL(new RegExp(`${path}\\?q=${tag}$`));
  }
  await page.locator(`main a[href="/faults/${f1.id}"]:visible`).first().click();
  await side.getByRole('button', { name: 'Listeyi gizle' }).click();
  await expect(side).toHaveCount(0);
  await page.getByRole('button', { name: 'Listeyi yanda göster' }).click();
  await expect(side).toBeVisible();
  // Dikey tablette ve listeden gelinmeyen kayıtta yan liste yok.
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(side).toHaveCount(0);
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto(`/faults/${f2.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(side).toHaveCount(0);
});
