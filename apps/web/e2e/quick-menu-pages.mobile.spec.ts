import { expect, test, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * Cenk 23.12: Hızlı menüye programdaki herhangi bir sayfa eklenir ("Sayfa ekle"): arama ile bulunur, + menüsünde
 * kendi ikonu ve adıyla görünür, dokununca sayfa açılır; yeniden yüklenince kalır; eklenen madde silinebilir. Telefon 390 px.
 */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
const H = { 'x-requested-with': 'artlift' };

async function openSheet(page: Page) {
  await page.getByRole('button', { name: 'Hızlı oluştur (Alt+N)' }).last().click();
  const sheet = page.getByTestId('quick-sheet');
  await expect(sheet).toBeVisible();
  return sheet;
}

test.beforeEach(async ({ page }) => {
  await loginOwner(page);
  expect((await page.request.put('/api/v1/me/quick-menu', { headers: H, data: { menu: null } })).status()).toBe(200);
});
test.afterEach(async ({ page }) => {
  await page.request.put('/api/v1/me/quick-menu', { headers: H, data: { menu: null } });
});

test('Sayfa ekle → "Çekler" ara → ekle → + menüsünde görünür, dokununca Çekler açılır; yeniden yüklenince kalır; silinir', async ({ page }) => {
  await page.goto('/settings/quick-menu');
  await page.getByTestId('quick-add-page').click();
  const dialog = page.getByRole('dialog', { name: 'Sayfa ekle' });
  await expect(dialog).toBeVisible();
  // Grup başlıklarıyla tüm program: Personel ve Finans grupları, "Yeni personel" eylemi listede.
  await expect(dialog.getByRole('group', { name: 'Finans' })).toBeVisible();
  await expect(dialog.getByRole('group', { name: 'Personel' }).getByRole('button', { name: /Yeni personel/ })).toBeVisible();

  await dialog.getByTestId('quick-page-search').fill('çek');
  const options = dialog.getByTestId('quick-page-option');
  await expect(options.filter({ hasText: 'Çekler' })).toHaveCount(1);
  await expect(options.filter({ hasText: 'Yeni personel' })).toHaveCount(0);
  await options.filter({ hasText: 'Çekler' }).click();
  await expect(dialog).toHaveCount(0);

  const row = page.getByTestId('quick-menu-list').getByTestId('quick-menu-item').filter({ hasText: 'Çekler' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Sayfa');
  await expect(page.getByRole('status').filter({ hasText: 'Kaydedildi' })).toBeVisible();

  // Aynı sayfa ikinci kez eklenemez.
  await page.getByTestId('quick-add-page').click();
  await page.getByTestId('quick-page-search').fill('çekler');
  await expect(page.getByTestId('quick-page-option').filter({ hasText: 'Çekler' })).toBeDisabled();
  await page.keyboard.press('Escape');

  // Yeniden yükleyince kalır (hesaba kayıtlı).
  await page.reload();
  await expect(page.getByTestId('quick-menu-list').getByTestId('quick-menu-item').filter({ hasText: 'Çekler' })).toBeVisible();

  const sheet = await openSheet(page);
  const link = sheet.getByRole('link', { name: 'Çekler' });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/account\/cheques$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Çek');

  // Ayarlardan silinince + menüsünden de kalkar.
  await page.goto('/settings/quick-menu');
  await page.getByRole('button', { name: 'Hızlı menüden çıkar: Çekler' }).click();
  await expect(page.getByTestId('quick-menu-list').getByTestId('quick-menu-item').filter({ hasText: 'Çekler' })).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Kaydedildi' })).toBeVisible();
  const again = await openSheet(page);
  await expect(again.getByRole('link', { name: 'Çekler' })).toHaveCount(0);
  // Sabit maddeler silinemez, yalnız kapatılır.
  await expect(page.getByRole('button', { name: /Hızlı menüden çıkar: Arıza aç/ })).toHaveCount(0);
});

test('izni olmayan sayfa seçicide çıkmaz; kayıtta olsa da + menüsünde gizlenir (teknisyen); müşteri sayfaları yok', async ({ page, browser }) => {
  const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const role = roles.find((r) => r.name === 'Teknisyen')!;
  const phone = randomPhone();
  const r = await page.request.post('/api/v1/users', { headers: H, data: { firstName: 'Hızlı', lastName: 'Teknisyen', phone, roleAssignments: [{ roleId: role.id }] } });
  expect(r.status(), await r.text()).toBeLessThan(300);
  const created = await r.json();
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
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

  // Kayıtta Çekler ve Takvim olsa da teknisyen yalnız izinli olanı (Takvim) görür.
  expect((await p.request.put('/api/v1/me/quick-menu', { headers: H, data: { menu: { sections: [{ id: 'main', items: [{ key: 'p:cheques' }, { key: 'p:calendar' }] }] } } })).status()).toBe(200);
  await p.goto('/settings/quick-menu');
  await expect(p.getByTestId('quick-menu-list').getByTestId('quick-menu-item').filter({ hasText: 'Takvim' })).toBeVisible();
  await expect(p.getByTestId('quick-menu-list').getByTestId('quick-menu-item').filter({ hasText: 'Çekler' })).toHaveCount(0);
  await p.getByRole('button', { name: 'Hızlı oluştur (Alt+N)' }).last().click();
  const sheet = p.getByTestId('quick-sheet');
  await expect(sheet.getByRole('link', { name: 'Takvim' })).toBeVisible();
  await expect(sheet.getByRole('link', { name: 'Çekler' })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Kapat' }).click();

  await p.getByTestId('quick-add-page').click();
  const dialog = p.getByRole('dialog', { name: 'Sayfa ekle' });
  await dialog.getByTestId('quick-page-search').fill('çek');
  await expect(dialog.getByTestId('quick-page-option').filter({ hasText: 'Çekler' })).toHaveCount(0);
  await dialog.getByTestId('quick-page-search').fill('');
  await expect(dialog.getByRole('group', { name: 'Ayarlar' }).getByTestId('quick-page-option').filter({ hasText: 'Roller' })).toHaveCount(0);
  await expect(dialog.getByTestId('quick-page-option').filter({ hasText: 'Yeni personel' })).toHaveCount(0);
  // İzin kalkınca bile kayıttaki madde silinmez (izin geri gelirse yerinde görünür): düzen kaydedilince korunur.
  await p.keyboard.press('Escape');
  await p.getByTestId('quick-menu-list').getByTestId('quick-menu-item').filter({ hasText: 'Takvim' }).getByRole('switch').click();
  await expect(p.getByRole('status').filter({ hasText: 'Kaydedildi' })).toBeVisible();
  const me = await (await p.request.get('/api/v1/me', { headers: H })).json();
  expect(me.user.quickMenu.sections[0].items.map((i: { key: string }) => i.key)).toContain('p:cheques');
  await ctx.close();

  // Yetkilide müşteri tarafı (portal) sayfaları seçicide yok; şirket tarafı "Portal kullanıcıları" var.
  await page.goto('/settings/quick-menu');
  await page.getByTestId('quick-add-page').click();
  await page.getByTestId('quick-page-search').fill('portal');
  const opts = page.getByTestId('quick-page-option');
  await expect(opts.filter({ hasText: 'Portal kullanıcıları' })).toHaveCount(1);
  await expect(opts.filter({ hasText: 'Binalarım' })).toHaveCount(0);
});
