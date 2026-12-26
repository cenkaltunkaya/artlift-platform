import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

const H = { 'x-requested-with': 'artlift' };

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

/**
 * Menü sadeleştirme (19.12.2026, Cenk onayı): grup adları ve sırası, yeni adlar, birleşen sayfaların sekmeleri, eski
 * adresler, Benim işlerim'deki saha bağlantıları, Ctrl+K'da eski adlar, ofis ve teknisyen telefon çekmecesi.
 * Hiçbir sayfa kaybolmaz: menüden kalkan sayfalar adresle ve aramayla açılır.
 */

/**
 * Katlanan grup başlıkları (Genel katlanmaz). 24.12.2026 Cenk: Saha işleri'nin üstünde "İdari işler"; Satış ve Raporlar
 * grupları buraya katıldı.
 */
const GROUPS = ['İdari işler', 'Saha işleri', 'Müşteriler', 'Finans', 'Stok', 'Personel', 'Ayarlar'];
/** Bütün grup başlıklarının sırası (katlanan düğmeler ve düz başlıklar birlikte). */
const ALL_GROUPS = ['Genel', ...GROUPS];
const groupTitles = (nav: ReturnType<Page['getByRole']>) => nav.locator('button[aria-expanded] > span:first-child, :scope > div > p');

async function staffPage(owner: Page, browser: Browser, roleName: string, firstName: string, phone = true) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const role = roles.find((r) => r.name === roleName)!;
  const tel = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName, lastName: 'E2E', phone: tel, roleAssignments: [{ roleId: role.id }] });
  const ctx = await browser.newContext({ locale: 'tr-TR', ...(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {}) });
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

