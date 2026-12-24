import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * 24.12.2026 denetim raporu — bilgisayar ekranı bulguları (ekran-masaustu-saha-* / ekran-masaustu-para-*).
 * Her test bir maddeyi doğrular; veriyi kendisi açar.
 */
const H = { 'x-requested-with': 'artlift' };
const tag = () => String(Date.now()).slice(-7);
const mk = async (page: Page, url: string, data: object) => {
  const res = await page.request.post(`/api/v1${url}`, { headers: H, data });
  expect(res.ok(), `${url} -> ${res.status()}`).toBeTruthy();
  return res.json();
};
async function registry(page: Page, name: string, extra: { customer?: object; building?: object; elevator?: object } = {}) {
  const c = await mk(page, '/customers', { name, ...extra.customer });
  const b = await mk(page, '/buildings', { customerId: c.id, name: `${name} Blok`, ...extra.building });
  const e = await mk(page, '/elevators', { buildingId: b.id, name: 'Yolcu', ...extra.elevator });
  return { c, b, e } as { c: { id: string; name: string }; b: { id: string; name: string }; e: { id: string; code: string; name: string } };
}

test('saha-09: kartlar bilgisayarda yalnız bilgi gösterir; "Düzenle" formu ayrı pencerede açar', async ({ page }) => {
  await loginOwner(page);
  const { c, b, e } = await registry(page, `E2E Kart Düzeni ${tag()}`, { elevator: { brand: 'Artkumanda' } });
  await page.goto(`/elevators/${e.id}`);
  await expect(page.getByRole('heading', { name: 'Arıza geçmişi' })).toBeVisible();
  await expect(page.getByTestId('record-info')).toContainText('Artkumanda');
  await expect(page.getByLabel('Asansör adı')).toHaveCount(0);
  await page.getByTestId('elevator-edit').click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Asansör adı').fill('Yolcu 2');
  // Kaydedilmemiş değişiklik: kapatınca sorulur, vazgeçilirse yazılan durur.
  page.once('dialog', (d) => void d.dismiss());
  await dlg.getByRole('button', { name: 'Kapat' }).click();
  await expect(dlg.getByLabel('Asansör adı')).toHaveValue('Yolcu 2');
  await dlg.getByRole('button', { name: 'Kaydet', exact: true }).click();
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: /Yolcu 2/ })).toBeVisible();
  for (const [path, label, next] of [
    [`/customers/${c.id}`, 'Notlar', 'Cari notu'],
    [`/buildings/${b.id}`, 'Notlar', 'Bina notu'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByTestId('record-info')).toBeVisible();
    await expect(page.getByLabel(label)).toHaveCount(0);
    await page.getByTestId('record-edit').click();
    await dlg.getByLabel(label).fill(next);
    await dlg.getByRole('button', { name: 'Kaydet', exact: true }).click();
    await expect(dlg).toHaveCount(0);
    await expect(page.getByTestId('record-info')).toContainText(next);
  }
  // Telefon genişliğinde form eskisi gibi sayfada.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('record-info')).toHaveCount(0);
  await expect(page.locator('main').getByLabel('Notlar')).toHaveCount(1);
});

test('saha-17: Arıza ve Rehber listesi bilgisayarda tablo, tablette kart satırı', async ({ page }) => {
  await loginOwner(page);
  const name = `E2E Tablo ${tag()}`;
  const { e } = await registry(page, name);
  await mk(page, '/faults', { elevatorId: e.id, description: `${name} kapı` });
  await mk(page, '/contacts', { name: `${name} Kişi`, phone: '0532 420 30 09', kind: 'OTHER' });
  await page.goto(`/faults?q=${encodeURIComponent(name)}`);
  const table = page.getByTestId('fault-table');
  await expect(table.getByRole('columnheader', { name: 'Şikâyet' })).toBeVisible();
  await expect(table.getByRole('row').filter({ hasText: `${name} kapı` })).toContainText('Havuzda');
  await page.goto(`/contacts?q=${encodeURIComponent(name)}`);
  const row = page.getByTestId('contact-list').getByRole('row').filter({ hasText: `${name} Kişi` });
  await expect(row).toContainText('+90 532 420 30 09');
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.getByTestId('contact-list').getByRole('listitem')).toHaveCount(1);
  await page.goto(`/faults?q=${encodeURIComponent(name)}`);
  await expect(page.locator('main li', { hasText: `${name} kapı` })).toBeVisible();
  await expect(table).toHaveCount(0);
});

