import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * Aşama 13 — raporlar ve yönetim paneli (web). Tarih ve saat sunucunun Türkiye gününden gelir: test, sayıları
 * sabit bir güne göre değil, panel ile ayrıntı listesini birbiriyle karşılaştırır (gece yarısı kırılganlığı yok).
 */

const H = { 'x-requested-with': 'artlift' };
test.use({ actionTimeout: 15_000 });

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

/** Türkiye'de bugünün ayı ("2026-12"). */
const istanbulMonth = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);

/** .xlsx (zip) içinden bir dosyayı okur: yerel dosya başlıkları sırayla gezilir (ek kütüphane yok). */
function unzipEntry(buf: Buffer, name: string): string {
  let i = 0;
  while (i + 30 <= buf.length && buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8);
    const size = buf.readUInt32LE(i + 18);
    const nameLen = buf.readUInt16LE(i + 26);
    const extraLen = buf.readUInt16LE(i + 28);
    const fileName = buf.subarray(i + 30, i + 30 + nameLen).toString('utf8');
    const start = i + 30 + nameLen + extraLen;
    const data = buf.subarray(start, start + size);
    if (fileName === name) return (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    i = start + size;
  }
  throw new Error(`${name} bulunamadı`);
}

/** İlk sayfanın başlık satırı (sütun adları). */
function headerOf(file: string): string[] {
  const xml = unzipEntry(readFileSync(file), 'xl/worksheets/sheet1.xml');
  const row = /<row r="1">(.*?)<\/row>/.exec(xml)?.[1] ?? '';
  return [...row.matchAll(/<t[^>]*>(.*?)<\/t>/g)].map((m) => m[1]!);
}

/** Bir liste ekranında "Excel'e aktar" → KVKK uyarısı → İndir; inen dosyanın yolunu döner. */
async function exportFrom(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.getByRole('button', { name: "Excel'e aktar" }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/kişisel veri içerebilir/)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'İndir' }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
  const file = await download.path();
  await expect(dialog).toBeHidden();
  return { file, name: download.suggestedFilename() };
}

/** Ofisin açtığı personel: geçici şifreyle girip yeni şifre belirler. */
async function staffPage(owner: Page, browser: Browser, roleName: string, firstName: string) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const role = roles.find((r) => r.name === roleName)!;
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName, lastName: 'E2E', phone, roleAssignments: [{ roleId: role.id }] });
  const ctx = await browser.newContext({ locale: 'tr-TR', ...(roleName === 'Teknisyen' ? { viewport: { width: 390, height: 844 } } : {}) });
  const p = await ctx.newPage();
  await p.goto('/login');
  await p.getByLabel('Telefon numarası').fill(phone);
  await p.getByLabel('Şifre', { exact: true }).fill(created.tempPassword);
  await p.getByRole('button', { name: 'Giriş yap' }).click();
  await p.waitForURL(/change-password/);
  await p.getByLabel('Mevcut şifre').fill(created.tempPassword);
  await p.getByLabel('Yeni şifre', { exact: true }).fill('Personel2026');
  await p.getByLabel('Yeni şifre (tekrar)').fill('Personel2026');
  await p.getByRole('button', { name: /Şifreyi kaydet/ }).click();
  await p.waitForURL((u) => !u.pathname.startsWith('/change-password'));
  return { page: p, ctx, name: `${firstName} E2E` };
}

