import { expect, test, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * 20.12.2026 "Kullanıcı gözüyle bak" (docs/01 §3): yalnız kurucu, profil menüsünden rol ve kişi seçer; program o kişinin
 * menüsüyle salt okunur açılır, üstte turuncu bant; "Kendi hesabıma dön" ile geri. Başka yetkili seçeneği görmez.
 */
const H = { 'x-requested-with': 'artlift' };
const SHOTS = process.env.E2E_SHOT_DIR;

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

async function openViewAs(page: Page, role: string, name: string) {
  await page.getByTestId('user-menu').click();
  await page.getByRole('menuitem', { name: 'Kullanıcı gözüyle bak' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByText('Bu seçenek yalnız sizde görünür.', { exact: false })).toBeVisible();
  await dlg.getByRole('button', { name: new RegExp(`^${role}`) }).click();
  const search = dlg.getByLabel('İsimle ara');
  if (await search.isVisible()) await search.fill(name);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/1-kisi-secimi.png` });
  await dlg.getByRole('button', { name: new RegExp(name) }).click();
  await page.waitForURL((u) => u.pathname === '/' || u.pathname.startsWith('/portal'));
}

test('kurucu teknisyen ve bina yöneticisi gözüyle salt okunur bakar, kendi hesabına döner', async ({ page }) => {
  test.setTimeout(150_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const tech = await mk(page, '/api/v1/users', { firstName: 'Gözle', lastName: `Teknisyen${tag}`, phone: randomPhone(), roleAssignments: [{ roleId: roles.find((r) => r.name === 'Teknisyen')!.id }] });
  const c = await mk(page, '/api/v1/customers', { name: `E2E Gözle Cari ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Gözle Blok ${tag}` });
  await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const inv = await mk(page, '/api/v1/invite-codes', { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'building_manager' });
  const mPhone = randomPhone();
  await mk(page, '/api/v1/public/portal/register', { code: inv.code, firstName: 'Gözle', lastName: `Yönetici${tag}`, phone: mPhone, password: 'Yonetici2026', kvkk: true });
  const list = await (await page.request.get(`/api/v1/customer-users?q=${mPhone.replace(/\D/g, '').slice(-7)}`, { headers: H })).json();
  await mk(page, `/api/v1/portal/approvals/${list[0].id}/approve`, {});

  // 1) Teknisyen gözüyle: bant, teknisyen menüsü, ofis sayfası kapalı, kayıt yapılamaz.
  await page.goto('/');
  await openViewAs(page, 'Teknisyen', `Teknisyen${tag}`);
  const banner = page.getByTestId('view-as-banner');
  await expect(banner).toContainText(`Gözle Teknisyen${tag} (Teknisyen) gözüyle bakıyorsunuz`);
  await expect(banner).toContainText('Bu kişinin gözüyle bakıyorsunuz');
  await expect(banner).toContainText('Salt okunur');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/2-teknisyen-ana-sayfa.png` });
  await page.goto('/staff');
  await expect(page.getByText('Bu sayfayı görme yetkiniz yok').first()).toBeVisible();
  await expect(banner).toBeVisible();
  await page.goto('/profile');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const first = page.getByLabel('Ad', { exact: true });
  await first.fill('Değişmesin');
  await page.getByRole('button', { name: /Kaydet/ }).first().click();
  await expect(page.getByText('Kullanıcı gözüyle bakarken değişiklik yapılamaz', { exact: false }).first()).toBeVisible();
  // Kişinin adı değişmedi.
  const after = await (await page.request.get(`/api/v1/me`, { headers: H })).json();
  expect(after.user.firstName).toBe('Gözle');
  expect(after.viewAs.realUser).toBeTruthy();

  await banner.getByRole('button', { name: 'Kendi hesabıma dön' }).click();
  await page.waitForURL((u) => u.pathname === '/');
  await expect(page.getByTestId('view-as-banner')).toHaveCount(0);
  expect((await (await page.request.get('/api/v1/me', { headers: H })).json()).viewAs).toBeNull();

  // 2) Bina yöneticisi gözüyle: portal açılır.
  await openViewAs(page, 'Bina Yöneticisi', `Yönetici${tag}`);
  await expect(page).toHaveURL(/\/portal/);
  await expect(page.getByTestId('view-as-banner')).toContainText(`Gözle Yönetici${tag} (Bina Yöneticisi)`);
  await expect(page.getByText(`E2E Gözle Blok ${tag}`).first()).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/3-bina-yoneticisi-portal.png` });
  await page.getByTestId('view-as-banner').getByRole('button', { name: 'Kendi hesabıma dön' }).click();
  await page.waitForURL((u) => u.pathname === '/');
  await expect(page.getByTestId('view-as-banner')).toHaveCount(0);

  // İşlem geçmişi.
  const log = await (await page.request.get(`/api/v1/audit-logs?entityType=user&entityId=${tech.user?.id ?? tech.id}`, { headers: H })).json();
  expect(log.items.map((i: { action: string }) => i.action)).toEqual(expect.arrayContaining(['auth.view_as_start', 'auth.view_as_stop']));
});

test('kurucu olmayan yetkili profil menüsünde seçeneği görmez', async ({ page, browser }) => {
  await loginOwner(page);
  const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const phone = randomPhone();
  const u = await mk(page, '/api/v1/users', { firstName: 'Diğer', lastName: 'Yetkili', phone, roleAssignments: [{ roleId: roles.find((r) => r.name === 'Yetkili')!.id }] });
  const ctx = await browser.newContext({ locale: 'tr-TR' });
  const p = await ctx.newPage();
  await p.goto('/login');
  await p.getByLabel('Telefon numarası').fill(phone);
  await p.getByLabel('Şifre', { exact: true }).fill(u.tempPassword);
  await p.getByRole('button', { name: 'Giriş yap' }).click();
  await p.waitForURL(/change-password/);
  await p.getByLabel('Mevcut şifre').fill(u.tempPassword);
  await p.getByLabel('Yeni şifre', { exact: true }).fill('Yetkili2026');
  await p.getByLabel('Yeni şifre (tekrar)').fill('Yetkili2026');
  await p.getByRole('button', { name: /Şifreyi kaydet/ }).click();
  await p.waitForURL((x) => !x.pathname.startsWith('/change-password'));
  await p.getByTestId('user-menu').click();
  await expect(p.getByRole('menuitem').first()).toBeVisible();
  await expect(p.getByRole('menuitem', { name: 'Kullanıcı gözüyle bak' })).toHaveCount(0);
  expect((await p.request.get('/api/v1/auth/view-as/candidates', { headers: H })).status()).toBe(403);
  await ctx.close();
});