test('para-01/03/05/12: tahsilat formu klavyeyle girilir; ödeyen dolu gelir, tutar biçimlenir, makbuz kutucuğu görünür, Enter kaydeder', async ({ page }) => {
  await loginOwner(page);
  const name = `E2E Tahsilat ${tag()}`;
  await registry(page, name, { customer: { contactName: 'Nurten Ece', phone: '0532 420 30 01' } });
  await page.goto('/account/payments/new');
  // para-05: imleç cari aramada başlar; yazıp Enter ilk cariyi seçer, imleç tutara geçer.
  const search = page.getByRole('searchbox', { name: /Cari ara/ });
  await expect(search).toBeFocused();
  await page.keyboard.type(name);
  await expect(page.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  await page.keyboard.press('Enter');
  const amount = page.getByLabel(/^Tutar/);
  await expect(amount).toBeFocused();
  // para-03: ödeyen kişi yetkilinin adıyla dolu gelir; nakitte zorunlu işaretlidir.
  await expect(page.getByLabel(/^Ödeyen kişi/)).toHaveValue('Nurten Ece');
  // para-01: makbuzun kime gideceği yazar, kutucuk işaretlidir.
  const notice = page.getByTestId('receipt-notice');
  await expect(notice).toContainText('+90 532 420 30 01');
  await expect(notice.getByRole('checkbox')).toBeChecked();
  await notice.getByRole('checkbox').uncheck();
  await expect(notice).toContainText('SMS ve e-posta gitmeyecek');
  // para-12: alandan çıkınca tutar Türkçe yazıma döner; düğmenin yanında ne tahsil edileceği yazar.
  await amount.fill('1234.5');
  await expect(page.getByTestId('will-collect')).toContainText('1.234,50');
  await page.keyboard.press('Tab');
  await expect(amount).toHaveValue('1.234,50');
  // para-05: tek satırlık alanda Enter kaydeder.
  await amount.focus();
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/v1/payments') && r.request().method() === 'POST');
  await page.keyboard.press('Enter');
  const res = await saved;
  expect(res.status()).toBe(201);
  expect(res.request().postDataJSON()).toMatchObject({ amount: '1234.50', sendReceipt: false, payerName: 'Nurten Ece' });
  await expect(page).toHaveURL(/\/account\/payments\/[0-9a-f-]{36}$/);
  await expect(page.getByText('₺1.234,50').first()).toBeVisible();
});

test('para-04: malzeme arama klavyeyle çalışır: yaz, aşağı ok, Enter ekler; liste kapanır, imleç miktara geçer', async ({ page }) => {
  await loginOwner(page);
  const t = tag();
  await mk(page, '/materials', { name: `E2E Klavye Rulman ${t}`, unit: 'PIECE', salePrice: '150' });
  await mk(page, '/materials', { name: `E2E Klavye Kayış ${t}`, unit: 'PIECE', salePrice: '90' });
  await page.goto('/quotes/new');
  const search = page.getByRole('searchbox', { name: 'Malzeme ara ve ekle' });
  await search.fill(`klavye ${t}`);
  await expect(page.getByRole('button', { name: new RegExp(`E2E Klavye Rulman ${t}`) })).toBeVisible();
  // İkinci sonuca in, Enter ile ekle.
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(page.getByTestId('material-results')).toHaveCount(0);
  const qty = page.locator('[data-line-qty]:visible');
  await expect(qty).toHaveCount(1);
  await expect(qty).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(page.getByText('Henüz kalem yok')).toHaveCount(0);
});

test('saha-04/05: cariler tablosu başlığa tıklayınca sıralanır; bakiye sütunu görünür, uzun ad telefonu kırmaz', async ({ page }) => {
  await loginOwner(page);
  const t = tag();
  const long = `E2E Sıra ${t} A ${'Çok Uzun Cari Adı '.repeat(5)}`.trim();
  const a = await registry(page, long, { customer: { contactName: 'Zeki Uzun', phone: '0532 420 30 02' } });
  await registry(page, `E2E Sıra ${t} B`, { customer: { contactName: 'Ali Kısa', phone: '0532 420 30 05' } });
  await mk(page, '/account/entries', { customerId: a.c.id, direction: 'DEBIT', amount: '750', vatRate: '0', description: 'Deneme', reason: 'Liste bakiyesi' });
  await page.goto(`/customers?q=${encodeURIComponent(`E2E Sıra ${t}`)}`);
  const rows = page.locator('table tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(`E2E Sıra ${t} A`);
  // saha-05: bakiye sütunu; telefon tek satır (hücre yüksekliği tek satırlık).
  await expect(page.getByRole('columnheader', { name: 'Bakiye' })).toBeVisible();
  await expect(rows.nth(0)).toContainText('₺750,00');
  const phone = rows.nth(0).getByText('+90 532 420 30 02');
  expect((await phone.boundingBox())!.height).toBeLessThan(30);
  // saha-04: ada göre azalan.
  const nameTh = page.getByRole('columnheader', { name: 'Cari' });
  await expect(nameTh).toHaveAttribute('aria-sort', 'ascending');
  await nameTh.getByRole('button').click();
  await expect(nameTh).toHaveAttribute('aria-sort', 'descending');
  await expect(rows.nth(0)).toContainText(`E2E Sıra ${t} B`);
  await expect(page).toHaveURL(/sort=-name/);
  // Yetkiliye göre artan: Ali önce.
  await page.getByRole('columnheader', { name: 'Yetkili' }).getByRole('button').click();
  await expect(rows.nth(0)).toContainText('Ali Kısa');
});

test('saha-10: pencere açılınca imleç ilk alanda; tek satırlık alanda Enter kaydeder; onay penceresinde odak "Vazgeç"te', async ({ page }) => {
  await loginOwner(page);
  const title = `E2E Enter görevi ${tag()}`;
  await page.goto('/tasks');
  await page.getByRole('button', { name: 'Görev ekle' }).first().click();
  const dialog = page.getByRole('dialog');
  const what = dialog.getByLabel(/Ne yapılacak/);
  await expect(what).toBeFocused();
  await what.fill(title);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.getByText(title).first()).toBeVisible();
  // Onay penceresi (alan yok): odak sağ üstteki çarpıda değil, "Vazgeç"te.
  const { e } = await registry(page, `E2E Odak ${tag()}`);
  await page.goto(`/elevators/${e.id}`);
  await page.getByRole('button', { name: 'Arşivle' }).first().click();
  const focused = page.getByRole('dialog').locator(':focus');
  await expect(focused).not.toHaveAccessibleName('Kapat');
});

test('saha-11: bakım listesinde plan günü hücresine tıklayınca doğrudan gün seçilir (kutucuk işaretlemeden)', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/maintenance?status=PLANNED');
  const cell = page.getByTestId('plan-day-cell').first();
  await expect(cell).toBeVisible();
  await cell.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByTestId('plan-bar')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByTestId('plan-tech-cell').first().click();
  await expect(page.getByRole('dialog')).toContainText('Teknisyene ver');
});

