import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/** Cari > Bina > Asansör: ekleme, konum, QR etiketi, arşivleme ve herkese açık QR sayfası. */
test('cari, bina ve asansör eklenir; QR etiketi hazırlanır; arşivlenen cari listeden kalkar', async ({ page, context }) => {
  const tag = String(Date.now()).slice(-6);
  const name = `E2E Sitesi ${tag}`;
  await loginOwner(page);

  await page.goto('/customers/new');
  await page.getByLabel('Firma / bina adı').fill(name);
  await page.getByLabel('Cari kodu').fill(`E2E-${tag}`);
  await page.getByLabel('Telefon').fill('0532 111 22 33');
  await page.getByRole('button', { name: 'Cariyi kaydet' }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

  // 26.12.2026 (Cenk): bina ayrıca açılmaz. Formdaki "Kaç asansör var?" (varsayılan 1) asansörü cariyle birlikte açar.
  const card = page.getByTestId('customer-elevators');
  await expect(card).toContainText('Asansör 1');
  await expect(page.getByText('1 asansör', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Binalar' })).toHaveCount(0);

  // Cari sayfasından iki asansör daha: adet seçilir, numara kaldığı yerden sürer.
  await card.getByRole('button', { name: 'Asansör ekle' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Artır' }).click();
  await dialog.getByRole('button', { name: '2 asansör ekle' }).click();
  await expect(card).toContainText('Asansör 3');
  await expect(card.getByText('Bilgisi eksik')).toHaveCount(3);

  // Konum ve yönetici arka plandaki bina kaydında durur; adı cari adıdır.
  await card.getByRole('link', { name: /Konum ve yönetici/ }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page).toHaveURL(/\/buildings\//);
  await page.goBack();

  await card.getByRole('link', { name: /Asansör 1/ }).click();
  await expect(page.getByText(/^AL-\d{5}$/).first()).toBeVisible();
  const code = (await page.getByText(/^AL-\d{5}$/).first().textContent())!.trim();

  await page.getByRole('button', { name: 'QR etiketi yazdır' }).click();
  await expect(page.getByRole('heading', { name: 'QR etiketleri' })).toBeVisible();
  await expect(page.locator('.label-cell', { hasText: code })).toBeVisible();

  // Asansör listesinde arama: Türkçe karaktersiz.
  await page.goto('/elevators');
  await page.getByRole('searchbox').fill(`e2e sitesi ${tag}`);
  await expect(page.getByRole('link', { name: 'Asansör 1' }).first()).toBeVisible();

  // Oturumsuz QR sayfası yalnızca firma bilgisini gösterir.
  const anon = await context.browser()!.newContext({ locale: 'tr-TR' });
  const p2 = await anon.newPage();
  await p2.goto(`/q/${code}`);
  await expect(p2.getByRole('heading', { name: `Asansör ${code}` })).toBeVisible();
  await expect(p2.getByText(name)).toHaveCount(0);
  await anon.close();

  // Arşivleme: cari, binası ve asansörüyle listeden kalkar; arşiv sekmesinde görünür.
  await page.goto('/customers');
  await page.getByRole('searchbox').fill(tag);
  await page.getByRole('link', { name }).first().click();
  await page.getByRole('button', { name: 'Arşivle' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Arşivle' }).click();
  await expect(page.getByText('Bu kayıt arşivde')).toBeVisible();
  await page.goto('/elevators');
  await page.getByRole('searchbox').fill(`e2e sitesi ${tag}`);
  await expect(page.getByText('Aramaya uyan asansör bulunamadı')).toBeVisible();
});

/** Kullanıcının yolu: ön doldurulan bina adı değiştirilmeden kaydedilir; Asansörler > Yeni'de bina cari adıyla bulunur. */
test('ön dolu bina hiç değiştirilmeden kaydedilir ve asansör ekranında aranınca bulunur', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  const name = `E2E Gençsa ${tag}`;
  await loginOwner(page);
  await page.goto('/customers/new');
  await page.getByLabel('Firma / bina adı').fill(name);
  // Asansör sayısı 0 bırakılırsa bina da açılmaz; bina "Blok ekle" ile elle açılabilir (eski yol çalışmaya devam eder).
  await page.getByRole('button', { name: 'Azalt' }).click();
  await expect(page.getByTestId('count-value')).toHaveText('0');
  await page.getByRole('button', { name: 'Cariyi kaydet' }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.getByText('Bu caride henüz asansör yok')).toBeVisible();

  await page.getByRole('link', { name: 'Blok ekle' }).click();
  await expect(page.getByLabel('Bina adı')).toHaveValue(name);
  await page.getByRole('button', { name: 'Binayı kaydet' }).click();
  await expect(page.getByRole('link', { name: 'Asansör ekle' })).toBeVisible();

  await page.goto('/elevators/new');
  await page.getByPlaceholder('Bina veya cari adı yazın…').fill('yok-boyle-bina-' + tag);
  await expect(page.getByText(/Bu aramaya uyan bina yok/)).toBeVisible();
  await page.getByPlaceholder('Bina veya cari adı yazın…').fill(`gencsa ${tag}`);
  await page.getByRole('button', { name: new RegExp(name) }).first().click();
  await page.getByLabel('Asansör adı').fill('B Blok');
  await page.getByRole('button', { name: 'Asansörü kaydet' }).click();
  await expect(page.getByText(/^AL-\d{5}$/).first()).toBeVisible();
});

/** Saha taraması 19.12 (hata 19): asansör kartı doğrudan açılınca / yenilenince atanmış teknisyen "Atanmadı" görünmez. */
test('asansör kartında atanmış teknisyen sayfa yenilenince de görünür', async ({ page }) => {
  const H = { 'x-requested-with': 'artlift' };
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const me = (await (await page.request.get('/api/v1/me', { headers: H })).json()) as { user: { id: string; firstName: string; lastName: string } };
  const mk = async (url: string, data: object) => (await page.request.post(url, { headers: H, data })).json();
  const c = await mk('/api/v1/customers', { name: `E2E Teknisyen Kartı ${tag}` });
  const b = await mk('/api/v1/buildings', { customerId: c.id, name: `E2E Kart Blok ${tag}` });
  const e = await mk('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu', maintenanceTechnicianId: me.user.id, faultTechnicianId: me.user.id });
  const name = `${me.user.firstName} ${me.user.lastName}`;
  await page.goto(`/elevators/${e.id}`);
  await page.reload();
  await page.getByTestId('elevator-edit').click();
  for (const label of ['Bakım teknisyeni', 'Arıza teknisyeni']) {
    // 19.12.2026: ortak teknisyen seçici (düğme + pencere); düğme kayıtlı kişinin adını gösterir.
    await expect(page.getByLabel(label, { exact: true })).toContainText(name);
  }
});
