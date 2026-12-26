import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Güvenlik incelemesi madde 11 (23.12.2026): web sayfalarında İçerik Güvenlik Politikası (CSP) uygulanır ve
 * uygulamayı bozmaz. Her sayfada tarayıcının "politika ihlali" olayları toplanır; hiçbiri olmamalı. Ayrıca sayfaya
 * sonradan sızdırılmış satır içi betiğin gerçekten ÇALIŞMADIĞI doğrulanır.
 * Harita anahtarı tanımlıysa (canlı derleme) Google Haritalar betiğinin yüklendiği de denetlenir.
 */
const H = { 'x-requested-with': 'artlift' };
test.use({ actionTimeout: 15_000 });

type Violation = { directive: string; blocked: string; source: string };

/** Politika ihlallerini sayfa açılmadan dinler (olay + konsol mesajı). */
async function watchCsp(page: Page) {
  const fromConsole: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) fromConsole.push(m.text());
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: Violation[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      w.__csp.push({ directive: e.effectiveDirective, blocked: e.blockedURI, source: `${e.sourceFile}:${e.lineNumber}` });
    });
  });
  return {
    /** Bu ana kadarki ihlaller (sayfa değişse de konsol kaydı birikir). */
    async list(): Promise<string[]> {
      const ev = await page.evaluate(() => (window as unknown as { __csp?: Violation[] }).__csp ?? []).catch(() => []);
      return [...ev.map((v) => `${v.directive} ${v.blocked} ${v.source}`), ...fromConsole];
    },
  };
}

async function post(page: Page, url: string, data: object) {
  const r = await page.request.post(`/api/v1${url}`, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

async function phone(browser: Browser) {
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  return { ctx, page };
}

test('politika başlığı her sayfa isteğinde yeni anahtarla gelir; sızdırılmış olay özniteliği (onerror) çalışmaz', async ({ page }) => {
  const csp = await watchCsp(page);
  const r1 = await page.goto('/login');
  const h1 = r1!.headers()['content-security-policy'] ?? '';
  expect(h1).toMatch(/script-src [^;]*'nonce-[A-Za-z0-9+/=]+'[^;]*'strict-dynamic'/);
  expect(h1).toContain("frame-ancestors 'self'");
  expect(h1).not.toContain("'unsafe-inline' 'strict-dynamic'");
  const r2 = await page.goto('/login');
  const nonce = (h: string) => /'nonce-([^']+)'/.exec(h)![1];
  expect(nonce(r2!.headers()['content-security-policy']!)).not.toBe(nonce(h1));
  // Next.js betikleri anahtarı taşır; ihlal yok.
  await expect(page.getByRole('button', { name: 'Giriş yap' })).toBeVisible();
  expect(await csp.list()).toEqual([]);

  // Saldırı taklidi (en yaygın XSS biçimi): sayfaya sonradan eklenen olay öznitelikleri (onload/onerror) çalışmaz.
  await page.evaluate(() => {
    const s = document.createElement('div');
    s.innerHTML = '<img src="data:," onload="window.__pwned1=1"><img src="x:" onerror="window.__pwned2=1">';
    document.body.appendChild(s);
  });
  await page.waitForTimeout(300);
  const pwned = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    return [w.__pwned1, w.__pwned2];
  });
  expect(pwned).toEqual([undefined, undefined]);
  expect((await csp.list()).length).toBeGreaterThan(0);

  // İmza/fotoğraf yüklemeden önce data: adresi dosyaya çevrilir (fetch(dataUrl)); politika buna izin verir.
  expect(await page.evaluate(async () => (await fetch('data:text/plain,tamam')).text())).toBe('tamam');

  // Anlık bildirim service worker'ı kendi dar politikasıyla gelir; API'nin politikası ayrı (helmet).
  const sw = await page.request.get('/sw.js');
  expect(sw.headers()['content-security-policy']).toBe("default-src 'self'; script-src 'self'");
  const api = await page.request.get('/api/v1/health');
  expect(api.headers()['content-security-policy']).toContain("default-src 'self'");
  expect(api.headers()['content-security-policy']).toContain("object-src 'none'");
});

