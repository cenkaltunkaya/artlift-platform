import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * Aşama 14 — web tarafı (docs/01 "Aşama 14 kararları", mimari M.4–M.7): işlenemeyen saha kayıtları, hesap silme
 * (profil + herkese açık sayfa + ofis talepleri), Telefonlar listesi, "SMS gönderme" anahtarı, uygulama bağlantı
 * dosyaları ve web saha ekranındaki "uygulamayı kullanın" uyarısı. Yetki: teknisyen ofis ekranlarını göremez.
 */
const H = { 'x-requested-with': 'artlift' };
test.use({ actionTimeout: 15_000 });

/** 1×1 PNG (sunucu dosya imzasını denetler). */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

async function staffPage(owner: Page, browser: Browser, roleName: string, firstName: string, phoneViewport = false) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const role = roles.find((r) => r.name === roleName)!;
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName, lastName: 'E2E', phone, roleAssignments: [{ roleId: role.id }] });
  const ctx = await browser.newContext({ locale: 'tr-TR', ...(phoneViewport ? { viewport: { width: 390, height: 844 }, hasTouch: true } : {}) });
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
  return { page: p, ctx, id: (created.user?.id ?? created.id) as string, phone, password: 'Personel2026' };
}

/** Teknisyenin telefonunun gönderdiği "işlenemedi" kaydı (uygulamanın yaptığı istekle aynı). */
async function sendUnprocessed(p: Page, path: string, action = 'FAULT_COMPLETE') {
  const r = await p.request.post('/api/v1/field/unprocessed', {
    headers: H,
    multipart: {
      data: JSON.stringify({
        clientId: randomUUID(),
        action,
        method: 'POST',
        path,
        payload: { note: 'Kabin kapısı ayarlandı', managerInformed: true, items: [{ label: 'Fren', result: 'OK' }] },
        errorStatus: 409,
        errorCode: 'FAULT_NOT_ASSIGNED',
        occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
      }),
      files: { name: 'kayit.png', mimeType: 'image/png', buffer: PNG },
    },
  });
  expect(r.status(), await r.text()).toBe(201);
  return (await r.json()) as { id: string };
}

