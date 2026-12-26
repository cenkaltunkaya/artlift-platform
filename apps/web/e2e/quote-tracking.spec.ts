import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

const H = { 'x-requested-with': 'artlift' };

/**
 * Teklif takip (24.12.2026, docs/01 "Teklif takip"): menüden açılır; bütün türler tek tabloda; satırdaki durum seçiciyle
 * Hazırlanıyor → Gönderildi (elle), Gönderildi → Onaylandı / Reddedildi; reddedilen arşivde görünür; telefonda kart satırı;
 * teknisyen sayfayı açamaz.
 */

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

async function setup(page: Page) {
  const tag = Date.now().toString(36).slice(-5);
  const c = await mk(page, '/api/v1/customers', { name: `Takip ${tag} Sitesi` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: 'A Blok' });
  const e1 = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Sol', stopCount: 8, capacityKg: '630' });
  const e2 = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Sağ', stopCount: 10, capacityKg: '1000' });
  const line = (elevatorId?: string) => ({ name: 'Revizyon', unit: 'LUMP', quantity: '1', unitPrice: '1000', vatRate: '20', ...(elevatorId ? { elevatorId } : {}) });
  const quote = async (type: string, lines: object[], send: boolean) => {
    const q = await mk(page, '/api/v1/quotes', { type, customerId: c.id, buildingId: b.id, lines });
    if (send) await mk(page, `/api/v1/quotes/${q.id}/send`, {});
    return q as { id: string; displayNumber: string };
  };
  const rev = await quote('REVISION', [line(e1.id), line(e2.id)], true);
  const repair = await quote('REPAIR', [line()], true);
  const draft = await quote('INSTALLATION', [line(e1.id)], false);
  return { name: c.name as string, rev, repair, draft };
}

async function staffPage(owner: Page, browser: Browser, roleName: string) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const tel = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName: `Takip${Date.now().toString(36).slice(-4)}`, lastName: 'E2E', phone: tel, roleAssignments: [{ roleId: roles.find((r) => r.name === roleName)!.id }] });
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  await p.goto('/login');
  await p.getByLabel('Telefon numarası').fill(tel);
  await p.getByLabel('Şifre', { exact: true }).fill(created.tempPassword);
  await p.getByRole('button', { name: 'Giriş yap' }).click();
  await p.waitForURL(/change-password/);
  await p.getByLabel('Mevcut şifre').fill(created.tempPassword);
  await p.getByLabel('Yeni şifre', { exact: true }).fill('Personel2026');
  await p.getByLabel('Yeni şifre (tekrar)').fill('Personel2026');
  await p.getByRole('button', { name: /Şifreyi kaydet/ }).click();
  await p.waitForURL((u) => !u.pathname.startsWith('/change-password'));
  return { page: p, ctx };
}