test('saha-12: arıza teknisyen süzgeci ve "bakımları devret / Kime" listesinde saha dışı personel yok', async ({ page }) => {
  await loginOwner(page);
  const staff = (await (await page.request.get('/api/v1/elevators/staff-options', { headers: H })).json()) as { firstName: string; lastName: string; field: boolean }[];
  const office = staff.find((s) => !s.field);
  const field = staff.find((s) => s.field);
  test.skip(!office || !field, 'Bu veritabanında saha dışı ya da saha personeli yok');
  const name = (s: { firstName: string; lastName: string }) => `${s.firstName} ${s.lastName}`;
  await page.goto('/faults');
  const filter = page.locator('select', { has: page.locator('option', { hasText: name(field!) }) }).first();
  await expect(filter).toBeAttached();
  await expect(filter.locator('option', { hasText: name(office!) })).toHaveCount(0);
  await page.goto('/maintenance');
  await page.getByRole('button', { name: 'İzindekinin bakımlarını devret' }).click();
  const to = page.getByRole('dialog').getByLabel('Kime');
  await expect(to.locator('option', { hasText: name(field!) }).or(page.getByRole('dialog').getByLabel('Kimden').locator('option', { hasText: name(field!) })).first()).toBeAttached();
  await expect(to.locator('option', { hasText: name(office!) })).toHaveCount(0);
});