test('işlenemeyen saha kaydı: menü rozeti, ayrıntı, kayda bağlama ve gerekçeyle kapatma; teknisyen ofis ekranını göremez', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E İşlenemeyen Sitesi ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E İşlenemeyen Blok ${tag}` });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const fault = await mk(page, '/api/v1/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor' });

  const tech = await staffPage(page, browser, 'Teknisyen', `Saha${tag}`, true);
  const linkable = await sendUnprocessed(tech.page, `/faults/${fault.id}/complete`);
  const closable = await sendUnprocessed(tech.page, `/maintenance/${randomUUID()}/complete`, 'MAINTENANCE_COMPLETE');

  // Teknisyen: menüde yok, adresle açınca yetki uyarısı, API 403 (asıl kontrol sunucuda)
  await tech.page.goto('/field-unprocessed');
  await expect(tech.page.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
  await tech.page.goto(`/field-unprocessed/${linkable.id}`);
  await expect(tech.page.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
  expect((await tech.page.request.get('/api/v1/field/unprocessed', { headers: H })).status()).toBe(403);
  expect((await tech.page.request.post(`/api/v1/field/unprocessed/${linkable.id}/close`, { headers: H, data: { note: 'kendim kapatayım' } })).status()).toBe(403);
  await expect(tech.page.getByRole('link', { name: /İşlenemeyen saha kayıtları/ })).toHaveCount(0);

  // Ofis (yetkili): menüde ayrı madde yok (menü sadeleştirme 19.12); sayı rozetli Onaylar'dan açılır.
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Ana menü' });
  await expect(nav.getByRole('link', { name: /İşlenemeyen saha kayıtları/ })).toHaveCount(0);
  // 24.12.2026: Onaylar "İdari işler" grubunda (grup kapalı gelir).
  await nav.getByRole('button', { name: /^İdari işler/ }).click();
  const approvals = nav.getByRole('link', { name: /^Onaylar/ });
  await expect(approvals).toContainText(/\d+/);
  await approvals.click();
  await page.getByRole('main').getByRole('link', { name: 'İşlenemeyen saha kayıtları' }).click();
  await expect(nav.locator('a[aria-current=page]')).toHaveAttribute('href', '/staff/approvals');
  await expect(page.getByRole('heading', { level: 1, name: 'İşlenemeyen saha kayıtları' })).toBeVisible();
  await expect(page.getByTestId('unprocessed-open-count')).toHaveText(/^[1-9]\d*$/);

  // Ayrıntı: form okunur biçimde, fotoğraf, önerilen hedef (arıza)
  await page.goto(`/field-unprocessed/${linkable.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Arıza formu' })).toBeVisible();
  await expect(page.getByText('Kabin kapısı ayarlandı', { exact: true })).toBeVisible();
  await expect(page.getByText('Yönetici bilgilendirildi')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Fotoğraf 1' })).toBeVisible();
  await expect(page.getByText(`Saha${tag} E2E`).first()).toBeVisible();
  await page.getByRole('button', { name: 'Kayda bağla' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByLabel('Kayıt türü')).toHaveValue('FAULT');
  await expect(dlg.getByLabel('Kaydın sayfa adresi')).toHaveValue(fault.id);
  // Sayfa adresi yapıştırmak da olur
  await dlg.getByLabel('Kaydın sayfa adresi').fill(`http://localhost:3000/faults/${fault.id}`);
  await dlg.getByLabel('Not').fill('Ofis forma işledi');
  await dlg.getByRole('button', { name: 'Kayda bağla' }).click();
  await expect(page.getByText('Arıza kaydına bağlandı.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Kayda bağla' })).toHaveCount(0);

  // Kapatma: gerekçe en az 3 harf
  await page.goto(`/field-unprocessed/${closable.id}`);
  await expect(page.getByText('Belirlenemedi; bağlarken seçin.')).toBeVisible();
  await page.getByRole('button', { name: 'Kaydı kapat' }).click();
  const close = page.getByRole('dialog');
  await close.getByRole('textbox').fill('ab');
  await expect(close.getByRole('button', { name: 'Kaydı kapat' })).toBeDisabled();
  await close.getByRole('textbox').fill('Bakım revizyonda, gerek yok');
  await close.getByRole('button', { name: 'Kaydı kapat' }).click();
  await expect(page.getByText('Kayıt gerekçeyle kapatıldı.')).toBeVisible();

  // Liste: kapatılan sekmesinde görünür
  await page.goto('/field-unprocessed?status=CLOSED');
  await expect(page.getByRole('tab', { name: 'Kapatıldı' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator(`a[href="/field-unprocessed/${closable.id}"]`)).toBeVisible();
  await tech.ctx.close();
});

test('personel hesap silme talebi: profilden talep, ofiste sonuçlandırma; teknisyen talepler ekranını göremez', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const tech = await staffPage(page, browser, 'Teknisyen', `Silme${tag}`, true);
  const t = tech.page;

  await t.goto('/account-deletion-requests');
  await expect(t.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
  expect((await t.request.get('/api/v1/account-deletion-requests', { headers: H })).status()).toBe(403);

  await t.goto('/profile');
  await expect(t.getByText('Personel hesabı hemen silinmez; talebiniz firmaya iletilir.')).toBeVisible();
  await t.getByRole('button', { name: 'Silme talebi gönder' }).click();
  const dlg = t.getByRole('dialog');
  await expect(dlg.getByText('Çalışan kayıtları yasal saklama süreleri nedeniyle hemen silinmez.', { exact: false })).toBeVisible();
  await dlg.getByLabel('Şifreniz').fill('YanlisSifre1');
  await dlg.getByRole('button', { name: 'Talebi gönder' }).click();
  await expect(dlg.getByText('Mevcut şifre yanlış.')).toBeVisible();
  await dlg.getByLabel('Şifreniz').fill(tech.password);
  await dlg.getByRole('button', { name: 'Talebi gönder' }).click();
  await expect(t.getByText('Silme talebiniz alındı.', { exact: false })).toBeVisible();
  // Veri değişmez: kişi hâlâ girişli
  expect((await t.request.get('/api/v1/me', { headers: H })).status()).toBe(200);

  // Ofis: talepler ekranı Onaylar'ın içinden açılır (menü sadeleştirme 19.12).
  await page.goto('/staff/approvals');
  await page.getByRole('main').getByRole('link', { name: 'Hesap silme talepleri' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Hesap silme talepleri' })).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: `Silme${tag} E2E` });
  await expect(row).toContainText("Web'den");
  await row.getByRole('button', { name: 'Reddet' }).click();
  await page.getByRole('dialog').getByLabel('Not').fill('Aktif çalışan, görüşüldü');
  await page.getByRole('dialog').getByRole('button', { name: 'Reddet' }).click();
  await expect(page.getByText('Talep güncellendi')).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.getByRole('tab', { name: 'Reddedildi' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: `Silme${tag} E2E` })).toContainText('Aktif çalışan, görüşüldü');
  await tech.ctx.close();
});

test('bina yöneticisi hesabını siler: anonimleştirme, oturum kapanır, aynı şifreyle giriş olmaz', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Silinen Yönetici Sitesi ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Silinen Blok ${tag}` });
  await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const inv = await mk(page, '/api/v1/invite-codes', { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'building_manager' });
  const phone = randomPhone();
  const reg = await page.request.post('/api/v1/public/portal/register', {
    headers: H,
    data: { code: inv.code, firstName: 'Yönetici', lastName: `Sil${tag}`, phone, password: 'Yonetici2026', kvkk: true },
  });
  expect(reg.status(), await reg.text()).toBe(201);
  const list = await (await page.request.get(`/api/v1/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`, { headers: H })).json();
  expect((await page.request.post(`/api/v1/portal/approvals/${list[0].id}/approve`, { headers: H, data: {} })).status()).toBeLessThan(300);

  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 }, hasTouch: true });
  const m = await ctx.newPage();
  const login = async () => {
    await m.goto('/login');
    await m.getByLabel('Telefon numarası').fill(phone);
    await m.getByLabel('Şifre', { exact: true }).fill('Yonetici2026');
    await m.getByRole('button', { name: 'Giriş yap' }).click();
  };
  await login();
  await expect(m).toHaveURL(/\/portal$/, { timeout: 15_000 });

  await m.goto('/profile');
  await m.getByRole('button', { name: 'Hesabımı sil' }).click();
  const dlg = m.getByRole('dialog');
  await expect(dlg.getByRole('heading', { name: 'Hesabınız silinecek' })).toBeVisible();
  // Tek yönetici uyarısı
  await expect(dlg.getByText('Binanızın başka yöneticisi yok.', { exact: false })).toBeVisible();
  await dlg.getByLabel('Şifreniz').fill('Yonetici2026');
  const confirm = dlg.getByRole('button', { name: 'Hesabımı kalıcı olarak sil' });
  await expect(confirm).toBeDisabled();
  await dlg.getByLabel('Hesabımın kalıcı olarak silineceğini anladım').check();
  await confirm.click();
  await expect(m).toHaveURL(/\/hesap-silme\?deleted=1/);
  await expect(m.getByText('Hesabınız silindi ve tüm oturumlarınız kapatıldı.')).toBeVisible();
  expect((await m.request.get('/api/v1/me', { headers: H })).status()).toBe(401);

  await login();
  await expect(m.locator('form [role=alert]')).toBeVisible();
  await ctx.close();
});

test('herkese açık hesap silme sayfası ve uygulama bağlantı dosyaları oturumsuz açılır', async ({ browser }) => {
  const ctx = await browser.newContext({ locale: 'tr-TR' });
  const p = await ctx.newPage();
  await p.goto('/hesap-silme');
  await expect(p.getByRole('heading', { level: 1, name: 'Hesap silme' })).toBeVisible();
  await expect(p.getByRole('heading', { name: 'Ne silinir?' })).toBeVisible();
  await expect(p.getByRole('heading', { name: 'Ne saklanır?' })).toBeVisible();
  await expect(p.getByRole('link', { name: 'Giriş yap' })).toHaveAttribute('href', /next=%2Fhesap-silme/);
  expect(p.url()).not.toContain('/login');

  const aasa = await p.request.get('/.well-known/apple-app-site-association');
  expect(aasa.status()).toBe(200);
  expect(aasa.headers()['content-type']).toContain('application/json');
  const a = await aasa.json();
  expect(a.applinks.details[0].appIDs[0]).toMatch(/\.tr\.com\.artlift\.app$/);
  expect(a.applinks.details[0].components).toContainEqual({ '/': '/q/*' });

  const al = await p.request.get('/.well-known/assetlinks.json');
  expect(al.status()).toBe(200);
  const j = await al.json();
  expect(j[0].target.package_name).toBe('tr.com.artlift.app');
  expect(j[0].relation).toContain('delegate_permission/common.handle_all_urls');
  await ctx.close();
});

test('Telefonlar listesi bekleyen kaydı gösterir; saha ekranında "uygulamayı kullanın" uyarısı; SMS anahtarı kaydedilir', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const tech = await staffPage(page, browser, 'Teknisyen', `Telefon${tag}`, true);

  // Uygulamanın nabzı (cihaz kaydı): 3 kayıt telefonda bekliyor
  const put = await tech.page.request.put(`/api/v1/mobile/devices/${randomUUID()}`, {
    headers: H,
    data: { platform: 'ANDROID', appVersion: '1.0.0', pushStatus: 'NOT_ASKED', pendingCount: 3, oldestPendingAt: new Date(Date.now() - 13 * 3_600_000).toISOString() },
  });
  expect(put.status(), await put.text()).toBeLessThan(300);

  // Saha ekranı: uyarı görünür, kapatılınca gizlenir
  await tech.page.goto('/field');
  const notice = tech.page.getByTestId('use-app-notice');
  await expect(notice).toContainText('Acil bildirimler için uygulamayı kullanın');
  await notice.getByRole('button', { name: 'Kapat' }).click();
  await expect(notice).toHaveCount(0);
  await tech.page.reload();
  await expect(tech.page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(tech.page.getByTestId('use-app-notice')).toHaveCount(0);
  // Teknisyen Telefonlar listesini göremez
  await tech.page.goto('/users/phones');
  await expect(tech.page.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();

  await page.goto('/users');
  await page.getByRole('link', { name: 'Telefonlar' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Telefonlar' })).toBeVisible();
  const row = page.getByTestId(`phone-row-${tech.id}`);
  await expect(row).toContainText('Android');
  await expect(row).toContainText('Bildirim kapalı');
  await expect(row).toContainText('3 kayıt bekliyor');

  // Ayarlar > Mesaj ayarları: "SMS gönderme" anahtarı (varsayılan kapalı) ve yönetici sayısı
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Mesaj ayarları', exact: true }).click();
  const sw = page.getByRole('switch', { name: /Uygulamada bildirimi açık olana SMS gönderme/ });
  await expect(page.getByTestId('app-manager-count')).toBeVisible();
  const before = await sw.getAttribute('aria-checked');
  await sw.click();
  await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
  await expect(page.getByText('Mesaj ayarları kaydedildi')).toBeVisible();
  const saved = await (await page.request.get('/api/v1/settings/messaging', { headers: H })).json();
  expect(saved.skipSmsWhenPush).toBe(before !== 'true');
  // Eski hâline döndür (diğer testler varsayılanı bekler)
  await sw.click();
  await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
  await expect.poll(async () => (await (await page.request.get('/api/v1/settings/messaging', { headers: H })).json()).skipSmsWhenPush).toBe(before === 'true');
  await tech.ctx.close();
});
