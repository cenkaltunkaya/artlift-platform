import { expect, test } from '@playwright/test';
import { loginOwner, randomPhone, resetOwnerLocale, withOpenHours } from './helpers';

test('giriş yapmamış kullanıcı giriş ekranına yönlenir', async ({ page }) => {
  await page.goto('/users');
  await expect(page).toHaveURL(/\/login\?next=%2Fusers/);
});

test('hatalı şifrede anlaşılır uyarı gösterilir', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Telefon numarası').fill('0555 000 11 22');
  await page.getByLabel('Şifre', { exact: true }).fill('yanlis');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page.locator('form [role=alert]')).toHaveText('Telefon numarası veya şifre hatalı.');
});

test('yetkili personel ekler, teknisyen yalnızca kendi ekranlarını görür', async ({ page, browser }) => {
  await loginOwner(page);
  const phone = randomPhone();
  await page.goto('/users/new');
  await page.getByLabel('Ad', { exact: true }).fill('Deneme');
  await page.getByLabel('Soyad').fill('Teknisyen');
  await page.getByLabel('Cep telefonu').fill(phone);
  await page.getByText('Teknisyen', { exact: true }).click();
  await page.getByRole('button', { name: 'Personeli ekle' }).click();
  const temp = (await page.locator('code').first().textContent())!.trim();
  expect(temp).toMatch(/^[A-Za-z2-9]{10}$/);
  await page.getByRole('button', { name: 'Tamam' }).click();
  await expect(page.getByRole('heading', { name: /Deneme Teknisyen/ })).toBeVisible();

  // Teknisyen girişi: geçici şifre → yeni şifre → yönetim menüsü görünmez.
  const tech = await (await browser.newContext()).newPage();
  await tech.goto('/login');
  await tech.getByLabel('Telefon numarası').fill(phone);
  await tech.getByLabel('Şifre', { exact: true }).fill(temp);
  await tech.getByRole('button', { name: 'Giriş yap' }).click();
  await tech.waitForURL(/change-password/);
  await tech.getByLabel('Mevcut şifre').fill(temp);
  await tech.getByLabel('Yeni şifre', { exact: true }).fill('Teknik1234');
  await tech.getByLabel('Yeni şifre (tekrar)').fill('Teknik1234');
  await tech.getByRole('button', { name: /Şifreyi kaydet/ }).click();
  await expect(tech.getByRole('heading', { name: /Deneme/ })).toBeVisible();
  await expect(tech.getByRole('link', { name: 'Personel' })).toHaveCount(0);
  await expect(tech.getByRole('link', { name: 'Roller ve yetkiler' })).toHaveCount(0);
  // Ana sayfa özet panelinde yetkisi olmayan birimin (teklif, sözleşme) sayısı görünmez.
  // Teknisyende "Dikkat isteyenler" yerine "Bugünkü işlerim" gelir (31. tur).
  await expect(tech.getByRole('heading', { name: 'Bugünkü işlerim' })).toBeVisible();
  await expect(tech.getByText('Cevap bekleyen teklif')).toHaveCount(0);
  await expect(tech.getByText('Aktif sözleşme')).toHaveCount(0);
  // Genel aramada teknisyen teklif sayfasını ve teklif kayıtlarını bulamaz; teklif listesi hiç sorgulanmaz.
  const quoteCalls: string[] = [];
  tech.on('request', (r) => r.url().includes('/api/v1/quotes') && quoteCalls.push(r.url()));
  await tech.keyboard.press('Control+k');
  await tech.getByRole('combobox', { name: 'Genel arama' }).fill('teklif');
  await expect(tech.getByRole('listbox', { name: 'Arama sonuçları' })).toBeVisible();
  await tech.waitForTimeout(800);
  await expect(tech.getByRole('group', { name: 'Teklifler' })).toHaveCount(0);
  await expect(tech.getByRole('option', { name: /^Teklifler/ })).toHaveCount(0);
  expect(quoteCalls).toHaveLength(0);
  await tech.keyboard.press('Escape');
  // Telefonda teknisyenin alt çubuğu saha işleridir; idari sekmeler (Teklifler, Onaylar) görünmez.
  await tech.setViewportSize({ width: 390, height: 844 });
  const techTabs = tech.getByRole('navigation', { name: 'Hızlı geçiş' });
  await expect(techTabs.getByRole('link', { name: 'Bakımlar' })).toBeVisible();
  await expect(techTabs.getByRole('link', { name: 'Arızalar' })).toHaveAttribute('href', '/field/faults');
  await expect(techTabs.getByRole('link', { name: 'Teklifler' })).toHaveCount(0);
  await expect(techTabs.getByRole('link', { name: 'Onaylar' })).toHaveCount(0);
  // Hızlı oluştur teknisyende yalnız saha işlerini gösterir; teklif ve cari çıkmaz.
  await techTabs.getByRole('button', { name: /Hızlı oluştur/ }).click();
  const sheet = tech.getByRole('dialog', { name: 'Hızlı oluştur' });
  await expect(sheet.getByRole('link', { name: 'İzin iste' })).toBeVisible();
  await expect(sheet.getByRole('link', { name: 'Cari ekle' })).toHaveCount(0);
  await expect(sheet.getByText('Teklif hazırla')).toHaveCount(0);
  // Teknisyen arıza listesini görmez ama arıza açabilir: form yetkisiz ekranına düşmez.
  await sheet.getByRole('link', { name: 'Arıza aç' }).click();
  await expect(tech).toHaveURL(/\/faults\/new$/);
  await expect(tech.getByText('Bu sayfayı görme yetkiniz yok')).toHaveCount(0);
  await tech.setViewportSize({ width: 1280, height: 800 });
  // Adresle açılan yetkisiz sayfada dönen boş ekran yerine açık uyarı görünür.
  await tech.goto('/settings');
  await expect(tech.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();

  // Yetkili pasife alınca teknisyenin oturumu düşer.
  await page.getByRole('button', { name: 'İşlemler' }).click();
  await page.getByRole('menuitem', { name: 'Pasife al' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Pasife al' }).click();
  await expect(page.getByText('Personel pasife alındı.')).toBeVisible();
  await tech.goto('/profile');
  await expect(tech).toHaveURL(/\/login/);
});

test('dil İngilizceye çevrilir; eski Arapça çerezi Türkçeye düşer', async ({ page, context, browser }) => {
  await loginOwner(page);
  // test-23: test yarıda düşse de ortak hesap İngilizce kalmasın.
  try {
    // Cenk 22.12.2026: dil seçimi üst çubukta da kişi menüsünde de yok; Ayarlar > Kişisel > Dil ve Profilim > Dil'de.
    await expect(page.getByRole('button', { name: 'Dil seçin' })).toHaveCount(0);
    await page.getByTestId('user-menu').click();
    await expect(page.getByRole('menuitemradio', { name: /Türkçe|English/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.goto('/settings');
    // Dil en altta, kapalı bölüm (Cenk 23.12.2026).
    await page.getByRole('button', { name: 'Dil', exact: true }).click();
    const group = page.getByRole('radiogroup', { name: 'Dil' });
    await expect(group.getByRole('radio', { name: 'Türkçe' })).toBeChecked();
    await group.locator('label', { hasText: 'English' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await page.goto('/profile');
    await page.getByRole('radiogroup', { name: 'Language' }).locator('label', { hasText: 'Türkçe' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Profilim' })).toBeVisible();
    await context.addCookies([{ name: 'locale', value: 'ar', url: page.url() }]);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  } finally {
    await resetOwnerLocale(browser);
  }
});

/**
 * Geniş ekranda içerik kenarlara yayılmaz, ortalanır: kayıt listeleri (Cariler, Arızalar...) 1920 px, diğer sayfalar
 * 1280 px, formlar 960 px (ekran-masaustu-saha-02).
 * Normal ekranda (1280) liste alanın tamamını kullanır.
 */
test('sayfa içeriği geniş ekranda ortalanır, normal ekranda alanı doldurur', async ({ page }) => {
  await loginOwner(page);
  const content = page.locator('main > div').first();
  const centered = async (max: number) => {
    const main = (await page.locator('main').boundingBox())!;
    const box = (await content.boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(max + 1);
    expect(box.width).toBeGreaterThan(max - 2);
    // Sol ve sağ boşluk eşit: içerik ortada.
    expect(Math.abs(box.x - main.x - (main.x + main.width - box.x - box.width))).toBeLessThan(4);
  };
  await page.setViewportSize({ width: 2560, height: 900 });
  await page.goto('/customers');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await centered(1920);
  await page.goto('/quotes');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await centered(1280);
  await page.goto('/customers/new');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await centered(960);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/customers');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // 256 px kenar menü + iki yanda 32 px boşluk dışında alan tamamen içeriğe ayrılır.
  expect((await content.boundingBox())!.width).toBeGreaterThan(1280 - 256 - 64 - 2);
});

/** Menü grupları akordeon gibi açılır kapanır (18.12 Cenk): biri açılınca diğeri kapanır; bulunulan sayfanın grubu açık gelir. */
test('menüde bir grup açılınca diğeri kapanır', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/customers');
  const nav = page.getByRole('navigation', { name: 'Ana menü' });
  const records = nav.getByRole('button', { name: 'Müşteriler' });
  const sales = nav.getByRole('button', { name: /^İdari işler/ });
  await expect(records).toHaveAttribute('aria-expanded', 'true');
  await expect(sales).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.getByRole('link', { name: 'Teklifler' })).toBeHidden();
  await sales.click();
  await expect(nav.getByRole('link', { name: 'Teklifler' })).toBeVisible();
  await expect(records).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.locator('button[aria-expanded=true]')).toHaveCount(1);
  await sales.click();
  await expect(nav.getByRole('link', { name: 'Teklifler' })).toBeHidden();
  // Sayfa yenilenince yalnız bulunulan sayfanın grubu açık gelir.
  await page.reload();
  await expect(records).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.locator('button[aria-expanded=true]')).toHaveCount(1);
});

/** Alt sayfada üst bağlantı da seçili görünmemeli; birleşen maddede (Ay sonu) her sekme aynı maddeyi seçer. */
test('menüde aynı anda yalnızca bir satır seçili görünür', async ({ page }) => {
  await loginOwner(page);
  const nav = page.getByRole('navigation', { name: 'Ana menü' });
  await page.goto('/stock/movements');
  await expect(nav.locator('a[aria-current=page]')).toHaveCount(1);
  await expect(nav.locator('a[aria-current=page]')).toHaveAttribute('href', '/stock/movements');
  await page.goto('/account/invoicing');
  await expect(nav.locator('a[aria-current=page]')).toHaveCount(1);
  await expect(nav.locator('a[aria-current=page]')).toHaveText('Ay sonu');
  await page.goto('/account/pending');
  await expect(nav.locator('a[aria-current=page]')).toHaveCount(1);
  await expect(nav.locator('a[aria-current=page]')).toHaveText('Ay sonu');
});

/** Özet kartları filtre düğmesi gibi çalışır: tıklanan kart seçili görünür, ikinci tıklamada seçim kalkar. */
test('sözleşme özet kartı tıklanınca listeyi süzer ve seçili görünür', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/contracts');
  const active = page.getByRole('button', { name: /Aktif/ }).first();
  await expect(active).toHaveAttribute('aria-pressed', 'false');
  await active.click();
  await expect(active).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('combobox', { name: 'Durum' })).toHaveValue('ACTIVE');
  await active.click();
  await expect(active).toHaveAttribute('aria-pressed', 'false');
});

test('ana sayfa özet paneli birimlerin sayılarını ve yaklaşan bitişleri gösterir', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/');
  // 19.12.2026: "Aktif sözleşme" kutusu kalktı, yerine "Geciken bakım" (bakım listesini "Gecikti" süzgeciyle açar).
  for (const label of ['Açık arıza', 'Bu ay yapılan bakım', 'Geciken bakım', 'Cevap bekleyen teklif']) {
    await expect(page.getByRole('link', { name: new RegExp(`\\d+(/\\d+)?\\s*${label}$`) })).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: 'Dikkat isteyenler' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bu ayın bakımları' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Yaklaşan bitişler' })).toBeVisible();
  await page.getByRole('link', { name: /\d+\s*Açık arıza$/ }).click();
  await expect(page).toHaveURL(/\/faults$/);
});

test('dikkat isteyenler süzgeçli açılır: mahsur satırı arıza listesini yalnız mahsur arızalarla açar', async ({ page }) => {
  await loginOwner(page);
  const H = { 'x-requested-with': 'artlift' };
  const tag = String(Date.now()).slice(-6);
  const mk = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), await r.text()).toBe(201);
    return r.json();
  };
  const c = await mk('/api/v1/customers', { name: `E2E Dikkat Sitesi ${tag}` });
  const b = await mk('/api/v1/buildings', { customerId: c.id, name: `E2E Dikkat Blok ${tag}` });
  const e = await mk('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  // Mesai dışında arıza havuza değil nöbetçiye gider; taze veritabanında (CI parçaları) havuz satırı hiç çıkmazdı.
  await withOpenHours(page, async () => {
    await mk('/api/v1/faults', { elevatorId: e.id, description: `E2E mahsur ${tag}`, trapped: true });
    await mk('/api/v1/faults', { elevatorId: e.id, description: `E2E sıradan ${tag}` });
  });

  await page.goto('/');
  await expect(page.getByRole('link', { name: /\d+\s*Geciken bakım$/ })).toHaveAttribute('href', '/maintenance?when=OVERDUE');
  await expect(page.getByRole('link', { name: /Havuzda bekleyen arıza/ })).toHaveAttribute('href', '/faults?status=OPEN');
  await page.getByRole('link', { name: /^İçeride mahsur kalma bildirimi\s*\d+$/ }).click();
  await expect(page).toHaveURL(/\/faults\?.*trapped=true/);
  await expect(page.getByRole('main').getByText(`E2E mahsur ${tag}`)).toBeVisible();
  // Süzgeç açık: sıradan arıza listede yok.
  await expect(page.getByRole('main').getByText(`E2E sıradan ${tag}`)).toHaveCount(0);
});