test('yetkilinin menüsü: 8 grup, yeni adlar, saha kopyaları yok; saha listeleri Benim işlerim içinde', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Ana menü' });
  // Genel katlanmaz; diğer gruplar bu sırayla, kapalı gelir.
  await expect(groupTitles(nav)).toHaveText(ALL_GROUPS);
  await expect(nav.locator('button[aria-expanded] > span:first-child')).toHaveText(GROUPS);
  await expect(nav.locator('button[aria-expanded=true]')).toHaveCount(0);
  // Genel (katlanmaz): Ana sayfa → Aktif şantiyeler → Benim işlerim → Görevler → Çözüm ortakları → Bekleyen işlemler (24.12.2026).
  const general = nav.locator(':scope > div').first().getByRole('link');
  await expect(general).toHaveText(['Ana sayfa', 'Aktif şantiyeler', 'Benim işlerim', 'Görevler', 'Çözüm ortakları', 'Bekleyen işlemler']);
  await expect(nav.getByRole('link', { name: 'Bekleyen işlemler' })).toHaveAttribute('href', '/pending');
  await expect(nav.getByRole('link', { name: 'Aktif şantiyeler' })).toHaveAttribute('href', '/work-orders');
  await expect(nav.getByRole('link', { name: 'Görevler', exact: true })).toHaveAttribute('href', '/tasks');

  const items: Record<string, string[]> = {
    'İdari işler': ['Onaylar', 'Parça talepleri', 'Teklif takip', 'Teklifler', 'Sözleşmeler', 'Nöbet takvimi', 'Raporlar'],
    'Saha işleri': ['Arızalar', 'Dağıtım panosu', 'Bakım planı', 'Takvim', 'Denetim ve etiketler'],
    Müşteriler: ['Cariler', 'Rehber', 'Görüşmeler', 'Müşteri mesajları', 'Asansörler', 'Portal kullanıcıları', 'Duyurular'],
    Finans: ['Cari bakiyeleri', 'Tahsilatlar', 'Kasa ve bankalar', 'Çekler', 'Ay sonu'],
    Stok: ['Malzemeler', 'Satın alma', 'Depolar', 'Stok hareketleri', 'Stok sayımı'],
    Personel: ['Personel', 'İzin takvimi', 'Puantaj', 'Avans ve harcamalar', 'Demirbaş ve zimmet', 'Performans'],
    Ayarlar: ['Ayarlar', 'Mesaj geçmişi', 'İşlem geçmişi', 'Silinenler'],
  };
  for (const [group, names] of Object.entries(items)) {
    // Kapalı grup başlığında okunmamış sayısı rozeti olabilir (ör. Müşteriler: müşteri mesajları); ad onunla başlar.
    const head = nav.getByRole('button', { name: new RegExp(`^${group}(\\s|$)`) });
    await head.click();
    // Akordeon: aynı anda tek grup açık.
    await expect(nav.locator('button[aria-expanded=true]')).toHaveCount(1);
    const list = nav.locator(`#${await head.getAttribute('aria-controls')}`);
    // Maddenin yanında okunmamış sayısı olabilir ("Müşteri mesajları 3 açık kayıt").
    await expect(list.getByRole('link')).toHaveText(names.map((n) => new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d|$)`)));
    if (group === 'İdari işler') {
      // Raporlar'ın ilk sekmesi Yönetim paneli olduğu için madde oraya gider; Teklif takip yeni sayfa.
      await expect(list.getByRole('link', { name: 'Raporlar', exact: true })).toHaveAttribute('href', '/reports/dashboard');
      await expect(list.getByRole('link', { name: 'Teklif takip' })).toHaveAttribute('href', '/quotes/tracking');
    }
  }
  // Kaldırılan ve taşınan maddeler menüde yok.
  for (const gone of ['Arızalarım', 'Bakımlarım', 'Denetimlerim', 'Aracımdaki stok', 'İşlenemeyen saha kayıtları', 'Hesap silme talepleri', 'Roller ve yetkiler', 'Veri aktarımı', 'Açılış Fişi yükle', 'Yedekler', 'Veri temizliği', 'Yönetim paneli', 'Personel kartları', 'Borç yazılacaklar']) {
    await expect(nav.getByRole('link', { name: gone, exact: true })).toHaveCount(0);
  }
  // "İş emirleri" maddesi kalktı (aynı sayfa Genel'de "Aktif şantiyeler").
  await expect(nav.getByRole('link', { name: 'İş emirleri', exact: true })).toHaveCount(0);

  // Sahaya çıkınca: Benim işlerim → Saha işlerim.
  await nav.getByRole('link', { name: 'Benim işlerim' }).click();
  const field = page.getByRole('region', { name: 'Saha işlerim' });
  await expect(field.getByRole('link')).toHaveText([/Arızalarım/, /Bakımlarım/, /İş emirlerim/, /Denetimlerim/, /Aracımdaki stok/]);
  await field.getByRole('link', { name: /Arızalarım/ }).click();
  await expect(page).toHaveURL(/\/field\/faults$/);
  await expect(page.getByText('Bu sayfayı görme yetkiniz yok')).toHaveCount(0);
});

test('eski adresler açılır ve doğru madde ile sekme seçili gelir', async ({ page }) => {
  await loginOwner(page);
  const nav = page.getByRole('navigation', { name: 'Ana menü' });
  const cases: { path: string; item: string; tab?: [string, string] }[] = [
    { path: '/account/pending', item: 'Ay sonu', tab: ['Ay sonu', 'Borç yazılacaklar'] },
    { path: '/account/invoicing', item: 'Ay sonu', tab: ['Ay sonu', 'Faturalanacaklar / BAYT'] },
    // urun-30: tek personel listesi; /users sekme değil, Personel sayfasından açılan bütün hesaplar sayfası.
    { path: '/staff', item: 'Personel' },
    { path: '/users', item: 'Personel' },
    { path: '/staff/advances', item: 'Avans ve harcamalar', tab: ['Avans ve harcamalar', 'Avanslar'] },
    { path: '/staff/expenses', item: 'Avans ve harcamalar', tab: ['Avans ve harcamalar', 'Harcamalar'] },
    { path: '/reports/dashboard', item: 'Raporlar', tab: ['Raporlar', 'Yönetim paneli'] },
    { path: '/reports', item: 'Raporlar', tab: ['Raporlar', 'Raporlar'] },
    { path: '/contracts', item: 'Sözleşmeler', tab: ['Sözleşmeler', 'Sözleşmeler'] },
    { path: '/contracts/uncovered', item: 'Sözleşmeler', tab: ['Sözleşmeler', 'Sözleşmesiz asansörler'] },
    { path: '/roles', item: 'Ayarlar' },
    { path: '/import', item: 'Ayarlar' },
    { path: '/account/opening', item: 'Ayarlar' },
    { path: '/system/backups', item: 'Ayarlar' },
    { path: '/system/data-cleanup', item: 'Ayarlar' },
    { path: '/field-unprocessed', item: 'Onaylar' },
    { path: '/account-deletion-requests', item: 'Onaylar' },
    // 24.12.2026: Teklif takip kendi maddesiyle seçili (Teklifler değil); iş emirleri Genel'de Aktif şantiyeler.
    { path: '/quotes/tracking', item: 'Teklif takip' },
    { path: '/quotes', item: 'Teklifler' },
    { path: '/work-orders', item: 'Aktif şantiyeler' },
  ];
  for (const c of cases) {
    await page.goto(c.path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('Bu sayfayı görme yetkiniz yok')).toHaveCount(0);
    const current = nav.locator('a[aria-current=page]');
    await expect(current, c.path).toHaveCount(1);
    await expect(current, c.path).toHaveText(new RegExp(`^${c.item}`));
    // Bulunulan sayfanın grubu açık gelir (tek açık grup).
    await expect(nav.locator('button[aria-expanded=true]')).toHaveCount(c.item === 'Aktif şantiyeler' ? 0 : 1);
    if (c.tab) {
      const tabs = page.getByRole('main').getByRole('navigation', { name: c.tab[0], exact: true });
      await expect(tabs.locator('a[aria-current=page]'), c.path).toHaveText(c.tab[1]);
    }
  }
  // Sekmeler arasında geçiş adres değiştirir.
  await page.goto('/account/pending');
  await page.getByRole('main').getByRole('navigation', { name: 'Ay sonu' }).getByRole('link', { name: 'Faturalanacaklar / BAYT' }).click();
  await expect(page).toHaveURL(/\/account\/invoicing$/);
  // Ayarlar içindeki yönetim bölümü.
  await page.goto('/settings');
  const hub = page.getByRole('region', { name: 'Yönetim ve veri' });
  await expect(hub.getByRole('link')).toHaveText([/Roller ve yetkiler/, /Veri aktarımı/, /Açılış Fişi yükle/, /Yedekler/, /Veri temizliği/, /Sorunları tara/]);
});

test('Ctrl+K eski adlarla ve menüde olmayan sayfaları da bulur', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const search = async (text: string) => {
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Genel arama' }).fill(text);
    await expect(page.getByRole('listbox', { name: 'Arama sonuçları' })).toBeVisible();
  };
  await search('Arıza listesi');
  await page.getByRole('option', { name: /^Arızalar/ }).click();
  await expect(page).toHaveURL(/\/faults$/);
  await search('Firma ayarları');
  await expect(page.getByRole('option', { name: /^Ayarlar/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await search('Yedekler');
  await page.getByRole('option', { name: /^Yedekler/ }).click();
  await expect(page).toHaveURL(/\/system\/backups$/);
  await search('Arızalarım');
  await expect(page.getByRole('option', { name: /^Arızalarım/ })).toBeVisible();
  await page.keyboard.press('Escape');
  // 24.12.2026: Teklif takip ve eski adıyla Aktif şantiyeler.
  await search('Teklif takip');
  await page.getByRole('option', { name: /^Teklif takip/ }).click();
  await expect(page).toHaveURL(/\/quotes\/tracking$/);
  await search('İş emirleri');
  await page.getByRole('option', { name: /^Aktif şantiyeler/ }).click();
  await expect(page).toHaveURL(/\/work-orders$/);
});

test('ofis telefonda: menüde 8 bölüm, Harcamalar; Profilim, Bildirim tercihlerim ve Çıkış kişi menüsünde', async ({ page, browser }) => {
  await loginOwner(page);
  const office = await staffPage(page, browser, 'Ofis Personeli', `Menu${Date.now().toString(36).slice(-4)}`);
  const o = office.page;
  try {
    await o.goto('/');
    const tabs = o.getByRole('navigation', { name: 'Hızlı geçiş' });
    // Ar-Ge tur 8 (22.12): "İşlerim" sekmesinin adı "Benim işlerim" (sayfa başlığıyla aynı).
    await expect(tabs.getByRole('link')).toHaveText(['Ana sayfa', 'İşlerim', 'Teklifler']);
    await expect(tabs.getByRole('link', { name: 'Benim işlerim' })).toBeVisible(); // tam ad ekran okuyucuda kalır
    await tabs.getByRole('button', { name: 'Menü' }).click();
    const drawer = o.getByRole('dialog');
    const nav = drawer.getByRole('navigation', { name: 'Ana menü' });
    // 26.12.2026 Cenk: bölümler simgeli tek satır, Genel dahil hepsi kapalı gelir; satırda yalnız bölümün adı yazar.
    await expect(nav.locator('button[aria-expanded]')).toHaveText(ALL_GROUPS.map((g) => new RegExp(`^${g}`)));
    await expect(nav.locator('button[aria-expanded=true]')).toHaveCount(0);
    // Ar-Ge tur 10: ofis (arıza atama izni) dağıtım panosunu görür.
    await nav.getByRole('button', { name: 'Saha işleri', exact: true }).click();
    await expect(nav.getByRole('link', { name: 'Dağıtım panosu' })).toHaveAttribute('href', '/dispatch');
    await nav.getByRole('button', { name: 'Personel', exact: true }).click();
    await expect(nav.getByRole('link', { name: 'Harcamalar', exact: true })).toHaveAttribute('href', '/staff/expenses');
    await expect(nav.getByRole('link', { name: 'Avans ve harcamalar' })).toHaveCount(0);
    await nav.getByRole('button', { name: 'Ayarlar', exact: true }).click();
    await expect(nav.getByRole('link', { name: 'Mesaj geçmişi' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'İşlem geçmişi' })).toHaveCount(0);
    // Ayarlar içinden Roller ve yetkiler ve Açılış Fişi (ofiste veri aktarımı izni yok).
    await nav.getByRole('link', { name: 'Ayarlar', exact: true }).click();
    const hub = o.getByRole('region', { name: 'Yönetim ve veri' });
    await expect(hub.getByRole('link')).toHaveText([/Roller ve yetkiler/, /Açılış Fişi yükle/]);
    await o.getByTestId('user-menu').click();
    await expect(o.getByRole('menuitem', { name: 'Profilim' })).toBeVisible();
    await expect(o.getByRole('menuitem', { name: 'Bildirim tercihlerim' })).toBeVisible();
    await expect(o.getByRole('menuitem', { name: 'Çıkış' })).toBeVisible();
    await o.keyboard.press('Escape');
    // Çıkış menünün en sonunda da durur; önce yerinde sorar.
    await o.locator('[data-tabbar] button', { hasText: 'Menü' }).click();
    const phoneMenu = o.getByTestId('phone-menu');
    await phoneMenu.getByRole('button', { name: 'Çıkış yap' }).click();
    await expect(phoneMenu.getByText('Çıkış yapılsın mı?')).toBeVisible();
    await phoneMenu.getByRole('button', { name: 'Vazgeç' }).click();
    await expect(phoneMenu.getByText('Çıkış yapılsın mı?')).toBeHidden();
    await phoneMenu.getByRole('button', { name: 'Çıkış yap' }).click();
    await phoneMenu.getByRole('button', { name: 'Çıkış yap' }).click();
    await o.waitForURL(/\/login/);
  } finally {
    await office.ctx.close();
  }
});

test('teknisyen telefonda: başlıksız düz liste, QR okut ve İş emirlerim; Cariler ve Asansörler listesi açılmaz, asansör kartı açılır', async ({ page, browser }) => {
  await loginOwner(page);
  const tech = await staffPage(page, browser, 'Teknisyen', `Menu${Date.now().toString(36).slice(-4)}`);
  const t = tech.page;
  try {
    await t.goto('/');
    const tabs = t.getByRole('navigation', { name: 'Hızlı geçiş' });
    await tabs.getByRole('button', { name: 'Menü' }).click();
    const nav = t.getByRole('dialog').getByRole('navigation', { name: 'Ana menü' });
    await expect(nav.locator('button[aria-expanded]')).toHaveCount(0);
    await expect(nav.getByRole('link')).toHaveText([
      'Ana sayfa',
      'QR okut',
      'Arızalarım',
      'Bakımlarım',
      'İş emirlerim',
      'Denetimlerim',
      'Tahsilatlarım',
      'Aracımdaki stok',
      'Müşteri mesajları',
      'Nöbet takvimi',
      // 23.12.2026 Cenk: teknisyende de takvim (yalnız kendi bakım, denetim ve izinleri)
      'Takvim',
      'Benim işlerim',
      // Ar-Ge tur 11: yalnız kendisine atanan görevler
      'Görevler',
      // 24.12.2026 Cenk: çekim yokken telefonda kalan kayıtlar
      'Bekleyen işlemler',
    ]);
    await nav.getByRole('link', { name: 'QR okut' }).click();
    await expect(t).toHaveURL(/\/field\/scan$/);
    await expect(t.getByText('Bu sayfayı görme yetkiniz yok')).toHaveCount(0);
    // Ar-Ge tur 8 (22.12): cari ve asansör listeleri adresle de açılmaz (sunucu da aramasız listeyi vermez).
    // Ar-Ge tur 10: dağıtım panosu teknisyende menüde yok (yukarıdaki tam liste) ve adresle de açılmaz.
    for (const path of ['/customers', '/elevators', '/dispatch']) {
      await t.goto(path);
      await expect(t.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
    }
    // Asansör kartı (QR'dan gelince) açılır: teknisyenin bakımcısı olduğu asansör.
    const c = await mk(page, '/api/v1/customers', { name: `QR Cari ${Date.now()}` });
    const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: 'QR Blok' });
    const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'QR Asansör' });
    const techId = (await (await t.request.get('/api/v1/me', { headers: H })).json()).user.id;
    expect((await page.request.patch(`/api/v1/elevators/${e.id}`, { headers: H, data: { version: e.version, maintenanceTechnicianId: techId } })).ok()).toBe(true);
    await t.goto(`/elevators/${e.id}`);
    await expect(t.getByRole('heading', { level: 1, name: /QR Asansör/ })).toBeVisible();
    await expect(t.getByText('Bu sayfayı görme yetkiniz yok')).toHaveCount(0);
  } finally {
    await tech.ctx.close();
  }
});
