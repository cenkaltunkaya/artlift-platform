import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { istanbulDay, loginOwner, randomPhone } from './helpers';

const H = { 'x-requested-with': 'artlift' };
test.use({ actionTimeout: 15_000 });

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

const tagOf = () => `a${randomUUID().replace(/-/g, '').slice(0, 9)}`;
const taxNo = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

/** Ofisin açtığı personel: geçici şifreyle girip yeni şifre belirler. */
async function staffPage(owner: Page, browser: Browser, roleName: string, firstName: string, lastName: string) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const role = roles.find((r) => r.name === roleName)!;
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName, lastName, phone, roleAssignments: [{ roleId: role.id }] });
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
  return { page: p, ctx, id: (created.user?.id ?? created.id) as string };
}

/** Ofis: elle borç → tahsilat (makbuz) → bakiye düşer. */
test('ofis tahsilat girer, makbuz oluşur, cari bakiyesi düşer', async ({ page }) => {
  test.setTimeout(120_000);
  const tag = tagOf();
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Cari Sitesi ${tag}` });
  // 1.000 TL + %20 KDV = 1.200 TL borç
  await mk(page, '/api/v1/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '1000', description: 'Denetim ücreti', reason: 'E2E deneme' });

  await page.goto(`/account/customers/${c.id}`);
  await expect(page.getByRole('heading', { level: 1, name: `E2E Cari Sitesi ${tag}` })).toBeVisible();
  await expect(page.getByText('Denetim ücreti')).toBeVisible();

  await page.getByRole('link', { name: 'Tahsilat gir' }).first().click();
  await expect(page.getByText(`E2E Cari Sitesi ${tag}`)).toBeVisible();
  await page.getByLabel('Tutar', { exact: true }).fill('500');
  await page.getByLabel('Ödeyen kişi').fill('Site Yöneticisi');
  await page.getByRole('button', { name: 'Tahsilatı kaydet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /MKB-\d{4}-\d{4}/ })).toBeVisible();
  const paymentId = page.url().split('/').pop()!;
  // Makbuz PDF'i
  const pdf = await page.request.get(`/api/v1/payments/${paymentId}/receipt.pdf`, { headers: H });
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()['content-type']).toContain('application/pdf');
  // Eşleştirme: en eski borç (elle borç satırı) kapandı.
  await expect(page.getByText('Denetim ücreti')).toBeVisible();

  // Bakiye: 1.200 − 500 = 700 TL borçlu
  await page.goto(`/customers/${c.id}`);
  await expect(page.getByRole('heading', { name: 'Cari hesap' })).toBeVisible();
  await expect(page.getByText('₺700,00', { exact: true }).first()).toBeVisible();

  // Bakiyesi olan cari arşivlenmez: "pasife al" önerilir.
  await page.getByRole('button', { name: 'Arşivle' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Arşivle' }).click();
  await expect(page.getByRole('dialog').getByText(/arşivlenemez/)).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Pasife al' }).click();
  await expect(page.getByText('Cari pasife alındı')).toBeVisible();
  await expect(page.getByText('Pasif', { exact: true }).first()).toBeVisible();
});

/** Açılış Fişi: küçük CSV → sütun eşleme → tarih → önizleme (kodla, vergi noyla, eşleşmeyen) → atla → onay. */
test('Açılış Fişi yükleme sihirbazı: eşleşen iki cariye fiş, eşleşmeyen satır listede', async ({ page }) => {
  test.setTimeout(120_000);
  const tag = tagOf();
  const code = `E2E${tag}`.toUpperCase();
  const tax = taxNo();
  await loginOwner(page);
  const c1 = await mk(page, '/api/v1/customers', { name: `E2E Açılış Kodlu ${tag}`, code });
  const c2 = await mk(page, '/api/v1/customers', { name: `E2E Açılış Vergili ${tag}`, taxNumber: tax });
  const csv = ['Cari Kodu;Unvan;Vergi No;Bakiye', `${code};BAYT Unvanı ${tag};;1.500,00`, `;Başka Unvan ${tag};${tax};(250,00)`, `YOK-${tag};Bilinmeyen Firma ${tag};;300`].join('\n');

  await page.goto('/account/opening');
  await expect(page.getByRole('heading', { level: 1, name: 'Açılış Fişi yükleme' })).toBeVisible();
  await page.getByLabel('Dosya seç veya buraya bırak').setInputFiles({ name: `bakiye-${tag}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  await page.waitForURL(/\/account\/opening\/[0-9a-f-]{36}$/);

  // Sütunlar: başlıklardan önerilir (veya son seçim hatırlanır); burada açıkça seçilir.
  await page.getByLabel('Cari kodu', { exact: true }).selectOption('cari kodu');
  await page.getByLabel('Vergi no / TCKN').selectOption('vergi no');
  await page.getByLabel('Unvan', { exact: true }).selectOption('unvan');
  await page.getByRole('radio', { name: /Tek bakiye sütunu/ }).check();
  await page.getByLabel('Bakiye', { exact: true }).selectOption('bakiye');
  await page.getByLabel('Açılış tarihi').fill(istanbulDay(40));
  await page.getByRole('button', { name: 'Önizle' }).click();

  await expect(page.getByRole('button', { name: /^2\s*Eşleşti/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^1\s*Eşleşmedi/ })).toBeVisible();
  const unmatched = page.locator('li', { hasText: `Bilinmeyen Firma ${tag}` });
  await expect(unmatched.getByText('Eşleşmedi')).toBeVisible();
  await unmatched.getByRole('button', { name: 'Atla' }).click();
  await expect(page.getByRole('button', { name: /^1\s*Atlandı/ })).toBeVisible();

  await page.getByRole('button', { name: 'Açılış Fişlerini yaz (2)' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Açılış Fişlerini yaz (2)' }).click();
  await expect(page.getByText('2 Açılış Fişi yazıldı, 0 cari zaten açılışlıydı.')).toBeVisible();

  // Ekstrenin ilk satırı Açılış Fişi; kodla eşleşen borçlu, vergi noyla eşleşen alacaklı.
  await page.goto(`/account/customers/${c1.id}`);
  await expect(page.getByText('Açılış Fişi (devir bakiyesi)')).toBeVisible();
  await expect(page.getByText(/1\.500,00/).first()).toBeVisible();
  await page.goto(`/account/customers/${c2.id}`);
  await expect(page.getByText(/250,00/).first()).toBeVisible();
  await expect(page.getByText('alacaklı').first()).toBeVisible();
});

/** Saha: teknisyen çekimsiz nakit tahsilat girer (kuyruk) → çekim gelince gönderilir → ofis "teslim aldım" der. */
test('teknisyen sahadan nakit tahsilat alır (çekimsiz), ofis teslim alır', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const tag = tagOf();
  await loginOwner(page);
  const tech = await staffPage(page, browser, 'Teknisyen', 'Tahsil', `Tek${tag}`);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Saha Cari ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Saha Blok ${tag}` });
  await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'A', maintenanceTechnicianId: tech.id });
  await mk(page, '/api/v1/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '2500', description: 'Tamirat', reason: 'E2E deneme' });

  const t = tech.page;
  // Teknisyen ofis cari ekranlarını menüde görmez.
  await expect(t.getByRole('link', { name: 'Cari bakiyeleri' })).toHaveCount(0);
  await t.goto('/field/payments');
  await expect(t.getByRole('heading', { level: 1, name: 'Tahsilatlarım' })).toBeVisible();
  await t.getByRole('link', { name: 'Tahsilat al' }).click();
  await t.getByLabel('Cari ara').fill(`Saha Cari ${tag}`);
  await t.getByRole('button', { name: new RegExp(`E2E Saha Cari ${tag}`) }).click();
  // Yalnızca toplam bakiye görünür (borç satırları yok).
  await expect(t.getByText('Toplam açık bakiye')).toBeVisible();
  await expect(t.getByText('₺3.000,00', { exact: true })).toBeVisible();
  await expect(t.getByText('Tamirat')).toHaveCount(0);

  await t.getByLabel('Alınan tutar').fill('2000');
  await t.getByLabel('Ödeyen kişinin adı').fill('Ahmet Yönetici');
  await tech.ctx.setOffline(true);
  await t.getByRole('button', { name: 'Tahsilatı kaydet' }).click();
  await expect(t.getByText('Kaydedildi, makbuz çekim gelince gönderilecek')).toBeVisible();
  await tech.ctx.setOffline(false);
  // 24.12.2026: çekim gelince panel kabuğu bekleyenleri kendiliğinden gönderir (hangi sayfada olursa olsun).
  await expect(t.getByText(/Bekleyen 1 işlem gönderildi|1 bekleyen tahsilat gönderildi/)).toBeVisible({ timeout: 20_000 });

  await t.goto('/field/payments');
  const row = t.locator('li', { hasText: `E2E Saha Cari ${tag}` });
  await expect(row.getByText(/MKB-\d{4}-\d{4}/)).toBeVisible();
  await expect(row.getByText('Üzerimde')).toBeVisible();

  // Ofis: personel kasasından teslim alır, merkez kasaya geçer.
  await page.goto('/account/cash');
  const staff = page.getByRole('group', { name: `Tahsil Tek${tag}` });
  await expect(staff.getByText('1 tahsilat teslim edilmedi')).toBeVisible();
  await staff.getByRole('button', { name: 'Teslim aldım' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByText(`E2E Saha Cari ${tag}`)).toBeVisible();
  await dlg.getByRole('button', { name: /teslim aldım$/ }).click();
  await expect(page.getByText(/1 tahsilat teslim alındı/)).toBeVisible();
  await expect(staff.getByText('1 tahsilat teslim edilmedi')).toHaveCount(0);

  await t.reload();
  await expect(t.locator('li', { hasText: `E2E Saha Cari ${tag}` }).getByText('Ofise teslim edildi')).toBeVisible();
  await tech.ctx.close();
});

/** Teknisyen ekstre ve bakiye listesi sayfalarını açamaz (arayüz uyarısı + sunucu 403). */
test('teknisyen cari ekstresine gidemez', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const tag = tagOf();
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Gizli Cari ${tag}` });
  const tech = await staffPage(page, browser, 'Teknisyen', 'Ekstre', `Tek${tag}`);
  await tech.page.goto(`/account/customers/${c.id}`);
  await expect(tech.page.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
  await expect(tech.page.getByText(`E2E Gizli Cari ${tag}`)).toHaveCount(0);
  const r = await tech.page.request.get(`/api/v1/account/customers/${c.id}/statement`, { headers: H });
  expect(r.status()).toBe(403);
  await tech.page.goto('/account');
  await expect(tech.page.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
  await tech.ctx.close();
});

/** Portal: bina yöneticisi (tek binalı cari) bakiyesini ve hareketlerini görür. */
test('bina yöneticisi portalda bakiyesini görür', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const tag = tagOf();
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Portal Cari ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Portal Hesap Blok ${tag}` });
  await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  await mk(page, '/api/v1/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '1000', description: 'Yıllık denetim ücreti', reason: 'E2E deneme' });

  const inv = await mk(page, '/api/v1/invite-codes', { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'building_manager' });
  const phone = randomPhone();
  const reg = await page.request.post('/api/v1/public/portal/register', { headers: H, data: { code: inv.code, firstName: 'Yönetici', lastName: `Y${tag}`, phone, password: 'Yonetici2026', kvkk: true } });
  expect(reg.status(), await reg.text()).toBe(201);
  const list = await (await page.request.get(`/api/v1/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`, { headers: H })).json();
  expect((await page.request.post(`/api/v1/portal/approvals/${list[0].id}/approve`, { headers: H, data: {} })).status()).toBeLessThan(300);
  const ctx = await browser.newContext({ locale: 'tr-TR' });
  const m = await ctx.newPage();
  await m.goto('/login');
  await m.getByLabel('Telefon numarası').fill(phone);
  await m.getByLabel('Şifre', { exact: true }).fill('Yonetici2026');
  await m.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(m).toHaveURL(/\/portal$/, { timeout: 15_000 });
  // Ana sayfada bakiye kartı
  await expect(m.getByText(`E2E Portal Cari ${tag} bakiyesi`)).toBeVisible();
  await m.getByRole('link', { name: 'Hesabım' }).first().click();
  await expect(m.getByRole('heading', { level: 1, name: 'Hesabım' })).toBeVisible();
  await expect(m.getByText(/1\.200,00/).first()).toBeVisible();
  await expect(m.getByText('Yıllık denetim ücreti')).toBeVisible();
  // İç gerekçe portala girmez.
  await expect(m.getByText('E2E deneme')).toHaveCount(0);
  await ctx.close();
});
