import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * PDF menüsü (Cenk 19.12, iPhone: "PDF açılıyor ama ne yazdır ne paylaş ne gönder düğmesi var").
 * PDF düğmesi doğrudan dosyayı açmaz; Görüntüle / Paylaş / İndir / Yazdır seçenekleri sunar.
 */
const H = { 'x-requested-with': 'artlift' };
test.use({ actionTimeout: 15_000 });

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

/** Teklif açar; sunucunun önerdiği PDF dosya adını döner. */
async function quote(page: Page) {
  const tag = String(Date.now()).slice(-6);
  const c = await mk(page, '/api/v1/customers', { name: `E2E PDF Menü ${tag}` });
  const q = await mk(page, '/api/v1/quotes', { type: 'PARTS', customerId: c.id, lines: [{ name: 'İşçilik', unit: 'HOUR', unitPrice: '300', quantity: 1 }] });
  await mk(page, `/api/v1/quotes/${q.id}/send`, {});
  const res = await page.request.get(`/api/v1/quotes/${q.id}/pdf`, { headers: H });
  expect(res.status()).toBe(200);
  const cd = res.headers()['content-disposition'] ?? '';
  const name = /filename="([^"]+)"/.exec(cd)![1]!;
  return { id: q.id as string, name };
}

/** Paylaş menüsünü taklit eder: paylaşılan dosyanın adı ve türü kaydedilir. */
const stubShare = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { __shared: { name: string; type: string; size: number }[] };
    w.__shared = [];
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d: { files?: File[] }) => !!d.files?.length });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (d: { files: File[] }) => {
        for (const f of d.files) w.__shared.push({ name: f.name, type: f.type, size: f.size });
      },
    });
  });

// Bilgisayar düzeninin testi (indirme olayı, yeni sekme, klavye): iPhone projesine alınmaz (playwright.config.ts).
test.describe('bilgisayar', { tag: '@masaustu' }, () => {
  test('teklif PDF menüsü: seçenekler, indir (dosya adı), görüntüle yeni sekme', async ({ page }) => {
    await loginOwner(page);
    const q = await quote(page);
    expect(q.name).toMatch(/^TKL-.+\.pdf$/);
    await page.goto(`/quotes/${q.id}`);
    const btn = page.getByRole('button', { name: "Teklif PDF'i", exact: true });
    await expect(btn).toHaveAttribute('aria-haspopup', 'menu');
    await btn.click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: 'Görüntüle' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'İndir' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Yazdır' })).toBeVisible();
    // Bu tarayıcıda dosya paylaşımı yok: Paylaş gösterilmez.
    await expect(menu.getByRole('menuitem', { name: /Paylaş/ })).toHaveCount(0);
    // Escape kapatır, odak düğmeye döner.
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(btn).toBeFocused();

    // Klavyeyle açılıp İndir seçilir.
    await page.keyboard.press('Enter');
    const download = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: 'İndir' }).click();
    expect((await download).suggestedFilename()).toBe(q.name);

    // Görüntüle: PDF adresi yeni sekmede açılır. Başsız tarayıcı PDF'i gösteremeyip indirdiğinden sekmenin
    // adresi boş kalabiliyor (CI); bu yüzden açılan adres window.open çağrısından okunur.
    await page.evaluate(() => {
      const w = window as unknown as { __opened: string[] };
      w.__opened = [];
      window.open = ((u?: string | URL) => {
        w.__opened.push(String(u));
        return null;
      }) as typeof window.open;
    });
    await btn.click();
    await page.getByRole('menuitem', { name: 'Görüntüle' }).click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.join(' ')))
      .toContain(`/api/v1/quotes/${q.id}/pdf`);
  });
});

