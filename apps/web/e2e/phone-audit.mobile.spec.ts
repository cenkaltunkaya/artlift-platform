import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/** Denetim 24.12.2026, ekran-telefon-03: saha listelerinde seçili sekme adreste tutulur; geri dönünce aynı sekme açılır. */
test.use({ viewport: { width: 390, height: 844 } });

test('Arızalarım: Havuz sekmesinden başka sayfaya gidip geri dönünce yine Havuz seçili', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/field/faults');
  const pool = page.getByRole('tab', { name: /^Havuz/ });
  await pool.click();
  await expect(pool).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\/field\/faults\?tab=pool$/);
  await page.goto('/profile');
  await page.goBack();
  await expect(page).toHaveURL(/\/field\/faults\?tab=pool$/);
  await expect(page.getByRole('tab', { name: /^Havuz/ })).toHaveAttribute('aria-selected', 'true');
  // Varsayılan sekme adrese yazılmaz.
  await page.getByRole('tab', { name: /^Bana atanan/ }).click();
  await expect(page).toHaveURL(/\/field\/faults$/);
});

test('Bakımlarım: Tamamlanan sekmesi adrese yazılır ve geri dönünce korunur', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/field');
  const done = page.getByRole('tab', { name: /^Tamamlanan/ });
  await done.click();
  await expect(page).toHaveURL(/\/field\?tab=done$/);
  await page.goto('/profile');
  await page.goBack();
  await expect(page.getByRole('tab', { name: /^Tamamlanan/ })).toHaveAttribute('aria-selected', 'true');
});

