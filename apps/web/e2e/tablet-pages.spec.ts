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