test('masaüstü: menüden açılır; satırdan elle gönderildi, onaylandı, reddedildi; reddedilen arşivde', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginOwner(page);
  const s = await setup(page);
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Ana menü' });
  await nav.getByRole('button', { name: /^İdari işler/ }).click();
  await nav.getByRole('link', { name: 'Teklif takip' }).click();
  await expect(page).toHaveURL(/\/quotes$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Teklif takip' })).toBeVisible();
  await expect(nav.locator('a[aria-current=page]')).toHaveText('Teklif takip');

  const table = page.getByRole('table', { name: 'Teklif takip' });
  const row = (n: string) => table.getByRole('row').filter({ hasText: n });
  const tab = (name: string) => page.getByTestId('quote-filter-grid').getByRole('button', { name: new RegExp(`^${name}`) });

  // Hazırlanıyor: taslak; asansör özeti sütunlarda.
  await tab('Hazırlanıyor').click();
  await expect(tab('Hazırlanıyor')).toHaveAttribute('aria-pressed', 'true');
  await expect(row(s.draft.displayNumber)).toContainText(s.name);
  await expect(row(s.draft.displayNumber)).toContainText('Montaj');
  // Durum seçili değilken arama bütün durumlarda: üç teklif birden.
  await tab('Hazırlanıyor').click();
  await page.getByRole('searchbox', { name: /Teklif no, cari, bina, konu/ }).fill(s.name);
  await expect(page.getByText('Arama bütün durumlarda yapılıyor')).toBeVisible();
  await expect(table.getByTestId('tracking-row')).toHaveCount(3);
  await expect(page).toHaveURL(/q=/);
  const revRow = row(s.rev.displayNumber);
  // Tablo hiçbir genişlikte karttan taşmaz.
  for (const width of [1024, 1280, 1376, 1440, 1600]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await table.evaluate((el) => el.getBoundingClientRect().width - el.parentElement!.clientWidth), `${width}`).toBeLessThanOrEqual(0);
  }
  await expect(revRow.getByRole('cell').nth(3)).toHaveText('2');
  await expect(revRow.getByRole('cell').nth(4)).toHaveText('8/10');
  await expect(revRow.getByRole('cell').nth(5)).toHaveText('630/1000 kg');
  await expect(revRow).toContainText('₺');
  await page.getByRole('searchbox', { name: /Teklif no, cari, bina, konu/ }).fill('');
  await tab('Hazırlanıyor').click();

  // Hazırlanıyor → Gönderildi (elle): pencere mesaj gitmeyeceğini söyler.
  await row(s.draft.displayNumber).getByRole('button', { name: new RegExp(`${s.draft.displayNumber} durumu: Hazırlanıyor`) }).click();
  await expect(page.getByRole('menuitem', { name: /Müşteriye gönder/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /^Onaylandı/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: /Gönderildi olarak işaretle/ }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText('Müşteriye SMS, e-posta veya portal bildirimi gitmez.');
  await dlg.getByRole('button', { name: 'Gönderildi olarak işaretle' }).click();
  await expect(page.getByText(`${s.draft.displayNumber} gönderildi olarak işaretlendi`)).toBeVisible();
  await expect(row(s.draft.displayNumber)).toHaveCount(0);

  // Gönderildi → Onaylandı (ofisin müşteri adına kaydı).
  await tab('Gönderildi').click();
  await expect(row(s.draft.displayNumber)).toBeVisible();
  await row(s.rev.displayNumber).getByRole('button', { name: /durumu: Gönderildi/ }).click();
  await expect(page.getByRole('menuitem', { name: /Gönderildi olarak işaretle/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: /^Onaylandı/ }).click();
  const approve = page.getByRole('dialog', { name: 'Müşteri onayladı' });
  await approve.getByRole('radio', { name: 'Yazılı' }).click();
  await approve.getByRole('button', { name: 'Kararı kaydet' }).click();
  await expect(page.getByText('Onay kaydedildi')).toBeVisible();
  await expect(row(s.rev.displayNumber)).toHaveCount(0);

  // Gönderildi → Reddedildi: gerekçe zorunlu; sonra Reddedilenler arşivinde.
  await row(s.repair.displayNumber).getByRole('button', { name: /durumu: Gönderildi/ }).click();
  await page.getByRole('menuitem', { name: /^Reddedildi/ }).click();
  const reject = page.getByRole('dialog', { name: 'Müşteri reddetti' });
  await reject.getByRole('radio', { name: 'E-posta' }).click();
  const save = reject.getByRole('button', { name: 'Kararı kaydet' });
  await expect(save).toBeDisabled();
  await reject.getByLabel('Red gerekçesi').fill('Fiyat yüksek bulundu');
  await save.click();
  await expect(row(s.repair.displayNumber)).toHaveCount(0);
  await tab('Reddedildi').click();
  await expect(row(s.repair.displayNumber)).toContainText('Gerekçe: Fiyat yüksek bulundu');
  // Arşivde seçici yok, yalnız rozet.
  await expect(row(s.repair.displayNumber).getByRole('button', { name: /durumu/ })).toHaveCount(0);
  await expect(page).toHaveURL(/status=REJECTED/);

  // Eski adres aynı süzgeçle yeni sayfaya gider.
  await page.goto('/quotes/tracking?tab=rejected&type=REPAIR');
  await expect(page).toHaveURL((u) => u.pathname === '/quotes' && u.searchParams.get('status') === 'REJECTED' && u.searchParams.get('type') === 'REPAIR');

  // Satırdan ayrıntıya gidilir.
  await row(s.repair.displayNumber).getByRole('link', { name: s.name }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${s.repair.id}$`));
});

test('telefonda kart satırı ve büyük durum seçici; teknisyen sayfayı açamaz', async ({ page, browser }) => {
  await loginOwner(page);
  const s = await setup(page);
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() });
  const m = await ctx.newPage();
  try {
    await m.goto(`/quotes/tracking?tab=sent&q=${encodeURIComponent(s.name)}`);
    const card = m.getByTestId('tracking-card').filter({ hasText: s.rev.displayNumber });
    await expect(card).toContainText('2 asansör · 8/10 durak · 630/1000 kg');
    const picker = card.getByRole('button', { name: /durumu: Gönderildi/ });
    expect((await picker.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // Sayfa yana taşmaz.
    expect(await m.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  } finally {
    await ctx.close();
  }

  const tech = await staffPage(page, browser, 'Teknisyen');
  try {
    await tech.page.goto('/quotes');
    await expect(tech.page.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
    expect((await tech.page.request.get('/api/v1/quotes', { headers: H })).status()).toBe(403);
    expect((await tech.page.request.post(`/api/v1/quotes/${s.draft.id}/mark-sent`, { headers: H, data: {} })).status()).toBe(403);
  } finally {
    await tech.ctx.close();
  }
});
