import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

const H = { 'x-requested-with': 'artlift' };
test.use({ actionTimeout: 15_000 });

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

/** Yerel tarih "2026-12-05" (bugünden n gün önce/sonra, Türkiye saati). */
const isoDay = (offset = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offset * 86_400_000));

/** Ofisin açtığı personel: geçici şifreyle girip yeni şifre belirler. */
async function staffPage(owner: Page, browser: Browser, roleName: string, firstName: string) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const role = roles.find((r) => r.name === roleName)!;
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName, lastName: 'E2E', phone, roleAssignments: [{ roleId: role.id }] });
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

/** Bina yöneticisi: davet koduyla kayıt, ofis onayı, giriş. */
async function managerPage(owner: Page, browser: Browser, buildingId: string, tag: string) {
  const inv = await mk(owner, '/api/v1/invite-codes', { scopeType: 'BUILDING', scopeId: buildingId, roleKey: 'building_manager' });
  const phone = randomPhone();
  const reg = await owner.request.post('/api/v1/public/portal/register', {
    headers: H,
    data: { code: inv.code, firstName: 'Yönetici', lastName: `Y${tag}`, phone, password: 'Yonetici2026', kvkk: true },
  });
  expect(reg.status(), await reg.text()).toBe(201);
  const list = await (await owner.request.get(`/api/v1/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`, { headers: H })).json();
  expect((await owner.request.post(`/api/v1/portal/approvals/${list[0].id}/approve`, { headers: H, data: {} })).status()).toBeLessThan(300);
  const ctx = await browser.newContext({ locale: 'tr-TR' });
  const p = await ctx.newPage();
  await p.goto('/login');
  await p.getByLabel('Telefon numarası').fill(phone);
  await p.getByLabel('Şifre', { exact: true }).fill('Yonetici2026');
  await p.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(p).toHaveURL(/\/portal$/, { timeout: 15_000 });
  return { page: p, ctx };
}

