import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

const H = { 'x-requested-with': 'artlift' };

test('telefon ekranında menü açılır ve sayfalar yatay taşmaz', async ({ page }) => {
  test.setTimeout(240_000);
  await loginOwner(page);
  // Teklif ve sözleşme ayrıntı sayfaları için örnek kayıtlar.
  const mk = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), await r.text()).toBe(201);
    return r.json();
  };
  const tag = String(Date.now()).slice(-6);
  const c = await mk('/api/v1/customers', { name: `E2E Mobil Teklif Sitesi Uzun Adlı ${tag}` });
  const b = await mk('/api/v1/buildings', { customerId: c.id, name: `E2E Mobil Blok ${tag}` });
  const e = await mk('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu asansörü' });
  const draft = await mk('/api/v1/quotes', { type: 'MAINTENANCE', customerId: c.id, buildingId: b.id, lines: [{ elevatorId: e.id, unitPrice: '1500', discountType: 'PERCENT', discountValue: '10' }] });
  const sent = await mk('/api/v1/quotes', { type: 'REPAIR', customerId: c.id, title: 'Kapı tamiri ve kontak değişimi', lines: [{ name: 'Kapı kontağı değişimi ve ayarı', quantity: 2, unitPrice: '1250.50' }, { name: 'İşçilik', unit: 'HOUR', unitPrice: '400' }] });
  await mk(`/api/v1/quotes/${sent.id}/send`, {});
  const contract = await mk('/api/v1/contracts', { customerId: c.id, startDate: '2026-01-01', elevators: [{ elevatorId: e.id, monthlyPrice: '1500' }] });
  const insRes = await page.request.post('/api/v1/inspections', {
    headers: H,
    multipart: { data: JSON.stringify({ elevatorId: e.id, inspectedOn: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date()), labelColor: 'RED', bodyName: 'Uzun Adlı Muayene Kuruluşu Anonim Şirketi', note: 'Mobil iç not' }) },
  });
  expect(insRes.status(), await insRes.text()).toBe(201);
  const ins = await insRes.json();
  await mk(`/api/v1/inspections/${ins.id}/defects`, { defects: [{ title: 'Kabin kapısı kilit kontağı ve kapı eşiği arasındaki boşluk standart dışı', color: 'RED', note: 'Uzun bir not metni burada' }] });
  const ownerId = ((await (await page.request.get('/api/v1/me', { headers: H })).json()) as { user: { id: string } }).user.id;
  const wo = await mk('/api/v1/work-orders', { type: 'REVISION', customerId: c.id, buildingId: b.id, elevatorIds: [e.id], title: 'Kabin ve kapı revizyonu', reason: 'Garanti kapsamında' });
  // Ek istekler 1: varsa bir acil parça talebinin ekranı (part-request.spec.ts oluşturur).
  const pr = (await (await page.request.get('/api/v1/fault-part-requests?view=all&limit=1', { headers: H })).json()) as { items: { id: string }[] };
  const extra = [
    '/part-requests',
    '/part-requests?tab=all',
    '/faults/stats',
    '/faults/stats?groupBy=building',
    '/faults/stats?period=custom&from=2026-01-01&to=2026-12-31',
    `/faults?tab=all&elevatorId=${e.id}&counted=true`,
    ...(pr.items[0] ? [`/part-requests/${pr.items[0].id}`] : []),
    // Aşama 13: raporlar ve yönetim paneli
    '/reports',
    '/reports/dashboard',
    '/reports/dashboard?period=this_year',
    '/reports/dashboard?period=custom&from=2026-01-01&to=2026-12-31',
    '/reports/revenue',
    '/reports/profit',
    '/reports/profit?view=customer',
    '/reports/profit?view=work_order',
    '/reports/fault-durations',
    '/reports/repeat-faults',
    '/reports/parts-usage',
    '/reports/parts-usage?source=faults',
    '/reports/maintenance-revenue',
    '/reports/quote-conversion',
    '/reports/maintenance-trend',
    '/reports/stock-value',
    '/reports/exports',
    '/reports/downloads',
    `/reports/monthly-summary?buildingId=${b.id}`,
    `/buildings/${b.id}`,
  ];
  for (const path of [...extra, '/', '/users', '/roles', '/settings', '/profile', '/audit', '/customers', '/customers/new', '/elevators', '/elevators/new', '/import', '/on-call', '/field', '/maintenance', '/faults', '/faults/new', '/field/faults', '/portal-users', '/stock/materials', '/stock/materials/new', '/stock/materials/import', '/stock/depots', '/stock/movements', '/stock/movements/new', '/stock/count', '/stock/my', '/quotes', '/quotes?view=awaiting', '/quotes/new', `/quotes/${draft.id}`, `/quotes/${sent.id}`, '/contracts', '/contracts/new', `/contracts/${contract.id}`, '/contracts/uncovered', '/contracts/liftdesk', `/customers/${c.id}`, `/elevators/${e.id}`, '/work-orders', '/work-orders?tab=quotes', `/work-orders/${wo.id}`, '/field/work-orders', `/field/work-orders/${wo.id}`, '/inspections', '/inspections?tab=records', '/inspections?tab=pending', '/inspections?tab=appointments', '/inspections/new', `/inspections/new?elevator=${e.id}`, `/inspections/${ins.id}`, '/field/inspections', `/field/inspections/new?elevator=${e.id}`, '/messages', '/settings/message-templates', '/profile/notifications', `/account/customers/${c.id}`, '/me', '/me/leave', '/me/leave/new', '/me/expenses', '/me/expenses/new', '/me/advances', '/me/assets', '/me/documents', '/me/timesheet', '/me/performance', '/me/account', '/staff', '/staff/approvals', '/staff/leave', '/staff/timesheets', '/staff/advances', '/staff/expenses', '/staff/assets', '/staff/performance', `/staff/${ownerId}`, `/staff/${ownerId}?tab=timesheet`, `/staff/${ownerId}?tab=account`, `/staff/${ownerId}?tab=performance`]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${path} yatay taşıyor`).toBeLessThanOrEqual(0);
  }
  // Alt çubuktaki Menü her sayfada tam menüyü açar (alt sayfada üstte geri düğmesi olduğu için).
  const tabs = page.getByRole('navigation', { name: 'Hızlı geçiş' });
  await tabs.getByRole('button', { name: 'Menü' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Ayarlar', exact: true }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'Ayarlar', exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  // Roller ve yetkiler menüden Ayarlar'ın içine taşındı (menü sadeleştirme 19.12).
  await page.getByRole('main').getByRole('link', { name: /Roller ve yetkiler/ }).click();
  await expect(page).toHaveURL(/\/roles$/);

  // Yetkilinin alt çubuğu (Cenk 19.12): Ana sayfa · Benim işlerim (22.12) · (+) · Teklifler · Menü. Arızalar ve Onaylar yok.
  await expect(tabs.getByRole('link')).toHaveText(['Ana sayfa', 'Benim işlerim', 'Teklifler']);
  await expect(tabs.getByRole('link', { name: 'Arızalar' })).toHaveCount(0);
  await expect(tabs.getByRole('link', { name: 'Onaylar' })).toHaveCount(0);
  await expect(tabs.locator(':scope > *').nth(2)).toHaveAccessibleName(/Hızlı oluştur/);
  await tabs.getByRole('link', { name: 'Benim işlerim' }).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(tabs.locator('a[aria-current=page]')).toHaveAttribute('href', '/me');

  // Alt sayfada üst çubukta hep görünen geri düğmesi: Yeni arıza → Arıza listesi.
  await page.goto('/faults/new');
  await page.mouse.wheel(0, 2000);
  await page.getByRole('banner').getByRole('link', { name: 'Arıza listesi' }).click();
  await expect(page).toHaveURL(/\/faults$/);
  await expect(page.getByRole('button', { name: 'Menüyü aç' })).toBeVisible();
});

test('telefonda soldan çekince gelinen sayfaya döner, menü sayfasında durur, sağdan çekince bir şey olmaz', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await loginOwner(page);
  // Telefonda süzgeçler tek satır olduğundan (Cenk 19.12) sayfa ancak liste gelince kayar: tüm arızalar, ilk satırı bekle.
  await page.goto('/faults?tab=all');
  await expect(page.getByRole('heading', { level: 1, name: 'Arıza listesi' })).toBeVisible();
  await expect(page.locator('main a[href^="/faults/"]:not([href="/faults/new"]):not([href="/faults/stats"])').first()).toBeVisible();
  // Listede biraz aşağı inip öyle çıkıyoruz: soldan çekip dönünce aynı yere gelmeli.
  const y0 = await page.evaluate(() => {
    window.scrollTo(0, Math.min(300, document.documentElement.scrollHeight - window.innerHeight));
    return window.scrollY;
  });
  expect(y0).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector<HTMLAnchorElement>('a[href="/faults/new"]')?.click());
  await expect(page).toHaveURL(/\/faults\/new$/);
  const swipe = (fromX: number, toX: number) =>
    page.evaluate(
      ([a, b]) => {
        const mk = (x: number) => new Touch({ identifier: 1, target: document.body, clientX: x, clientY: 400 });
        const fire = (type: string, x: number) =>
          document.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : [mk(x)], changedTouches: [mk(x)], cancelable: true, bubbles: true }));
        fire('touchstart', a);
        for (let i = 1; i <= 10; i++) fire('touchmove', a + ((b - a) * i) / 10);
        fire('touchend', b);
      },
      [fromX, toX],
    );
  // Sağ kenardan sola çekme: sayfa değişmez.
  await swipe(385, 100);
  await page.waitForTimeout(600);
  await expect(page).toHaveURL(/\/faults\/new$/);
  // Sol kenardan sağa çekme: gelinen sayfaya (süzgeç ve kaydırma korunarak) döner; üst çubuk da aynı yeri söyler.
  await expect(page.getByTestId('header-back')).toHaveText('Arıza listesi');
  await swipe(5, 300);
  await expect(page).toHaveURL(/\/faults\?tab=all$/);
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(y0);
  // Menü sayfasında (‹ Geri'si olmayan liste) çekmek bir şey yapmaz; menüler arasında geçilmez (Cenk 19.12, Garanti videosu).
  await page.waitForTimeout(300);
  await swipe(5, 300);
  await page.waitForTimeout(800);
  await expect(page).toHaveURL(/\/faults\?tab=all$/);
  // Sekmeler arasında gezildikten sonra da: Teklifler'e geçip çekince Arıza listesine dönmez.
  await page.goto('/quotes');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForTimeout(300);
  await swipe(5, 300);
  await page.waitForTimeout(800);
  await expect(page).toHaveURL(/\/quotes$/);
  await ctx.close();
});

/** Cenk 20.12: telefonda yeni kayıt adım adım (İleri o adımı denetler), ayrıntıda bölümler kapalı ve özetli. */
test('telefonda yeni malzeme adım adım, ayrıntıda bölümler kapalı', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  await page.goto('/stock/materials/new');
  await expect(page.getByText('Adım 1 / 4')).toBeVisible();
  // Ad boşken İleri geçmez.
  await page.getByRole('button', { name: 'İleri: Stok ve tedarikçi' }).click();
  await expect(page.getByText('Adım 1 / 4')).toBeVisible();
  await expect(page.getByLabel('Malzeme adı')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('Malzeme adı').fill(`E2E Adım ${tag}`);
  await expect(page.getByLabel('Kritik stok seviyesi')).toBeHidden();
  await page.getByRole('button', { name: 'İleri: Stok ve tedarikçi' }).click();
  await expect(page.getByText('Adım 2 / 4')).toBeVisible();
  await page.getByLabel('Raf yeri').fill('C4');
  await page.getByRole('button', { name: 'İleri: Fiyatlar' }).click();
  await page.getByLabel('Satış fiyatı').fill('12,50');
  // Geri dönünce yazılanlar kaybolmaz.
  await page.getByRole('button', { name: 'Geri' }).click();
  await expect(page.getByLabel('Raf yeri')).toHaveValue('C4');
  await page.getByRole('button', { name: 'İleri: Fiyatlar' }).click();
  await page.getByRole('button', { name: 'İleri: Ek bilgiler' }).click();
  await expect(page.getByText('Adım 4 / 4')).toBeVisible();
  await page.getByRole('button', { name: 'Malzemeyi kaydet' }).click();
  await page.waitForURL(/\/stock\/materials\/[0-9a-f-]{36}$/);

  // Ayrıntı: malzeme kartı bölümleri kapalı, kapalıyken özet görünür; açınca alanlar gelir.
  const price = page.getByRole('button', { name: /^Fiyatlar/ });
  await expect(price).toHaveAttribute('aria-expanded', 'false');
  await expect(price).toContainText('Satış 12,50 TRY');
  await expect(page.getByLabel('Satış fiyatı')).toBeHidden();
  await price.click();
  await expect(page.getByLabel('Satış fiyatı')).toHaveValue('12,50');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test('telefonda yeni cari ve yeni asansör adım adım; zorunlu alan boşken İleri geçmez', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/customers/new');
  await expect(page.getByText('Adım 1 / 4')).toBeVisible();
  await page.getByRole('button', { name: /^İleri/ }).click();
  await expect(page.getByText('Adım 1 / 4')).toBeVisible();

  await page.goto('/elevators/new');
  await expect(page.getByText('Adım 1 / 5')).toBeVisible();
  // Bina seçilmeden İleri geçmez.
  await page.getByRole('button', { name: /^İleri/ }).click();
  await expect(page.getByText('Adım 1 / 5')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

  // Yeni bina adresi cari seçilmeden açılırsa "bulunamadı" yerine cari seçtirir.
  await page.goto('/buildings/new');
  await expect(page.getByText('Bina hangi cariye ait? Önce cariyi seçin.')).toBeVisible();
  await expect(page.getByPlaceholder(/Cari ara/)).toBeVisible();
});

test('telefonda yeni teklifte Kalemler başlığında maliyet düğmesi satırda kalır, boş toplam kartı gizli', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/quotes/new');
  const costs = page.getByRole('switch', { name: 'Maliyet' });
  await expect(costs).toBeVisible();
  const title = page.getByRole('heading', { name: 'Kalemler' });
  const [a, b] = [await costs.boundingBox(), await title.boundingBox()];
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(24);
  await expect(page.getByRole('heading', { name: 'Toplamlar' })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test('telefonda yeni arıza ve denetim adım adım; seçim yapılmadan İleri geçmez, sebebi yazılır', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/faults/new');
  await expect(page.getByText('Adım 1 / 3')).toBeVisible();
  await page.getByRole('button', { name: /^İleri/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Önce asansörü seçin.' })).toBeVisible();
  await expect(page.getByText('Adım 1 / 3')).toBeVisible();

  await page.goto('/inspections/new');
  await expect(page.getByText('Adım 1 / 3')).toBeVisible();
  await page.getByRole('button', { name: /^İleri/ }).click();
  await expect(page.getByText('Adım 1 / 3')).toBeVisible();

  // Tahsilat: cari seçilmeden geçilmez.
  await page.goto('/account/payments/new');
  await expect(page.getByText('Adım 1 / 3')).toBeVisible();
  await page.getByRole('button', { name: /^İleri/ }).click();
  await expect(page.getByText('Adım 1 / 3')).toBeVisible();
  await expect(page.getByRole('alert').first()).toBeVisible();
});