/** Genel arama: Ctrl+K ile açılır, kayıt ve sayfa bulur, Enter seçili sonucu açar. */
test('genel arama cariyi bulur ve Enter ile açar', async ({ page }) => {
  await loginOwner(page);
  const tag = String(Date.now()).slice(-6);
  const r = await page.request.post('/api/v1/customers', { headers: { 'x-requested-with': 'artlift' }, data: { name: `E2E Arama Sitesi ${tag}` } });
  expect(r.status()).toBe(201);
  const c = await r.json();
  await page.keyboard.press('Control+k');
  const box = page.getByRole('combobox', { name: 'Genel arama' });
  await expect(box).toBeFocused();
  await box.fill(`Arama Sitesi ${tag}`);
  const list = page.getByRole('listbox', { name: 'Arama sonuçları' });
  await expect(list.getByRole('option', { name: new RegExp(`E2E Arama Sitesi ${tag}`) })).toBeVisible();
  await box.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/customers/${c.id}$`));
  // Menü sayfaları da bulunur.
  await page.getByRole('button', { name: /iş emri ara/ }).click();
  await page.getByRole('combobox', { name: 'Genel arama' }).fill('teklif');
  await expect(page.getByRole('group', { name: 'Sayfalar' }).getByRole('option', { name: /Teklifler/ })).toBeVisible();
});

test('koyu tema cihaz ayarına uyar, menüden değiştirilir ve hatırlanır', async ({ browser }) => {
  const ctx = await browser.newContext({ colorScheme: 'dark' });
  const page = await ctx.newPage();
  await loginOwner(page);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'dark');

  await page.getByRole('button', { name: /Yetkili Kullanıcı/ }).click();
  await page.getByRole('menuitemradio', { name: 'Kapalı' }).click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'light');

  await page.getByRole('button', { name: /Yetkili Kullanıcı/ }).click();
  await page.getByRole('menuitemradio', { name: /Otomatik/ }).click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await ctx.close();
});

/** Cenk 25.12.2026: karanlık mod Ayarlar'da; Otomatik cihaz değişince kendiliğinden değişir, seçim hatırlanır. */
test('karanlık mod Ayarlar ve Profilim’den seçilir; Otomatik cihazı izler', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await loginOwner(page);
  const html = page.locator('html');
  const mode = page.getByRole('radiogroup', { name: 'Karanlık mod' });
  await page.goto('/settings');
  await expect(mode.getByRole('radio', { name: 'Otomatik' })).toBeChecked();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');

  await mode.locator('label', { hasText: 'Kapalı' }).click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  // Kişi menüsü aynı seçimi gösterir.
  await page.getByTestId('user-menu').click();
  await expect(page.getByRole('menuitemradio', { name: 'Kapalı' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');

  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/profile');
  await expect(mode.getByRole('radio', { name: 'Kapalı' })).toBeChecked();
  await mode.locator('label', { hasText: 'Açık' }).click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'dark');
});

/** Cenk 25.12.2026: ayar satırları telefonda aynı boyda ve kısa; açıklama yalnız açık satırda. */
test('ayar satırları telefonda tek tip ve kısa', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginOwner(page);
  await page.goto('/settings');
  await expect(page.getByRole('button', { name: 'Stok', exact: true })).toBeVisible();
  const rows = await page.locator('main section .divide-y > *:not(form), main section form > *').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)).filter(Boolean));
  expect(rows.length).toBeGreaterThan(20);
  for (const h of rows) expect(h).toBeLessThanOrEqual(50);
  const text = page.getByText('Teklif ve servis formlarının üst bilgisinde görünür.');
  await expect(text).toBeHidden();
  await page.getByRole('button', { name: 'Firma bilgileri', exact: true }).click();
  await expect(text).toBeVisible();
});

test('ayarlar bölümleri kapalı gelir, biri açılınca diğeri kapanır, #bağlantı ilgili bölümü açar', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/settings');
  const faults = page.getByRole('button', { name: 'Arıza ayarları', exact: true });
  const maint = page.getByRole('button', { name: 'Bakım ayarları', exact: true });
  await expect(faults).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: 'Arıza ayarlarını kaydet' })).toBeHidden();
  await faults.click();
  await expect(faults).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'Arıza ayarlarını kaydet' })).toBeVisible();
  await maint.click();
  await expect(maint).toHaveAttribute('aria-expanded', 'true');
  await expect(faults).toHaveAttribute('aria-expanded', 'false');
  await maint.click();
  await expect(maint).toHaveAttribute('aria-expanded', 'false');

  await page.goto('/settings#messaging');
  await page.reload();
  await expect(page.locator('#messaging').getByRole('button', { expanded: true })).toHaveCount(1);
});

/** Tasarım 27. tur: üst bantta "Ana sayfa" yok; sayfaya özel sayılar süzgeç olur ve süzgeç adreste kalır. */
test('arıza bandındaki sayılar listeyi süzer, süzgeç geri dönünce korunur', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/faults');
  const band = page.locator('section', { has: page.getByRole('heading', { level: 1, name: 'Arıza listesi' }) });
  await expect(band.getByRole('link', { name: 'Ana sayfa' })).toHaveCount(0);
  const trapped = band.getByRole('button', { name: /Mahsur kalma/ });
  await expect(trapped).toHaveAttribute('aria-pressed', 'false');
  await trapped.click();
  await expect(trapped).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/[?&]trapped=true/);
  await expect(page.getByRole('checkbox', { name: 'Mahsur kalma' })).toBeChecked();
  const pool = band.getByRole('button', { name: /Havuzda bekleyen/ });
  await pool.click();
  await expect(page).toHaveURL(/[?&]status=OPEN/);
  // Bir sayfaya gidip geri dönünce süzgeçler yerinde.
  await page.goto('/maintenance');
  await page.goBack();
  await expect(band.getByRole('button', { name: /Mahsur kalma/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(band.getByRole('button', { name: /Havuzda bekleyen/ })).toHaveAttribute('aria-pressed', 'true');
  await band.getByRole('button', { name: /Havuzda bekleyen/ }).click();
  await expect(page).not.toHaveURL(/status=/);
});

test('bakım bandı tamamlanma yüzdesini gösterir, durum sayısı listeyi süzer', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/maintenance');
  const band = page.locator('section', { has: page.getByRole('heading', { level: 1, name: 'Bakım listesi' }) });
  await expect(band.getByText('tamamlandı')).toBeVisible();
  const done = band.getByRole('button', { name: /Tamamlanan/ });
  await done.click();
  await expect(done).toHaveAttribute('aria-pressed', 'true');
  await expect(band.getByRole('button', { name: /Toplam/ })).toHaveAttribute('aria-pressed', 'false');
});
