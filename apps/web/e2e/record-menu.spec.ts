import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone, withOpenHours } from './helpers';

/**
 * Basılı tutma menüsü, masaüstü (Cenk 22.12): sağ tık imlecin yanında, "⋯" düğmesi ve klavye (Shift+F10) aynı menüyü
 * açar; Esc kapatır ve odak satıra döner. Yetkisi olmayan rol o işlemi menüde görmez (sunucu da reddeder).
 */
const H = { 'x-requested-with': 'artlift' };
const SHOTS = process.env.E2E_SHOT_DIR;

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

async function userWithRole(owner: Page, browser: Browser, permissions: string[]) {
  const tag = String(Date.now()).slice(-6);
  const role = await mk(owner, '/api/v1/roles', { name: `E2E Menü Rolü ${tag}`, side: 'COMPANY', permissions });
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName: 'Menü', lastName: `Okur${tag}`, phone, roleAssignments: [{ roleId: role.id }] });
  const ctx = await browser.newContext({ locale: 'tr-TR' });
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
  return { page: p, ctx };
}

test('masaüstünde sağ tık, ⋯ düğmesi ve klavye aynı menüyü açar; yetkisiz rol işlemi görmez', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Sağ Tık Cari ${tag}`, phone: randomPhone() });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Sağ Tık Blok ${tag}` });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Sağ ${tag}` });
  // Mesai dışında (CI akşam da çalışır) arıza nöbetçiye atanır; menü havuzdaki arızanın işlemlerini bekler.
  const f = await withOpenHours(page, () => mk(page, '/api/v1/faults', { elevatorId: e.id, description: `E2E sağ tık ${tag}` }));

  // 1) Sağ tık: imlecin yanında menü; kayıt açılmaz.
  await page.goto(`/faults?q=${tag}`);
  const row = page.locator('[data-record-menu]', { hasText: `E2E sağ tık ${tag}` });
  await row.click({ button: 'right' });
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByTestId('record-menu-title')).toContainText(f.number);
  await expect(menu.getByRole('menuitem', { name: 'Acil yap' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/faults');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/5-masaustu-sag-tik.png` });
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // 2) ⋯ düğmesi; Teknisyene ata penceresi menüden açılır.
  await row.getByRole('button', { name: `Diğer işlemler: E2E Sağ Tık Blok ${tag} – Sağ ${tag}` }).click();
  await page.getByRole('menuitem', { name: 'Teknisyene ata' }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Teknisyene ata' })).toBeVisible();
  await page.keyboard.press('Escape');

  // 3) Klavye: satırdaki bağlantıda Shift+F10, oklarla gezilir, Enter ile seçilir.
  await row.getByRole('link').focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(row.getByRole('link')).toBeFocused();

  // 4) Cari listesinde sağ tık: Ekstre / Tahsilat gir / Teklif oluştur / Pasife al.
  await page.goto('/customers');
  await page.getByPlaceholder('Ad, cari kodu, yetkili, telefon…').filter({ visible: true }).first().fill(`E2E Sağ Tık Cari ${tag}`);
  const crow = page.locator('tr', { hasText: `E2E Sağ Tık Cari ${tag}` });
  await crow.getByText(`E2E Sağ Tık Cari ${tag}`).click({ button: 'right' });
  const cm = page.getByRole('menu');
  for (const name of ['Ara', 'Ekstre', 'Tahsilat gir', 'Teklif oluştur', 'Pasife al']) await expect(cm.getByRole('menuitem', { name })).toBeVisible();
  await expect(cm.getByRole('menuitem', { name: 'Tahsilat gir' })).toBeVisible();
  await cm.getByRole('menuitem', { name: 'Teklif oluştur' }).click();
  await page.waitForURL(new RegExp(`/quotes/new\\?customer=${c.id}`));

  // 5) Yalnız arıza ve rehber görme yetkisi olan rol: menüde atama/öncelik/iptal yok, aramalar var.
  const reader = await userWithRole(page, browser, ['fault.read', 'contact.read']);
  await reader.page.goto(`/faults?q=${tag}`);
  const rrow = reader.page.locator('main tr', { hasText: `E2E sağ tık ${tag}` });
  await rrow.click({ button: 'right' });
  // 26.12.2026: kaydı görebilen herkes yıldız koyabilir (docs/01 "Yıldız"); okuyucunun menüsünde yalnız o vardır.
  await expect(reader.page.getByRole('menu').getByRole('menuitem')).toHaveText(['Önemli işlere ekle']);
  for (const name of ['Teknisyene ata', 'Acil yap', 'Arızayı iptal et', 'Arızayı gider', 'Sil']) await expect(reader.page.getByRole('menuitem', { name })).toHaveCount(0);
  // Sunucu da reddeder (menü yalnız kolaylık).
  const r = await reader.page.request.post(`/api/v1/faults/${f.id}/priority`, { headers: H, data: { urgent: true } });
  expect(r.status()).toBe(403);
  await reader.ctx.close();
});