test('aday müşteriye malzeme + serbest kalemli parça teklifi: toplamlar, gönderim, ofiste onay, müşteriye dönüştürme', async ({ page }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const material = `E2E Kapı kontağı ${tag}`;
  await mk(page, '/api/v1/materials', { name: material, unit: 'PIECE', salePrice: 150, vatRate: 20, purchasePrice: 100 });

  await page.goto('/quotes');
  await page.getByRole('link', { name: 'Yeni teklif' }).click();
  await page.getByRole('radio', { name: 'Yedek parça' }).click();

  // Aday müşteri: ad + telefon yeterli.
  await page.getByRole('button', { name: 'Aday müşteri' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Firma / kişi adı').fill(`E2E Aday Site ${tag}`);
  await dlg.getByLabel('Telefon').fill(randomPhone());
  // Aday için SMS varsayılan kapalıdır ve pencerede görünür.
  await expect(dlg.getByRole('checkbox', { name: 'SMS gönderilsin' })).not.toBeChecked();
  await dlg.getByRole('button', { name: 'Adayı kaydet' }).click();
  await expect(page.getByText(`E2E Aday Site ${tag}`)).toBeVisible();
  await expect(page.getByText('Aday', { exact: true }).first()).toBeVisible();

  // Malzeme kartından kalem (fiyat ve KDV karttan) + serbest kalem.
  await page.getByPlaceholder('Malzeme ara ve ekle').fill(material);
  await page.getByRole('button', { name: new RegExp(material) }).click();
  const line1 = page.getByRole('listitem', { name: /^Kalem 1:/ });
  await expect(line1.getByLabel('Birim fiyat')).toHaveValue('150,00');
  await line1.getByLabel('Miktar').fill('2');
  await page.getByRole('button', { name: 'Serbest kalem' }).click();
  const line2 = page.getByRole('listitem', { name: /^Kalem 2:/ });
  await line2.getByLabel('Kalem 2 adı').fill('Montaj hizmeti');
  // Türkçe yazımda nokta binlik ayracıdır: "1.500" bin beş yüzdür.
  await line2.getByLabel('Birim fiyat').fill('1.500');
  // 2 × 150 + 1500 = 1800 + %20 KDV = 2160
  await expect(page.getByTestId('grand-total')).toHaveText(/2\.160,00/);
  await line2.getByLabel('Birim fiyat').fill('400');
  // 2 × 150 + 400 = 700 + %20 KDV = 840
  await expect(page.getByTestId('grand-total')).toHaveText(/840,00/);
  // Maliyet boşken önizleme karttaki alış fiyatını kullanır (2 × 100), kayıttan sonra sunucu da aynısını hesaplar.
  await expect(page.locator('dl div').filter({ has: page.getByText('Maliyet', { exact: true }) }).getByText('200,00')).toBeVisible();
  // Yetkilide maliyet ve kâr iç bilgi olarak görünür (malzeme alış fiyatı 100).
  await expect(page.getByText('İç bilgi – müşteriye görünmez').first()).toBeVisible();

  await page.getByRole('button', { name: 'Gönder' }).click();
  // Ar-Ge tur 7: gönderimden önce onay penceresinde teklifin genel toplamı görünür (yanlış belge gitmesin).
  const ask = page.getByRole('dialog', { name: 'Teklif gönderilsin mi?' });
  await expect(ask.getByTestId('quote-amount')).toContainText('840,00');
  await ask.getByRole('button', { name: 'Gönder' }).click();
  const share = page.getByRole('dialog');
  await expect(share.getByRole('heading', { name: /TKL-\d{4}-\d{4} gönderildi/ })).toBeVisible();
  await expect(share.getByText('Aday cariye SMS gönderilmez')).toBeVisible();
  await expect(share.getByRole('link', { name: 'WhatsApp ile gönder' })).toHaveAttribute('href', /wa\.me/);
  await share.getByRole('button', { name: 'Kapat' }).click();
  await expect(page.getByRole('heading', { level: 1 }).getByText('Gönderildi')).toBeVisible();
  const quoteUrl = page.url();

  // Ofis, telefonla gelen onayı işler.
  await page.getByRole('button', { name: 'Müşteri kararını işle' }).click();
  const dec = page.getByRole('dialog');
  await dec.getByRole('radio', { name: 'Onayladı' }).click();
  await dec.getByRole('radio', { name: 'Telefon', exact: true }).click();
  // Ek istekler 1: telefonla onayda onay verenin adı ve sıfatı zorunlu.
  await expect(dec.getByRole('button', { name: 'Kararı kaydet' })).toBeDisabled();
  await dec.getByLabel('Adı soyadı').fill('Ayşe Demir');
  await dec.getByRole('radio', { name: 'Cari yetkilisi' }).click();
  await dec.getByLabel('Not (isteğe bağlı)').fill('Yönetici telefonda onayladı');
  await dec.getByRole('button', { name: 'Kararı kaydet' }).click();
  await expect(page.getByRole('heading', { level: 1 }).getByText('Onaylandı')).toBeVisible();
  await expect(page.getByText('Ofis işaretledi · Telefon').first()).toBeVisible();
  await expect(page.getByText('Yönetici telefonda onayladı')).toBeVisible();
  await expect(page.getByText('Ayşe Demir (Cari yetkilisi)')).toBeVisible();
  await expect(page.getByText(/Cari henüz aday/)).toBeVisible();

  // Listede "Onaylanan işler" görünümünde.
  await page.goto('/quotes?view=approved_work');
  await expect(page.getByText(`E2E Aday Site ${tag}`).first()).toBeVisible();

  // Müşteriye dönüştürme cari sayfasından.
  await page.goto(quoteUrl);
  await page.getByRole('link', { name: 'Cariyi aç' }).click();
  await expect(page.getByText(/Bu cari aday/)).toBeVisible();
  await page.getByRole('button', { name: 'Müşteriye dönüştür' }).first().click();
  // Dönüştürmede SMS ayarı görünür (aday hızlı eklenirken kapalı kalmıştı).
  await expect(page.getByRole('dialog').getByRole('checkbox', { name: /SMS gönderilsin/ })).not.toBeChecked();
  await page.getByRole('dialog').getByRole('button', { name: 'Müşteriye dönüştür' }).click();
  await expect(page.getByText('Cari artık müşteri')).toBeVisible();
  await expect(page.getByText(/Bu cari aday/)).toHaveCount(0);

  // Ar-Ge 19.12: onaylı parça teklifinin sıradaki adımı: arıza kaydı açılıp teknisyene verilir; işe dönüşmeyenlerden düşer.
  const customerId = page.url().split('/customers/')[1]!.split(/[?#]/)[0]!;
  const b = await mk(page, '/api/v1/buildings', { customerId, name: `E2E Aday Blok ${tag}` });
  await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `E2E Aday Asansör ${tag}` });
  await page.goto('/quotes?view=not_started');
  await expect(page.getByText(`E2E Aday Site ${tag}`).first()).toBeVisible();
  await page.goto(quoteUrl);
  await expect(page.getByText(/Sıradaki adım: parçayı sipariş ettiyseniz/)).toBeVisible();
  await page.getByRole('button', { name: 'İşi teknisyene ver' }).click();
  const sch = page.getByRole('dialog');
  await sch.getByLabel('Asansör').selectOption({ index: 1 });
  await sch.getByRole('button', { name: 'Arıza kaydını aç' }).click();
  await expect(page.getByText(/arıza kaydıyla yürüyor/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'İşi teknisyene ver' })).toHaveCount(0);
});

test('bakım teklifi → portalda yönetici onayı → sözleşme → fiyat değişikliği → yüzdeli yenileme teklifi', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const customer = `E2E Bakım Sitesi ${tag}`;
  const c = await mk(page, '/api/v1/customers', { name: customer, phone: randomPhone() });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Blok ${tag}`, managerName: 'Ceren', managerPhone: randomPhone() });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Yolcu ${tag}` });

  // En kısa yol: cari → asansör → fiyat → gönder.
  await page.goto('/quotes/new');
  await expect(page.getByRole('radio', { name: 'Bakım' })).toHaveAttribute('aria-checked', 'true');
  await page.getByLabel('Cari ara (ad, kod, telefon)').fill(customer);
  await page.getByRole('button', { name: new RegExp(customer) }).click();
  await page.getByRole('checkbox', { name: new RegExp(`Yolcu ${tag}`) }).check();
  const line = page.getByRole('listitem', { name: /^Kalem 1:/ });
  await line.getByLabel('Aylık ücret').fill('1500');
  await expect(page.getByTestId('grand-total')).toHaveText(/1\.800,00/);
  await page.getByRole('button', { name: 'Gönder' }).click();
  // Carinin SMS ayarı açık: gönderimden önce SMS'in gideceği (gizlenmiş) numara gösterilip onay istenir.
  const smsAsk = page.getByRole('dialog', { name: 'Teklif gönderilsin mi?' });
  await expect(smsAsk.getByText(/\+90 5\d\d \*\*\* \*\* \d\d/)).toBeVisible();
  await expect(smsAsk.getByTestId('quote-amount')).toContainText('1.800,00');
  await smsAsk.getByRole('button', { name: 'Gönder' }).click();
  await expect(page.getByRole('dialog').getByText('Bina yöneticisine portal bağlantılı SMS gönderildi.')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Kapat' }).click();
  const quoteUrl = page.url();
  const number = (await page.getByRole('heading', { level: 1 }).locator('.font-mono').textContent())!.trim();

  // Bina yöneticisi portaldan onaylar; maliyet/kâr görmez.
  const mgr = await managerPage(page, browser, b.id, tag);
  await expect(mgr.page.getByText(/Cevabınızı bekleyen 1 teklif var/)).toBeVisible();
  await mgr.page.getByRole('link', { name: 'Teklifler' }).first().click();
  await mgr.page.getByRole('link', { name: new RegExp(number) }).click();
  await expect(mgr.page.getByText(`Yolcu ${tag}`).first()).toBeVisible();
  await expect(mgr.page.getByText('1.800,00').first()).toBeVisible();
  await expect(mgr.page.getByText(/Maliyet|Kâr|İç bilgi/)).toHaveCount(0);
  await mgr.page.getByRole('button', { name: 'Onayla' }).click();
  await mgr.page.getByRole('dialog').getByRole('button', { name: 'Evet, onaylıyorum' }).click();
  await expect(mgr.page.getByText(/^Onaylandı \(/)).toBeVisible();
  await expect(mgr.page.getByRole('button', { name: 'Onayla' })).toHaveCount(0);
  await mgr.ctx.close();

  // Ofis sözleşmeye dönüştürür (başlangıç 10 gün önce).
  await page.goto(quoteUrl);
  await expect(page.getByText('Portaldan').first()).toBeVisible();
  await page.getByRole('button', { name: 'Sözleşmeye dönüştür' }).click();
  await page.getByRole('dialog').getByLabel('Sözleşme başlangıcı').fill(isoDay(-10));
  await page.getByRole('dialog').getByRole('button', { name: 'Sözleşmeyi oluştur' }).click();
  await expect(page).toHaveURL(/\/contracts\/[0-9a-f-]+$/);
  await expect(page.getByRole('heading', { level: 1 }).getByText('Aktif')).toBeVisible();
  await expect(page.getByText('1.500,00').first()).toBeVisible();
  const contractUrl = page.url();
  const contractNo = (await page.getByRole('heading', { level: 1 }).locator('.font-mono').textContent())!.trim();

  // Fiyat değişikliği: bugünden itibaren 1750; eski fiyat geçmişte kalır.
  await page.getByRole('button', { name: 'Fiyat değişikliği' }).click();
  const pd = page.getByRole('dialog');
  await pd.getByLabel(`Yolcu ${tag} yeni aylık ücret`).fill('1750');
  await pd.getByRole('button', { name: /[Ff]iyatı(nı)? kaydet/ }).click();
  await expect(page.getByText('Yeni fiyatlar kaydedildi')).toBeVisible();
  await expect(page.getByText('1.750,00').first()).toBeVisible();
  await page.getByRole('button', { name: /Fiyat geçmişi \(2\)/ }).click();
  await expect(page.getByText('İlk fiyat')).toBeVisible();

  // Asansör sayfasında aktif sözleşme ve güncel ücret.
  await page.goto(`/elevators/${e.id}`);
  await expect(page.getByText('Bakım sözleşmesi')).toBeVisible();
  await expect(page.getByRole('link', { name: contractNo })).toBeVisible();

  // Yenileme teklifi: %10 artışla (1750 → 1925).
  await page.goto('/contracts');
  await page.getByLabel('Sözleşme no veya cari…').fill(contractNo);
  await page.getByRole('checkbox', { name: `${contractNo} sözleşmesini seç` }).check();
  await page.getByRole('button', { name: 'Yenileme teklifi hazırla' }).click();
  await page.getByRole('dialog').getByLabel('Artış yüzdesi (%)').fill('10');
  await page.getByRole('dialog').getByRole('button', { name: 'Teklifleri hazırla' }).click();
  const res = page.getByRole('dialog', { name: 'Yenileme teklifleri' });
  await expect(res.getByText('Hazırlanan teklifler (1)')).toBeVisible();
  await res.getByRole('link', { name: /TKL-/ }).click();
  await expect(page.getByText(new RegExp(`${contractNo} sözleşmesinin yenileme teklifi`))).toBeVisible();
  await expect(page.getByRole('listitem', { name: /^Kalem 1:/ }).getByLabel('Aylık ücret')).toHaveValue('1.925,00');

  // Sözleşmede bağlı teklifler.
  await page.goto(contractUrl);
  await expect(page.getByText(/Yenileme ·/)).toBeVisible();
});