/** Portal kişisi: davet koduyla kayıt, ofis onayı, telefonda giriş. */
async function portalPage(owner: Page, browser: Browser, buildingId: string, roleKey: 'building_manager' | 'resident', tag: string) {
  const inv = await mk(owner, '/api/v1/invite-codes', { scopeType: 'BUILDING', scopeId: buildingId, roleKey });
  const phone = randomPhone();
  const reg = await owner.request.post('/api/v1/public/portal/register', {
    headers: H,
    data: { code: inv.code, firstName: roleKey === 'resident' ? 'Sakin' : 'Yönetici', lastName: `R${tag}`, phone, password: 'Portal2026x', kvkk: true },
  });
  expect(reg.status(), await reg.text()).toBe(201);
  const list = await (await owner.request.get(`/api/v1/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`, { headers: H })).json();
  expect((await owner.request.post(`/api/v1/portal/approvals/${list[0].id}/approve`, { headers: H, data: {} })).status()).toBeLessThan(300);
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  await p.goto('/login');
  await p.getByLabel('Telefon numarası').fill(phone);
  await p.getByLabel('Şifre', { exact: true }).fill('Portal2026x');
  await p.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(p).toHaveURL(/\/portal$/, { timeout: 15_000 });
  return { page: p, ctx };
}

