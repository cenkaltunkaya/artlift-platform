import { expect, test, type Page } from '@playwright/test';
import { loginOwner, withOpenHours } from './helpers';

/** Denetim 24.12.2026 — ürün analisti maddeleri (urun-…). Kararlar: docs/01 "Ürün denetimi kararları". */
const H = { 'x-requested-with': 'artlift' };
const SHOTS = process.env.URUN_SHOTS;
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };

async function post(page: Page, url: string, data: object, status = 201) {
  const r = await page.request.post(`/api/v1${url}`, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(status);
  return r.json();
}
async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}
/** Taşma denetimi: sayfa yatayda kaymamalı. */
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
}

test('urun-01: sahada kullanılan parça ofisin kuyruğuna düşer; fiyat girilip borç yazılır', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const me = await (await page.request.get('/api/v1/me', { headers: H })).json();
  const c = await post(page, '/customers', { name: `E2E Saha Borç ${tag}` });
  const b = await post(page, '/buildings', { customerId: c.id, name: `E2E Saha Blok ${tag}`, managerName: 'Ali Veli', ...HERE });
  const e = await post(page, '/elevators', { buildingId: b.id, name: 'A asansörü' });
  const m = await post(page, '/materials', { name: `E2E Dedektör ${tag}`, unit: 'PIECE', salePrice: 1200, vatRate: 20 });
  const number = await withOpenHours(page, async () => {
    const f = await post(page, '/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor', assigneeId: me.user.id });
    await post(page, '/faults/arrive', { code: e.code, method: 'QR', location: HERE, faultId: f.id });
    const done = await page.request.post(`/api/v1/faults/${f.id}/complete`, {
      headers: H,
      multipart: { data: JSON.stringify({ completedAt: new Date().toISOString(), runState: 'WORKING', cause: 'ORDINARY', managerInformed: true, note: 'Değişti', parts: [{ materialId: m.id, name: m.name, quantity: 2 }] }) },
    });
    expect(done.status(), await done.text()).toBe(201);
    return (await done.json()).number as string;
  });

  // Onaylar kutusunda görünür
  await page.goto('/staff/approvals');
  const box = page.locator('#onay-fieldCharges');
  await expect(box.getByRole('heading', { name: /Sahadan faturalanacak/ })).toBeVisible();
  await shot(page, 'urun-01-onaylar');

  await page.goto('/account/pending?tab=fieldCharges');
  const row = page.getByTestId('field-charges').locator('li', { hasText: `E2E Saha Borç ${tag}` });
  await expect(row).toContainText(number);
  await expect(row).toContainText(`E2E Dedektör ${tag} × 2`);
  await noOverflow(page);
  await shot(page, 'urun-01-sonra');
  await row.getByRole('button', { name: 'Borç yaz' }).click();
  const dlg = page.getByRole('dialog');
  // Malzeme kartındaki satış fiyatı öneri olarak gelir; servis satırına fiyat girilir
  await expect(dlg.getByLabel(`E2E Dedektör ${tag} birim fiyatı`)).toHaveValue('1200');
  await dlg.getByLabel('Sözleşme dışı arıza servisi birim fiyatı').fill('500');
  await expect(dlg.getByText(/KDV hariç toplam:.*2\.900/)).toBeVisible();
  await shot(page, 'urun-01-borc-yaz');
  await dlg.getByRole('button', { name: 'Borç yaz' }).click();
  await expect(page.getByText('Borç yazıldı')).toBeVisible();
  await expect(row).toHaveCount(0);
  const bal = await (await page.request.get(`/api/v1/account/customers/${c.id}`, { headers: H })).json();
  expect(bal.balance).toBe('3480.00');
});