test('ekran-telefon-09: Onaylar satırında uzun cari adı en çok iki satır, durum etiketi adın altında', async ({ page }) => {
  await loginOwner(page);
  const H = { 'x-requested-with': 'artlift' };
  const mk = async (url: string, data: object) => {
    const r = await page.request.post(`/api/v1${url}`, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
    return r.json();
  };
  const tag = Date.now().toString(36).slice(-5);
  const c = await mk('/customers', { name: `Onay ${tag} Osmangazi Plaza İş Merkezi Yönetimi` });
  const b = await mk('/buildings', { customerId: c.id, name: 'Osmangazi Plaza' });
  const q = await mk('/quotes', { type: 'PARTS', customerId: c.id, buildingId: b.id, lines: [{ name: 'Buton', unit: 'PIECE', quantity: '1', unitPrice: '100', vatRate: '20' }] });
  await mk(`/quotes/${q.id}/send`, {});
  await mk(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'PHONE', byName: 'Ali Yönetici', byRole: 'BUILDING_MANAGER' });
  await page.goto('/staff/approvals');
  // Kart en çok 5 teklif gösterir; önceki çalıştırmalardan kalan aynı adlı satır da ölçüme uygundur.
  const row = page.getByRole('link', { name: /Onay \w+ Osmangazi/ }).first();
  await expect(row).toBeVisible();
  const title = row.getByText(/Onay \w+ Osmangazi/);
  // En çok iki satır (satır yüksekliği 24 px) ve ad sütunu satırın çoğunu kaplar.
  const tb = (await title.boundingBox())!;
  expect(tb.height).toBeLessThanOrEqual(50);
  expect(tb.width).toBeGreaterThan(220);
  const badge = (await row.getByText('Teknisyen bekliyor').boundingBox())!;
  expect(badge.y).toBeGreaterThan(tb.y + tb.height - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('ekran-telefon-05: form doldurulurken alt menü çubuğu gizlenir, listeye dönünce geri gelir', async ({ page }) => {
  await loginOwner(page);
  await page.setViewportSize({ width: 360, height: 640 });
  const bar = page.locator('nav.fixed.bottom-0');
  await page.goto('/customers');
  await expect(bar).toBeVisible();
  // Adımlı form: alt çubuk yok, İleri çubuğu ekranın en altında.
  await page.getByRole('link', { name: /Yeni cari/ }).first().click();
  await page.waitForURL(/\/customers\/new/);
  await expect(bar).toHaveCount(0);
  const next = (await page.getByRole('button', { name: /^İleri/ }).boundingBox())!;
  expect(next.y + next.height).toBeGreaterThan(640 - 40);
  // Çıkış üst çubuktaki geri ile; listede çubuk yeniden görünür.
  await page.getByTestId('header-back').click();
  await expect(page).toHaveURL(/\/customers$/);
  await expect(bar).toBeVisible();
  // Teklif formu: toplam + Kaydet çubuğu en altta, alt menü yok.
  await page.goto('/quotes/new');
  await expect(page.getByTestId('grand-total')).toBeVisible();
  await expect(bar).toHaveCount(0);
});

test('ekran-telefon-13: ana sayfada karşılama tek satır, sayı kutuları ilk ekranda, uzun kartlar kapalı', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/');
  const hero = (await page.getByRole('heading', { level: 1 }).locator('xpath=ancestor::section[1]').boundingBox())!;
  expect(hero.height).toBeLessThanOrEqual(60);
  // Sayı kutuları ilk ekranda kalır (Ar-Ge 19.12.2026 kararı).
  await expect(page.getByRole('main').getByRole('link', { name: /\d+\s*Açık arıza$/ })).toBeInViewport();
  // "En çok arıza yapan asansörler" kapalı başlar; başlığa dokununca açılır.
  const top = page.getByTestId('top-faults');
  const toggle = top.getByRole('button', { name: 'En çok arıza yapan asansörler' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const closed = (await top.boundingBox())!.height;
  expect(closed).toBeLessThan(110);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect((await top.boundingBox())!.height).toBeGreaterThan(closed);
});

test('ekran-telefon-07: arıza açarken 2. adımdan doğrudan kaydedilir (3. adım isteğe bağlı)', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  const H = { 'x-requested-with': 'artlift' };
  const mk = async (url: string, data: object) => {
    const r = await page.request.post(`/api/v1${url}`, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
    return r.json();
  };
  const tag = Date.now().toString(36).slice(-5);
  const c = await mk('/customers', { name: `Kısa ${tag} Sitesi` });
  const b = await mk('/buildings', { customerId: c.id, name: `Kısa ${tag} Blok` });
  const e = await mk('/elevators', { buildingId: b.id, name: 'Yolcu' });
  await page.goto('/faults/new');
  await page.getByPlaceholder('Asansör, bina, cari veya kod ara').fill(e.code);
  await page.getByRole('button', { name: new RegExp(`Kısa ${tag} Blok`) }).click();
  // 1. adımda kaydet düğmesi yok; 2. adımda İleri'nin yanında var.
  const save = page.getByRole('button', { name: 'Arızayı kaydet' });
  await expect(save).toHaveCount(0);
  await page.getByRole('button', { name: /^İleri/ }).click();
  await expect(page.getByText('Adım 2 / 3')).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByLabel('Arıza açıklaması').fill('Kapı kapanmıyor');
  const next = page.getByRole('button', { name: /^İleri/ });
  const [sb, nb] = [(await save.boundingBox())!, (await next.boundingBox())!];
  expect(Math.abs(sb.y - nb.y)).toBeLessThan(4); // aynı satırda, alt satıra kaymaz
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await save.click();
  await expect(page.getByRole('heading', { level: 1, name: `Kısa ${tag} Blok – Yolcu` })).toBeVisible();
});

test('ekran-telefon-14: listede seçim kutusu ve küçük düğmelerin dokunma alanı en az 40 px, görünüm aynı', async ({ page }) => {
  await loginOwner(page);
  const H = { 'x-requested-with': 'artlift' };
  const mk = async (url: string, data: object) => {
    const r = await page.request.post(`/api/v1${url}`, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
    return r.json();
  };
  const tag = Date.now().toString(36).slice(-5);
  const c = await mk('/customers', { name: `Dokun ${tag} Sitesi` });
  const b = await mk('/buildings', { customerId: c.id, name: `Dokun ${tag} Blok` });
  await mk('/elevators', { buildingId: b.id, name: `Dokun ${tag}` });
  await page.goto(`/elevators?q=${tag}`);
  const box = page.getByRole('checkbox', { name: `Dokun ${tag}` }).filter({ visible: true });
  await expect(box).toBeVisible();
  // Kutu 18 px çizilir; saran etiket (dokunma alanı) 40 px'ten büyük.
  expect((await box.boundingBox())!.width).toBeLessThanOrEqual(20);
  const area = (await box.locator('xpath=..').boundingBox())!;
  expect(area.width).toBeGreaterThanOrEqual(40);
  expect(area.height).toBeGreaterThanOrEqual(40);
  // Etiketin kenarına dokunmak kutuyu işaretler, kaydı açmaz.
  await page.touchscreen.tap(area.x + 4, area.y + 4);
  await expect(box).toBeChecked();
  await expect(page).toHaveURL(/\/elevators\?q=/);
  // Başlıktaki ana düğme 36 px çizilir, dokunma payıyla 44 px.
  const add = page.getByRole('link', { name: /Yeni asansör/ }).first();
  const pad = await add.evaluate((el) => {
    const s = getComputedStyle(el, '::before');
    return s.content !== 'none' && s.position === 'absolute' ? -parseFloat(s.top) : 0;
  });
  expect((await add.boundingBox())!.height + 2 * pad).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('ekran-telefon-19: form sayfasında koyu başlık telefonda tek satır, açıklama cümlesi yok', async ({ page }) => {
  await loginOwner(page);
  for (const path of ['/faults/new', '/me/expenses/new']) {
    await page.goto(path);
    const header = page.locator('[data-page-header]');
    await expect(header.getByRole('heading', { level: 1 })).toBeVisible();
    expect((await header.boundingBox())!.height).toBeLessThanOrEqual(60);
    await expect(header.locator('p')).toBeHidden();
  }
  // Tablet ve bilgisayarda açıklama durur.
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(page.locator('[data-page-header] p')).toBeVisible();
});