test('yetkili yönetim panelini açar: karşılaştırmalar görünür, ciroya dokununca ayrıntı toplamı aynı', async ({ page }) => {
  await loginOwner(page);
  const tag = String(Date.now()).slice(-6);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Rapor Sitesi ${tag}` });
  await mk(page, '/api/v1/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '1234.50', description: 'Rapor deneme borcu', reason: 'E2E rapor' });

  // Ana sayfada yetkiliye belirgin bağlantı
  await page.goto('/');
  await page.getByRole('main').getByRole('link', { name: /Yönetim paneli/ }).click();
  await expect(page).toHaveURL(/\/reports\/dashboard$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Yönetim paneli' })).toBeVisible();

  const revenue = page.getByTestId('kpi-revenue');
  await expect(revenue).toBeVisible();
  await expect(revenue.getByTestId('comparisons')).toContainText('geçen aya göre');
  await expect(revenue.getByTestId('comparisons')).toContainText('geçen yılın aynı ayına göre');
  await expect(page.getByTestId('kpi-payments').getByTestId('comparisons')).toBeVisible();
  await expect(page.getByTestId('generated-at')).toContainText('Son güncelleme');

  // Panel sayıları birkaç dakika önbellekte tutulur; tutarlılık denetimi için bu çalıştırmaya özgü bir tarih aralığı
  // (bugün dahil, başlangıcı rastgele) kullanılır: panel ve ayrıntı aynı anda hesaplanır.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
  const start = new Date(Date.parse(`${today}T12:00:00Z`) - (40 + Math.floor(Math.random() * 600)) * 86_400_000).toISOString().slice(0, 10);
  await page.goto(`/reports/dashboard?period=custom&from=${start}&to=${today}`);
  await expect(revenue.getByTestId('comparisons')).toContainText('önceki döneme göre');
  const total = (await page.getByTestId('kpi-revenue-value').textContent())!.trim();
  expect(total).toMatch(/\d/);

  // KDV dahil anahtarı ciro etiketini değiştirir
  await page.getByLabel('KDV dahil göster').check();
  await expect(revenue).toContainText('Ciro (KDV dahil)');
  await page.getByLabel('KDV dahil göster').uncheck();

  // Ciroya dokununca ayrıntı: toplam aynı, yeni borç listede
  await revenue.click();
  await expect(page).toHaveURL(`/reports/revenue?period=custom&from=${start}&to=${today}`);
  await expect(page.getByTestId('revenue-total')).toHaveText(total);
  // Yeni borç ayrıntı listesinde (uzun listede sayfanın altında kalabilir; yanıttan doğrulanır)
  const query = new URL(page.url()).search;
  const list = await (await page.request.get(`/api/v1/reports/revenue${query}`, { headers: H })).json();
  expect(list.items.some((x: { customer: { name: string }; net: string }) => x.customer.name === `E2E Rapor Sitesi ${tag}` && x.net === '1234.50')).toBe(true);

  // PDF iner
  const pdf = await page.request.get('/api/v1/reports/dashboard/pdf?period=this_month', { headers: H });
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()['content-type']).toContain('application/pdf');

  // Kârlılık: görünümler, uyarı satırı, satırdan döküm
  await page.goto('/reports/profit');
  await expect(page.getByRole('heading', { level: 1, name: 'Kârlılık' })).toBeVisible();
  await expect(page.getByText(/işçilik dahil değildir/)).toBeVisible();
  await page.getByRole('tab', { name: 'Cari başına' }).click();
  await expect(page).toHaveURL(/view=customer/);
  const row = page.locator('tbody tr', { hasText: `E2E Rapor Sitesi ${tag}` });
  await expect(row).toBeVisible();
  await row.getByRole('button').click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByText('Gelir kalemleri')).toBeVisible();
  await expect(dlg.getByText('Rapor deneme borcu')).toBeVisible();
});

test('ofis yönetim paneli ve kârlılığı açamaz; Excel dosyasında maliyet ve telefon sütunu yok; indirme geçmişte görünür', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  const tag = String(Date.now()).slice(-6);
  const office = await staffPage(page, browser, 'Ofis Personeli', `Rapor${tag.slice(2)}`);
  const o = office.page;
  try {
    // Menüde "Raporlar" var, "Yönetim paneli" yok; ana sayfada panel bağlantısı yok
    await o.goto('/');
    await expect(o.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(o.getByRole('link', { name: /Yönetim paneli/ })).toHaveCount(0);
    await o.goto('/reports');
    await expect(o.getByRole('heading', { level: 1, name: 'Raporlar' })).toBeVisible();
    await expect(o.getByText('Arıza süreleri')).toBeVisible();
    await expect(o.getByText('Kârlılık')).toHaveCount(0);

    // Yetkisiz ekran + API 403
    await o.goto('/reports/dashboard');
    await expect(o.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
    expect((await o.request.get('/api/v1/reports/dashboard', { headers: H })).status()).toBe(403);
    await o.goto('/reports/profit');
    await expect(o.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
    expect((await o.request.get('/api/v1/reports/profit', { headers: H })).status()).toBe(403);

    // Malzeme listesi: alış fiyatı ve stok değeri sütunu yok
    const mat = await exportFrom(o, '/stock/materials');
    expect(mat.name).toMatch(/^malzemeler_\d{4}-\d{2}-\d{2}\.xlsx$/);
    const matHeader = headerOf(mat.file);
    expect(matHeader).toContain('Malzeme');
    expect(matHeader).not.toContain('Alış fiyatı');
    expect(matHeader).not.toContain('Stok değeri');

    // Cari bakiyeleri: telefon ve e-posta sütunu yok
    const bal = await exportFrom(o, '/account');
    const balHeader = headerOf(bal.file);
    expect(balHeader).toContain('Bakiye');
    expect(balHeader).not.toContain('Telefon');
    expect(balHeader).not.toContain('E-posta');

    // Ofis indirme geçmişini göremez
    expect((await o.request.get('/api/v1/reports/downloads', { headers: H })).status()).toBe(403);
  } finally {
    await office.ctx.close();
  }

  // Yetkilinin dosyasında maliyet sütunları var
  const own = await exportFrom(page, '/stock/materials');
  expect(headerOf(own.file)).toContain('Alış fiyatı');

  // İndirme geçmişinde ofisin indirmeleri görünür
  await page.goto('/reports/downloads');
  await expect(page.getByRole('heading', { level: 1, name: 'İndirme geçmişi' })).toBeVisible();
  const officeRow = page.locator('tbody tr', { hasText: office.name }).filter({ hasText: 'Malzemeler' });
  await expect(officeRow.first()).toBeVisible();
  await expect(page.locator('tbody tr', { hasText: office.name }).filter({ hasText: 'Cari bakiyeleri' }).first()).toContainText('Kişisel veri');
});

test('teknisyen raporlara giremez', async ({ page, browser }) => {
  await loginOwner(page);
  const tag = String(Date.now()).slice(-6);
  const tech = await staffPage(page, browser, 'Teknisyen', `RTek${tag.slice(2)}`);
  try {
    const t = tech.page;
    await t.goto('/reports');
    await expect(t.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
    for (const path of ['/reports/catalog', '/reports/fault-durations', '/reports/exports/faults', '/reports/dashboard']) {
      expect((await t.request.get(`/api/v1${path}`, { headers: H })).status(), path).toBe(403);
    }
    // Kendi "Performansım" ekranı etkilenmez
    expect((await t.request.get(`/api/v1/me/performance?period=MONTH&month=${istanbulMonth()}`, { headers: H })).status()).toBe(200);
  } finally {
    await tech.ctx.close();
  }
});

test('portal yöneticisi aylık bakım özetini ve PDF’ini görür; fiyat yok; sakin göremez', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  const tag = String(Date.now()).slice(-6);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Özet Sitesi ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Özet Blok ${tag}` });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Yolcu ${tag}` });
  await mk(page, '/api/v1/contracts', { customerId: c.id, startDate: '2026-01-01', elevators: [{ elevatorId: e.id, monthlyPrice: '1750' }] });
  const fault = await mk(page, '/api/v1/faults', { elevatorId: e.id, description: 'Kapı geç kapanıyor' });
  const month = istanbulMonth();

  // Ofis: bina kartından özet önizlemesi
  await page.goto(`/buildings/${b.id}`);
  await page.getByRole('link', { name: 'Aylık özet' }).click();
  await expect(page).toHaveURL(new RegExp(`/reports/monthly-summary\\?buildingId=${b.id}`));
  await expect(page.getByRole('button', { name: 'E-postayla gönder' })).toBeVisible();
  await expect(page.getByText(fault.number)).toBeVisible();

  const manager = await portalPage(page, browser, b.id, 'building_manager', tag);
  const resident = await portalPage(page, browser, b.id, 'resident', `${tag}s`);
  try {
    const m = manager.page;
    await m.getByRole('button', { name: 'Menüyü aç' }).click();
    await m.getByRole('dialog').getByRole('link', { name: 'Aylık bakım özeti' }).click();
    await expect(m).toHaveURL(/\/portal\/reports\/monthly/);
    await expect(m.getByRole('heading', { level: 1, name: 'Aylık bakım özeti' })).toBeVisible();
    await m.goto(`/portal/reports/monthly?buildingId=${b.id}&month=${month}`);
    const card = m.getByTestId('summary-elevator').filter({ hasText: `Yolcu ${tag}` });
    await expect(card).toBeVisible();
    await expect(card.getByText(fault.number)).toBeVisible();
    // Fiyat/borç yok: ekranda para birimi yok, yanıtta fiyat alanı yok
    await expect(m.getByRole('main')).not.toContainText('₺');
    await expect(m.getByRole('main')).not.toContainText('1.750');
    const api = await m.request.get(`/api/v1/portal/reports/monthly?buildingId=${b.id}&month=${month}`, { headers: H });
    expect(api.status()).toBe(200);
    expect(await api.text()).not.toMatch(/price|amount|balance|cost|1750/i);
    const pdf = await m.request.get(`/api/v1/portal/reports/monthly/pdf?buildingId=${b.id}&month=${month}`, { headers: H });
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()['content-type']).toContain('application/pdf');
    await expect(m.getByRole('button', { name: 'PDF indir' })).toBeEnabled();
    const overflow = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    // Sakin: menüde yok, API 403/404
    const r = resident.page;
    await r.goto(`/portal/reports/monthly?buildingId=${b.id}&month=${month}`);
    await expect(r.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
    expect([403, 404]).toContain((await r.request.get(`/api/v1/portal/reports/monthly?buildingId=${b.id}&month=${month}`, { headers: H })).status());
  } finally {
    await manager.ctx.close();
    await resident.ctx.close();
  }
});