test('urun-04: malzeme fiyatları yüzdeyle topluca güncellenir (önizleme → onay)', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const cat = `E2E Zam ${tag}`;
  const a = await post(page, '/materials', { name: `E2E Kilit ${tag}`, category: cat, unit: 'PIECE', salePrice: 1000, purchasePrice: 600, vatRate: 20 });
  await post(page, '/materials', { name: `E2E Fiyatsız ${tag}`, category: cat, unit: 'PIECE' });
  await page.goto('/stock/materials');
  await page.getByRole('link', { name: 'Fiyat güncelle' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Fiyat güncelle' })).toBeVisible();
  await page.getByLabel('Kategori').selectOption(cat);
  await page.getByLabel('Oran (%)').fill('10');
  await page.getByRole('button', { name: 'Önizle' }).first().click();
  const pre = page.getByTestId('price-preview');
  await expect(pre).toContainText('1 kartın fiyatı değişecek');
  await expect(pre).toContainText('1000.00 → 1100.00');
  await noOverflow(page);
  await shot(page, 'urun-04-sonra');
  await pre.getByRole('button', { name: '1 kartı güncelle' }).click();
  await expect(page.getByText('1 kartın fiyatı güncellendi')).toBeVisible();
  const m = await (await page.request.get(`/api/v1/materials/${a.id}`, { headers: H })).json();
  expect(m.salePrice).toBe('1100.00');
  expect(m.purchasePrice).toBe('600.00');
});

test('urun-33: kayıtlı görünüm aynı listedeyken de uygulanır, Hızlı menüden açılır, yeni listelerde kaydedilir', async ({ page }) => {
  await loginOwner(page);
  test.setTimeout(60_000);
  const tag = Date.now().toString(36).slice(-5);
  const H = { 'x-requested-with': 'artlift' };
  const add = async (path: string, query: string, name: string) => {
    const r = await page.request.post('/api/v1/me/saved-views', { headers: H, data: { path, query, name } });
    expect(r.status(), await r.text()).toBeLessThan(300);
    return ((await r.json()) as { id: string; name: string }[]).find((v) => v.name === name)!.id;
  };
  const made = [await add('/faults', 'q=yokboyle', `Arıza ${tag}`), await add('/customers', 'status=PROSPECT', `Aday ${tag}`)];
  try {
    await page.goto('/faults');
    await page.getByTestId('saved-views').getByRole('link', { name: `Arıza ${tag}` }).click();
    // Eskiden adres değişiyor, liste süzülmüyordu.
    await expect(page.getByRole('searchbox').first()).toHaveValue('yokboyle');
    await page.getByRole('button', { name: 'Oluştur' }).first().click();
    await page.getByTestId('quick-saved-views').getByRole('link', { name: `Aday ${tag}` }).click();
    await expect(page).toHaveURL(/\/customers\?status=PROSPECT$/);
    await expect(page.getByLabel('Durum').first()).toHaveValue('PROSPECT');
    // Süzgeci adreste olmayan listeler: görevler ve denetimler.
    await page.goto('/tasks');
    await page.getByRole('tab', { name: /Gecik/ }).or(page.getByRole('button', { name: /Gecik/ })).first().click();
    await expect(page).toHaveURL(/status=overdue/);
    await page.getByTestId('saved-views-save').click();
    await page.getByRole('dialog').getByRole('textbox').fill(`Görev ${tag}`);
    await page.getByRole('dialog').getByRole('button', { name: 'Kaydet' }).click();
    await expect(page.getByTestId('saved-views').getByRole('link', { name: `Görev ${tag}` })).toBeVisible();
    await page.getByRole('button', { name: `Görev ${tag} görünümünü sil` }).click();
    await page.goto('/inspections?color=RED');
    await expect(page.getByTestId('saved-views-save')).toBeVisible();
    await expect(page).toHaveURL(/color=RED/);
  } finally {
    for (const id of made) await page.request.post(`/api/v1/me/saved-views/${id}/delete`, { headers: H, data: {} });
  }
});

test('urun-30: Personel tek listedir; son giriş aynı satırda, giriş/rol sekmesi kişinin menüsünden açılır', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  await page.goto('/staff');
  await expect(page.getByRole('heading', { level: 1, name: 'Personel', exact: true })).toBeVisible();
  // İki listeyi ayıran sekmeler yok; kişi buradan eklenir.
  await expect(page.getByRole('link', { name: 'Giriş ve rol', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Yeni personel' })).toBeVisible();
  await expect(page.getByTestId('staff-last-login').first()).toContainText(/Son giriş|Henüz giriş yapmadı/);
  // Tablo 1280 piksellik ekrana sığar: satır menüsü yana kaydırmadan görünür.
  expect(await page.getByTestId('staff-table').evaluate((t) => t.scrollWidth <= t.parentElement!.clientWidth)).toBe(true);
  await page.getByTestId('staff-table').getByRole('row').nth(1).getByRole('button').click();
  await page.getByRole('menuitem', { name: 'Giriş ve rol' }).click();
  await expect(page).toHaveURL(/\/staff\/[0-9a-f-]{36}\?tab=login$/);
  await expect(page.getByRole('tab', { name: 'Giriş ve rol' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('user-account')).toBeVisible();
  // Portal ve onay bekleyenler dahil bütün hesaplar ayrı sayfada; oradan Personel'e dönülür.
  await page.goto('/staff');
  await page.getByRole('link', { name: 'Tüm hesaplar' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tüm giriş hesapları' })).toBeVisible();
});