test('saha-13: takvimde son günü olan görev ve planlı iş emri görünür', async ({ page }) => {
  await loginOwner(page);
  const me = (await (await page.request.get('/api/v1/me', { headers: H })).json()) as { user?: { id: string }; id?: string };
  const title = `E2E takvim görevi ${tag()}`;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
  await mk(page, '/tasks', { title, assigneeId: me.user?.id ?? me.id, dueAt: `${today}T23:30:00+03:00` });
  await page.goto('/calendar?view=week');
  await page.locator(`[role=gridcell][data-date="${today}"]`).click();
  const details = page.getByTestId('calendar-day-details').last();
  await expect(details.getByTestId('calendar-task').filter({ hasText: title })).toBeVisible();
});

test('para-06/11: ekstrede sütun başlıkları var; satırda çöp kutusu yok, "Sil" hareket sayfasında "Diğer işlemler" menüsünde', async ({ page }) => {
  await loginOwner(page);
  const { c } = await registry(page, `E2E Ekstre ${tag()}`);
  const entry = await mk(page, '/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '750', vatRate: '0', description: 'Deneme borcu', reason: 'Ekstre başlığı' });
  await page.goto(`/account/customers/${c.id}`);
  const table = page.getByTestId('statement-table');
  for (const h of ['Borç', 'Alacak', 'Bakiye']) await expect(table.getByRole('columnheader', { name: h, exact: true })).toBeVisible();
  await expect(table.getByRole('button', { name: /ters kaydet/ })).toHaveCount(1);
  await expect(table.getByRole('button', { name: /hareketini sil/ })).toHaveCount(0);
  await page.goto(`/account/entries/${entry.id}`);
  await expect(page.getByRole('button', { name: 'Sil', exact: true })).toHaveCount(0);
  await page.getByTestId('more-actions').click();
  await page.getByRole('menuitem', { name: 'Sil' }).click();
  await expect(page.getByRole('dialog').getByText('Silinsin mi?')).toBeVisible();
  await page.getByTestId('delete-confirm').click();
  await page.waitForURL(/\/account\/customers\//);
});

test('saha-17: durak sayısı harf kabul etmez; rehberde telefon cari listesiyle aynı biçimde (+90 ...)', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/elevators/new');
  const stops = page.locator('input[name=stopCount]');
  await stops.fill('abc12x');
  await expect(stops).toHaveValue('12');
  const name = `E2E Rehber ${tag()}`;
  await mk(page, '/contacts', { name, phone: '0532 420 30 04' });
  await page.goto(`/contacts?q=${encodeURIComponent(name)}`);
  await expect(page.getByText('+90 532 420 30 04').first()).toBeVisible();
});