test.describe('telefon (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('alttan açılan menü: paylaş dosyayı gönderir, görüntüle önizlemede Kapat/Paylaş/İndir var', async ({ page }) => {
    await stubShare(page);
    await loginOwner(page);
    const q = await quote(page);
    await page.goto(`/quotes/${q.id}`);
    const btn = page.getByRole('button', { name: "Teklif PDF'i", exact: true });
    await expect(btn).toHaveAttribute('aria-haspopup', 'dialog');
    await btn.click();
    const sheet = page.getByRole('dialog', { name: "Teklif PDF'i" });
    await expect(sheet.getByRole('button', { name: 'Görüntüle' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'İndir' })).toBeVisible();
    // Cenk 23.12: Yazdır her zaman görünür (paylaş menüsü olan telefonda önizlemeyi açar, üstteki yazıcıyla basılır).
    await expect(sheet.getByRole('button', { name: 'Yazdır' })).toBeVisible();
    const box = (await sheet.getByRole('button', { name: 'Görüntüle' }).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(48);

    await sheet.getByRole('button', { name: 'Paylaş (WhatsApp, e-posta…)' }).click();
    await expect(sheet).toHaveCount(0);
    const shared = await page.evaluate(() => (window as unknown as { __shared: { name: string; type: string; size: number }[] }).__shared);
    expect(shared).toHaveLength(1);
    expect(shared[0]!.name).toBe(q.name);
    expect(shared[0]!.type).toBe('application/pdf');
    expect(shared[0]!.size).toBeGreaterThan(1000);

    // Görüntüle: tam ekran önizleme, üst çubukta Kapat / Paylaş / İndir.
    await btn.click();
    await page.getByRole('dialog', { name: "Teklif PDF'i" }).getByRole('button', { name: 'Görüntüle' }).click();
    const viewer = page.getByTestId('pdf-viewer');
    await expect(viewer).toBeVisible();
    // Sayfalar ekran genişliğinde çizilir (Cenk 22.12: iPhone'da form sağdan kesikti): yana kaydırma yok.
    const pageCanvas = viewer.getByTestId('pdf-page').first();
    await expect(pageCanvas).toBeVisible();
    await expect(pageCanvas).toHaveAttribute('aria-label', /Sayfa 1 \/ 1/);
    await expect(viewer.locator('iframe')).toHaveCount(0);
    const fit = await viewer.getByTestId('pdf-pages').evaluate((el) => {
      const scroller = el.parentElement!;
      const c = el.querySelector('canvas')!.getBoundingClientRect();
      return { overflow: scroller.scrollWidth - scroller.clientWidth, right: c.right, height: c.height, width: c.width };
    });
    expect(fit.overflow).toBe(0);
    expect(fit.right).toBeLessThanOrEqual(390);
    // A4 dikey: yükseklik/genişlik ≈ 1.414
    expect(fit.height / fit.width).toBeGreaterThan(1.39);
    await expect(viewer.getByRole('button', { name: 'Paylaş' })).toBeVisible();
    // Yazıcı simgesi (Cenk 23.12): yazdırırken yalnız sayfalar basılır.
    await page.evaluate(() => {
      (window as unknown as { __printed: number }).__printed = 0;
      window.print = () => {
        (window as unknown as { __printed: number }).__printed++;
        if (!document.documentElement.classList.contains('print-pdf-pages')) throw new Error('sayfa sınıfı yok');
      };
    });
    await viewer.getByRole('button', { name: 'Yazdır' }).click();
    expect(await page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1);
    const download = page.waitForEvent('download');
    await viewer.getByRole('button', { name: 'İndir' }).click();
    expect((await download).suggestedFilename()).toBe(q.name);
    await viewer.getByRole('button', { name: 'Kapat' }).click();
    await expect(viewer).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/quotes/${q.id}$`));
  });

  test('önizleme iki parmakla ve çift dokunuşla büyür, tek parmakla gezilir (Cenk 26.12)', async ({ page }) => {
    await loginOwner(page);
    const q = await quote(page);
    await page.goto(`/quotes/${q.id}`);
    await page.getByRole('button', { name: "Teklif PDF'i", exact: true }).click();
    await page.getByRole('dialog', { name: "Teklif PDF'i" }).getByRole('button', { name: 'Görüntüle' }).click();
    const canvas = page.getByTestId('pdf-viewer').getByTestId('pdf-page').first();
    await expect(canvas).toBeVisible();
    const size = () =>
      canvas.evaluate((c: HTMLCanvasElement) => {
        const r = c.getBoundingClientRect();
        const s = c.closest('[data-pdf-print]')!;
        return { left: r.left, top: r.top, width: r.width, pixels: c.width, scrollX: s.scrollWidth - s.clientWidth, x: s.scrollLeft };
      });
    await expect.poll(async () => (await size()).pixels).toBeGreaterThan(370);
    const first = await size();

    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number }[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    // Parmaklar açılır: ortadaki nokta (195, 300) yerinde kalır, sayfa yaklaşık iki kat olur.
    const at = { x: (195 - first.left) / first.width, y: (300 - first.top) / first.width };
    await touch('touchStart', [{ x: 155, y: 300 }, { x: 235, y: 300 }]);
    for (const d of [50, 60, 70, 80]) await touch('touchMove', [{ x: 195 - d, y: 300 }, { x: 195 + d, y: 300 }]);
    await touch('touchEnd', []);
    const big = await size();
    expect(big.width / first.width).toBeGreaterThan(1.6);
    expect(big.scrollX).toBeGreaterThan(100);
    expect(Math.abs(big.left + at.x * big.width - 195)).toBeLessThan(4);
    expect(Math.abs(big.top + at.y * big.width - 300)).toBeLessThan(4);
    // Parmak kalkınca yeni boyutta net çizilir.
    await expect.poll(async () => (await size()).pixels).toBeGreaterThan(first.pixels * 1.5);

    // Tek parmakla yana gezilir (ekranın kenarından başlasa da sayfadan çıkılmaz).
    await touch('touchStart', [{ x: 300, y: 300 }]);
    for (const x of [280, 240, 200, 160]) await touch('touchMove', [{ x, y: 300 }]);
    await touch('touchEnd', []);
    await expect.poll(async () => (await size()).x).toBeGreaterThan(big.x + 50);
    // Programın kendisi büyümez.
    expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);

    // Çift dokunuş ilk boyuta döndürür, bir daha çift dokunuş büyütür.
    const twice = async () => {
      await page.touchscreen.tap(195, 300);
      await page.touchscreen.tap(195, 300);
    };
    await page.waitForTimeout(400);
    await twice();
    await expect.poll(async () => Math.round((await size()).width)).toBe(Math.round(first.width));
    expect((await size()).scrollX).toBe(0);
    await page.waitForTimeout(400);
    await twice();
    await expect.poll(async () => (await size()).width / first.width).toBeGreaterThan(2.4);
    await page.getByTestId('pdf-viewer').getByRole('button', { name: 'Kapat' }).click();
    await expect(page.getByTestId('pdf-viewer')).toHaveCount(0);
  });

  test('teklif listesindeki menü: Görüntüle, paylaş, İndir, Yazdır', async ({ page }) => {
    await stubShare(page);
    await loginOwner(page);
    const q = await quote(page);
    await page.goto(`/quotes?q=${encodeURIComponent(q.name.replace('.pdf', ''))}`);
    const open = async () => {
      await page.locator('[data-testid=record-menu-button]:visible').first().click();
      return page.getByRole('menu');
    };
    let menu = await open();
    for (const name of ['Görüntüle', 'İndir', 'Yazdır']) await expect(menu.getByRole('menuitem', { name, exact: true })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'PDF', exact: true })).toHaveCount(0);
    await menu.getByRole('menuitem', { name: 'PDF’i paylaş (WhatsApp, e-posta…)' }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __shared: { name: string }[] }).__shared.map((s) => s.name))).toEqual([q.name]);
    menu = await open();
    const download = page.waitForEvent('download');
    await menu.getByRole('menuitem', { name: 'İndir', exact: true }).click();
    expect((await download).suggestedFilename()).toBe(q.name);
    menu = await open();
    await menu.getByRole('menuitem', { name: 'Görüntüle', exact: true }).click();
    const viewer = page.getByTestId('pdf-viewer');
    await expect(viewer.getByTestId('pdf-page').first()).toBeVisible();
    await expect(viewer.getByRole('button', { name: 'Yazdır' })).toBeVisible();
    await page.goBack();
    await expect(viewer).toHaveCount(0);
    await expect(page).toHaveURL(/\/quotes\?/);
  });

  test('paylaşım iptal edilince hata gösterilmez', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
      Object.defineProperty(navigator, 'share', { configurable: true, value: async () => Promise.reject(new DOMException('cancel', 'AbortError')) });
    });
    await loginOwner(page);
    const q = await quote(page);
    await page.goto(`/quotes/${q.id}`);
    await page.getByRole('button', { name: "Teklif PDF'i", exact: true }).click();
    await page.getByRole('dialog', { name: "Teklif PDF'i" }).getByRole('button', { name: /Paylaş/ }).click();
    await expect(page.getByRole('dialog', { name: "Teklif PDF'i" })).toBeVisible();
    await expect(page.getByText('PDF hazırlanamadı')).toHaveCount(0);
    await expect(page.getByText('Beklenmeyen')).toHaveCount(0);
  });
});