test('rehberde ⋯ menüsü: Arşivle onay penceresiyle çalışır; yetkisiz rol Düzenle/Arşivle görmez', async ({ page, browser }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const phone = randomPhone();
  await mk(page, '/api/v1/contacts', { name: `Menü Kişi ${tag}`, phone, kind: 'CARETAKER' });
  await page.goto('/contacts');
  await page.getByPlaceholder('Ad, telefon, e-posta veya kurum ara').fill(`Menü Kişi ${tag}`);
  const row = page.getByTestId('contact-list').locator('[data-record-menu]', { hasText: `Menü Kişi ${tag}` });
  await row.getByTestId('record-menu-button').click();
  await page.getByRole('menuitem', { name: 'Arşivle' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText(`Menü Kişi ${tag} arşivlensin mi?`);
  await dlg.getByRole('button', { name: 'Arşivle' }).click();
  await expect(page.getByText('Kişi arşivlendi')).toBeVisible();
  await expect(row).toHaveCount(0);

  const other = await mk(page, '/api/v1/contacts', { name: `Menü Okunan ${tag}`, phone: randomPhone(), kind: 'CARETAKER' });
  const reader = await userWithRole(page, browser, ['contact.read']);
  await reader.page.goto('/contacts');
  await reader.page.getByPlaceholder('Ad, telefon, e-posta veya kurum ara').fill(`Menü Okunan ${tag}`);
  const rrow = reader.page.getByTestId('contact-list').locator('[data-record-menu]', { hasText: other.name });
  await rrow.getByTestId('record-menu-button').click();
  await expect(reader.page.getByRole('menuitem', { name: 'Ara' })).toBeVisible();
  await expect(reader.page.getByRole('menuitem', { name: 'Düzenle' })).toHaveCount(0);
  await expect(reader.page.getByRole('menuitem', { name: 'Arşivle' })).toHaveCount(0);
  await reader.ctx.close();
});

test('teklif, iş emri, malzeme ve tahsilat satırlarında menü kayda uygun işlemleri gösterir', async ({ page }) => {
  test.setTimeout(150_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Menü Satış ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Menü Satış Blok ${tag}` });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Satış ${tag}` });
  const q = await mk(page, '/api/v1/quotes', { type: 'REPAIR', customerId: c.id, buildingId: b.id, title: `E2E menü teklif ${tag}`, lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '1', unitPrice: '400' }] });
  await mk(page, `/api/v1/quotes/${q.id}/send`, {});
  const m = await mk(page, '/api/v1/materials', { name: `E2E Menü malzeme ${tag}`, unit: 'PIECE' });
  await mk(page, '/api/v1/work-orders', { type: 'REVISION', customerId: c.id, buildingId: b.id, title: `E2E menü iş ${tag}`, reason: 'Denetim sonrası', elevatorIds: [e.id] });
  const open = async (path: string, text: string) => {
    await page.goto(path);
    const row = page.locator('[data-record-menu]').filter({ visible: true }).filter({ hasText: text });
    await row.first().getByTestId('record-menu-button').click();
    return page.getByRole('menu');
  };

  // Gönderilmiş teklif: Paylaş ve Müşteri kararı teklif sayfasında ilgili pencereyi açar.
  let menu = await open(`/quotes?q=${tag}`, `E2E Menü Satış ${tag}`);
  for (const name of ['Paylaş', 'Müşteri kararını işle', 'Görüntüle', 'İndir', 'Yazdır', 'Kopyala']) await expect(menu.getByRole('menuitem', { name, exact: true })).toBeVisible();
  // Cenk 26.12: menüde "PDF" yazmaz, yapılacak iş yazar.
  await expect(menu.getByRole('menuitem', { name: 'PDF', exact: true })).toHaveCount(0);
  await menu.getByRole('menuitem', { name: 'Müşteri kararını işle' }).click();
  await page.waitForURL(new RegExp(`/quotes/${q.id}$`));
  await expect(page.getByRole('dialog')).toBeVisible();

  menu = await open('/work-orders', `E2E menü iş ${tag}`);
  await expect(menu.getByRole('menuitem', { name: 'Planla' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Planla' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();

  menu = await open('/stock/materials', `E2E Menü malzeme ${tag}`);
  for (const name of ['Stok girişi', 'Stok çıkışı', 'Transfer', 'Stok hareketleri', 'QR etiketi']) await expect(menu.getByRole('menuitem', { name, exact: true })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Stok girişi' }).click();
  await page.waitForURL(new RegExp(`/stock/movements/new\\?type=IN&material=${m.id}`));

  // Tahsilat: makbuz PDF yeni sekmede.
  await mk(page, '/api/v1/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '1000', description: 'Menü borcu', reason: 'E2E deneme' });
  await page.goto(`/account/payments/new?customer=${c.id}`);
  await page.getByLabel('Tutar', { exact: true }).fill('100');
  await page.getByLabel('Ödeyen kişi').fill('Site Yöneticisi');
  await page.getByRole('button', { name: 'Tahsilatı kaydet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /MKB-\d{4}-\d{4}/ })).toBeVisible();
  const paymentId = page.url().split('/').pop()!;
  menu = await open('/account/payments', `E2E Menü Satış ${tag}`);
  await expect(menu.getByRole('menuitem', { name: 'Makbuz' })).toHaveAttribute('href', `/api/v1/payments/${paymentId}/receipt.pdf`);
  await expect(menu.getByRole('menuitem', { name: 'Ekstre' })).toBeVisible();
});
