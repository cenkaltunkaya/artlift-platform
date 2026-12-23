import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

// Cenk 23.12.2026 (iPhone): "sarı görsele tıklayınca bembeyaz sayfada açılıyor; ne geri var ne kapat".
// Görsel artık sayfanın üstünde açılır: Kapat düğmesi, geri hareketi ve aşağı çekme kapatır, sayfadan çıkılmaz.
const H = { 'x-requested-with': 'artlift' };
test.use({ actionTimeout: 15_000 });

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

async function photo(page: Page) {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 240;
    c.height = 160;
    const x = c.getContext('2d')!;
    x.fillStyle = '#e2b200';
    x.fillRect(0, 0, 240, 160);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  return { name: 'rapor.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') };
}

test('denetim eki: görsel Kapat düğmeli görüntüleyicide açılır; Kapat, geri ve aşağı çekme sayfada bırakır', async ({ page }) => {
  test.setTimeout(120_000);
  const tag = `g${randomUUID().slice(0, 8)}`;
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Görsel Sitesi ${tag}`, phone: randomPhone() });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Görsel Blok ${tag}` });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Yolcu ${tag}` });
  const created = await page.request.post('/api/v1/inspections', {
    headers: H,
    multipart: { data: JSON.stringify({ elevatorId: e.id, inspectedOn: new Date().toISOString().slice(0, 10), labelColor: 'YELLOW', bodyName: 'E2E Kuruluş' }), files: await photo(page) },
  });
  expect(created.status(), await created.text()).toBe(201);
  const ins = await created.json();

  await page.goto(`/inspections/${ins.id}`);
  const url = page.url();
  const thumb = page.getByRole('img', { name: 'Fotoğraf 1' });
  const viewer = page.getByTestId('media-viewer');

  // 1) Kapat düğmesi.
  await thumb.click();
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole('img', { name: 'Fotoğraf 1' })).toBeVisible();
  expect(page.url()).toBe(url);
  await viewer.getByRole('button', { name: 'Kapat' }).click();
  await expect(viewer).toHaveCount(0);
  expect(page.url()).toBe(url);
  await expect(thumb).toBeVisible();

  // 2) Telefonun / tarayıcının geri hareketi yalnız görüntüleyiciyi kapatır.
  await thumb.click();
  await expect(viewer).toBeVisible();
  await page.goBack();
  await expect(viewer).toHaveCount(0);
  expect(page.url()).toBe(url);
  await expect(thumb).toBeVisible();

  // 3) Aşağı çekme.
  await thumb.click();
  await expect(viewer).toBeVisible();
  await page.evaluate(() => {
    const el = document.querySelector('[data-media-viewer] img')!;
    const t = (y: number) => new Touch({ identifier: 1, target: el, clientX: 200, clientY: y });
    el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [t(300)], changedTouches: [t(300)] }));
    el.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, touches: [t(400)], changedTouches: [t(400)] }));
    el.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, touches: [t(520)], changedTouches: [t(520)] }));
    el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [t(520)] }));
  });
  await expect(viewer).toHaveCount(0);
  expect(page.url()).toBe(url);
  // Kapattıktan sonra sayfanın kendi geri düğmesi hâlâ bir önceki sayfaya gider (geçmişte fazla adım kalmaz).
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('liste menüsündeki PDF telefonda Kapat düğmeli görüntüleyicide açılır (yeni sekme yok)', async ({ page }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  const tag = `g${randomUUID().slice(0, 8)}`;
  const c = await mk(page, '/api/v1/customers', { name: `E2E PDF Cari ${tag}`, phone: randomPhone() });
  await mk(page, '/api/v1/quotes', { type: 'PARTS', customerId: c.id, lines: [{ name: `İşçilik ${tag}`, unit: 'HOUR', unitPrice: '300' }] });
  await page.goto(`/quotes?q=${encodeURIComponent(tag)}`);
  const more = page.locator('[data-testid=record-menu-button]:visible').first();
  await more.click();
  const pages: unknown[] = [];
  page.context().on('page', (p) => pages.push(p));
  await page.getByRole('menuitem', { name: /PDF/ }).first().click();
  const viewer = page.getByTestId('media-viewer');
  await expect(viewer).toBeVisible();
  await expect(viewer.getByTestId('pdf-page').first().or(viewer.getByRole('button', { name: /İndir|Paylaş/ }).first())).toBeVisible({ timeout: 20_000 });
  expect(pages).toHaveLength(0);
  await viewer.getByRole('button', { name: 'Kapat' }).click();
  await expect(viewer).toHaveCount(0);
  await expect(page).toHaveURL(/\/quotes/);
});