test('teknisyen teklif menüsünü görmez ve erişemez; maliyet yetkisi olmayan ofis kâr görmez', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Maliyet ${tag}` });
  const m = await mk(page, '/api/v1/materials', { name: `E2E Halat ${tag}`, unit: 'METER', salePrice: 50, vatRate: 20, purchasePrice: 30 });
  const q = await mk(page, '/api/v1/quotes', { type: 'PARTS', customerId: c.id, lines: [{ materialId: m.id, quantity: 10 }, { name: 'İşçilik', unit: 'HOUR', unitPrice: '300', laborCost: '100' }] });
  await page.goto(`/quotes/${q.id}`);
  await expect(page.getByText('İç bilgi – müşteriye görünmez').first()).toBeVisible();

  const tech = await staffPage(page, browser, 'Teknisyen', `Tek${tag}`);
  await expect(tech.page.getByRole('link', { name: 'Teklif takip' })).toHaveCount(0);
  await expect(tech.page.getByRole('link', { name: 'Sözleşmeler' })).toHaveCount(0);
  expect((await tech.page.request.get('/api/v1/quotes', { headers: H })).status()).toBe(403);
  expect((await tech.page.request.get(`/api/v1/quotes/${q.id}`, { headers: H })).status()).toBe(403);
  expect((await tech.page.request.get('/api/v1/contracts', { headers: H })).status()).toBe(403);
  await tech.ctx.close();

  const office = await staffPage(page, browser, 'Ofis Personeli', `Ofis${tag}`);
  // Menü grupları kapalı gelir; kullanıcı önce grubu açar.
  await office.page.getByRole('button', { name: /^İdari işler/ }).click();
  await office.page.getByRole('link', { name: 'Teklif takip' }).click();
  await expect(office.page.getByRole('heading', { level: 1, name: 'Teklif takip' })).toBeVisible();
  await office.page.goto(`/quotes/${q.id}`);
  await expect(office.page.getByTestId('grand-total')).toHaveText(/960,00/);
  await expect(office.page.getByText('İç bilgi – müşteriye görünmez')).toHaveCount(0);
  await expect(office.page.getByLabel('Birim maliyet')).toHaveCount(0);
  const body = await (await office.page.request.get(`/api/v1/quotes/${q.id}`, { headers: H })).text();
  expect(body).not.toMatch(/"(unitCost|laborCost|cost|profit|profitRate)"/);
  await office.ctx.close();
});

// Tasarım 29. tur: uzun teklif formu açılır-kapanır bölümlerle kısalır (Cenk 18.12, Derya).
test('teklif formu: kayıtlı taslakta bölümler özetle kapalı, kalem ayrıntısı ve maliyet anahtarı', async ({ page }) => {
  await loginOwner(page);
  const tag = Date.now().toString(36);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Katlanır Cari ${tag}` });
  const line = (name: string, unitPrice: string) => ({ name, quantity: '1', unit: 'PIECE', unitPrice, vatRate: '20', discountType: null, discountValue: null, description: null, materialId: null, elevatorId: null });
  const q = await mk(page, '/api/v1/quotes', {
    type: 'REPAIR', customerId: c.id, buildingId: null, elevatorIds: [], title: 'Kapı tamiri', note: '', terms: '', validityDays: 30, withholdingTenths: 0,
    discountType: null, discountValue: null, lines: [line('Kapı kilidi', '1000'), line('İşçilik', '500')], en81Items: [], customerTasks: [],
  });
  await page.goto(`/quotes/${q.id}`);
  const main = page.getByRole('button', { name: 'Teklif bilgileri' });
  await expect(main).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText(`E2E Katlanır Cari ${tag} · Tamirat · Kapı tamiri`)).toBeVisible();
  await expect(page.getByText('İndirim yok · Tevkifat yok · 30 gün geçerli')).toBeVisible();
  await expect(page.getByLabel('Genel indirim', { exact: true })).toBeHidden();
  await main.click();
  await expect(page.getByRole('radio', { name: 'Tamirat' })).toBeVisible();

  // Kalem tek satır: KDV ve maliyet ayrıntıda, maliyet anahtarla açılır ve hatırlanır.
  const l1 = page.getByRole('listitem', { name: /^Kalem 1:/ });
  await expect(l1.getByLabel('KDV %')).toHaveCount(0);
  await l1.getByRole('button', { name: /Kalem 1 ayrıntıları/ }).click();
  await expect(l1.getByLabel('KDV %')).toHaveValue('20');
  await expect(l1.getByLabel('Birim maliyet')).toHaveCount(0);
  await page.getByRole('switch', { name: 'Maliyetleri göster' }).click();
  await expect(l1.getByLabel('Birim maliyet')).toBeVisible();
  await l1.getByRole('button', { name: 'Kalemi çoğalt' }).click();
  await expect(page.getByRole('listitem', { name: /^Kalem 2: Kapı kilidi/ })).toBeVisible();
  // 1000 + 1000 + 500 = 2500 + %20 = 3000
  await expect(page.getByTestId('grand-total')).toHaveText(/3\.000,00/);
  await page.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByText(/kaydedildi/).first()).toBeVisible();
  await page.reload();
  await page.getByRole('listitem', { name: /^Kalem 1:/ }).getByRole('button', { name: /Kalem 1 ayrıntıları/ }).click();
  await expect(page.getByRole('switch', { name: 'Maliyetleri göster' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('listitem', { name: /^Kalem 1:/ }).getByLabel('Birim maliyet')).toBeVisible();
});