test('ana sayfa, dağıtım panosu (harita) ve bina kartı politika ihlali olmadan açılır', async ({ page }) => {
  test.setTimeout(90_000);
  const csp = await watchCsp(page);
  await loginOwner(page);
  const stamp = Date.now().toString(36).slice(-5);
  const c = await post(page, '/customers', { name: `CSP Cari ${stamp}` });
  const b = await post(page, '/buildings', { customerId: c.id, name: `CSP Blok ${stamp}`, latitude: 40.19, longitude: 29.06 });

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // Koyu/açık görünüm betiği (satır içi, anahtarlı) çalıştı.
  await expect(page.locator('html')).toHaveAttribute('data-theme', /^(light|dark)$/);

  const res = await page.goto('/dispatch');
  await expect(page.getByRole('heading', { level: 1, name: 'Dağıtım panosu' })).toBeVisible();
  const withMaps = (res!.headers()['content-security-policy'] ?? '').includes('maps.googleapis.com');
  if (withMaps) {
    // Harita anahtarlı derleme: Google betiği 'strict-dynamic' ile yüklenir.
    await expect.poll(() => page.evaluate(() => typeof (window as unknown as { google?: { maps?: unknown } }).google?.maps), { timeout: 20_000 }).toBe('object');
  } else {
    // Anahtar yokken bilgisayarda harita sütunu gizlenir, altta kısa not durur (24.12.2026, ekran-masaustu-saha-14).
    await expect(page.locator('[data-testid=dispatch-no-map-note]:visible, [data-testid=dispatch-map-info]:visible').first()).toBeVisible();
  }

  await page.goto(`/buildings/${b.id}`);
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(`CSP Blok ${stamp}`) })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(await csp.list()).toEqual([]);
});

test('telefonda PDF görüntüleyici (pdf.js işçisi) ve profil fotoğrafı kırpma politika ihlali olmadan çalışır', async ({ browser }) => {
  test.setTimeout(90_000);
  const { ctx, page } = await phone(browser);
  const csp = await watchCsp(page);
  await loginOwner(page);

  // PDF: teklif açılır, önizleme pdf.js ile tuvale çizilir (iframe'e düşmez).
  const tag = String(Date.now()).slice(-6);
  const cu = await post(page, '/customers', { name: `CSP PDF ${tag}` });
  const q = await post(page, '/quotes', { type: 'PARTS', customerId: cu.id, lines: [{ name: 'İşçilik', unit: 'HOUR', unitPrice: '300', quantity: 1 }] });
  await post(page, `/quotes/${q.id}/send`, {});
  await page.goto(`/quotes/${q.id}`);
  await page.getByRole('button', { name: "Teklif PDF'i", exact: true }).click();
  await page.getByRole('dialog', { name: "Teklif PDF'i" }).getByRole('button', { name: 'Görüntüle' }).click();
  const viewer = page.getByTestId('pdf-viewer');
  await expect(viewer.getByTestId('pdf-page').first()).toBeVisible();
  await expect(viewer.locator('iframe')).toHaveCount(0);
  await viewer.getByRole('button', { name: 'Kapat' }).click();
  expect(await csp.list()).toEqual([]);

  // Profil fotoğrafı: seçilen görsel blob:/data: adresiyle kırpma penceresinde gösterilir, kaydedilir.
  await page.goto('/profile');
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 600;
    c.height = 400;
    const x = c.getContext('2d')!;
    x.fillStyle = '#2563eb';
    x.fillRect(0, 0, 600, 400);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  await page.getByTestId('photo-input').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  const dlg = page.getByRole('dialog', { name: 'Fotoğrafı yerleştirin' });
  await expect(dlg).toBeVisible();
  await expect.poll(() => dlg.locator('img').first().evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(0);
  await dlg.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByText('Fotoğrafınız kaydedildi.')).toBeVisible();
  await expect(page.getByTestId('user-menu').getByTestId('avatar-photo')).toBeVisible();
  expect(await csp.list()).toEqual([]);

  // Temizlik: fotoğraf kaldırılır (diğer testler baş harfleri bekleyebilir).
  await page.getByRole('button', { name: 'Kaldır' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Kaldır' }).click();
  await expect(page.getByText('Fotoğraf kaldırıldı.')).toBeVisible();
  await ctx.close();
});
