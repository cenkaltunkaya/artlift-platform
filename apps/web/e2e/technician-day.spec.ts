import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone, withOpenHours } from './helpers';

/**
 * 31. tur (kullanıcı denemesi, teknisyen günü): ana sayfada "Bugünkü işlerim", havuzda mahsur uyarısı,
 * kontrol listesinde yalnız sıradaki grubun açık gelmesi ve "kalan maddeler uygun", bakım bitince "Sıradaki bakım".
 */
const H = { 'x-requested-with': 'artlift' };

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

async function techPage(owner: Page, browser: Browser, lastName: string) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName: 'Gun', lastName, phone, roleAssignments: [{ roleId: roles.find((r) => r.name === 'Teknisyen')!.id }] });
  const ctx = await browser.newContext({ locale: 'tr-TR', geolocation: { latitude: 41.0082, longitude: 28.9784 }, permissions: ['geolocation'] });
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

test('teknisyen günü: bugünkü işlerim, açılır kontrol listesi, sıradaki bakım', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  // Gece/mesai dışında arıza nöbetçiye gider; bu akış havuzu bekler.
  await withOpenHours(page, async () => {
  const tech = await techPage(page, browser, `Tek${tag}`);
  const t = tech.page;

  const c = await mk(page, '/api/v1/customers', { name: `E2E Gün Sitesi ${tag}` });
  // 19.12.2026: binanın konumu ofiste girilmiş (konumsuz binada önce "ilk konum kaydı" penceresi çıkar; ayrı test: location-first.spec).
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Gün Blok ${tag}`, latitude: 41.0082, longitude: 28.9784, managerName: 'Gül Yönetici', managerPhone: '05321234567' });
  const e1 = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Sol', maintenanceTechnicianId: tech.id });
  await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Sağ', maintenanceTechnicianId: tech.id });
  const fault = await mk(page, '/api/v1/faults', { elevatorId: e1.id, description: `E2E kapı arızası ${tag}`, reporterName: 'Kapıcı Ali', reporterPhone: '05329876543' });
  await mk(page, '/api/v1/faults', { elevatorId: e1.id, description: `E2E mahsur ${tag}`, trapped: true });
  const claim = await t.request.post(`/api/v1/faults/${fault.id}/claim`, { headers: H });
  expect(claim.status(), await claim.text()).toBeLessThan(300);

  // Ana sayfa: üzerimdeki arıza (arayan kişi ve QR ile varış), havuzda mahsur uyarısı, sıradaki bakımlar.
  await t.goto('/');
  const today = t.getByTestId('today-work');
  await expect(today.getByRole('heading', { name: 'Bugünkü işlerim' })).toBeVisible();
  await expect(today.getByText(`E2E kapı arızası ${tag}`)).toBeVisible();
  await expect(today.getByRole('link', { name: 'Kapıcı Ali ara' })).toHaveAttribute('href', 'tel:+905329876543');
  await expect(today.getByRole('link', { name: 'Sahaya vardım (QR)' })).toHaveAttribute('href', `/field/scan?mode=fault&fault=${fault.id}`);
  await expect(today.getByRole('link', { name: /mahsur kalma arızası var/ })).toBeVisible();
  await expect(today.getByText(`E2E Gün Blok ${tag} – Sağ`)).toBeVisible();
  // Teknisyende yanıltıcı "dikkat isteyen iş yok" kutusu çıkmaz.
  await expect(t.getByText('Şu an dikkat isteyen bir iş yok.')).toHaveCount(0);
  await today.getByRole('link', { name: /mahsur kalma arızası var/ }).click();
  await expect(t).toHaveURL(/\/field\/faults\?tab=pool/);
  await expect(t.getByRole('tab', { name: /Havuz/, selected: true })).toBeVisible();

  // Bakım: yalnız ilk grup açık gelir; "kalan maddeler uygun" hepsini doldurur, gruplar kapanır.
  await t.goto(`/field/scan?code=${e1.code}`);
  // Bu asansörde üstlendiği arıza var: önce arızaya varış önerilir, bakım ancak onayla başlar (kullanıcı denemesi).
  await t.getByRole('button', { name: 'Yine de bakımı başlat' }).first().click();
  await t.waitForURL(/\/field\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const groups = t.locator('section[aria-labelledby="checklist-title"] button[aria-expanded]');
  await expect(groups.first()).toHaveAttribute('aria-expanded', 'true');
  expect(await t.locator('section[aria-labelledby="checklist-title"] button[aria-expanded="true"]').count()).toBe(1);
  await t.getByRole('button', { name: /^Kalan \d+ madde uygun$/ }).click();
  await expect(t.getByText(/^(\d+)\/\1 işaretlendi$/)).toBeVisible();
  await expect(t.getByRole('button', { name: /^Kalan \d+ madde uygun$/ })).toHaveCount(0);

  const pad = t.getByRole('img', { name: 'Müşteri imzası' });
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await t.mouse.move(box.x + 30, box.y + 60);
  await t.mouse.down();
  await t.mouse.move(box.x + 150, box.y + 90, { steps: 8 });
  await t.mouse.up();
  await t.getByLabel('İmzalayanın adı soyadı').fill('Gül Yönetici');
  await t.getByRole('switch', { name: 'Yönetici / sorumlu bilgilendirildi' }).click();
  await t.getByRole('button', { name: 'Bakımı tamamla' }).click();
  await t.getByRole('dialog').getByRole('button', { name: 'Bakımı tamamla' }).click();
  await expect(t.getByText(/Bakım tamamlandı: BK-\d{4}-\d{4}/).first()).toBeVisible();
  const next = t.getByTestId('next-maintenance');
  await expect(next.getByText(`E2E Gün Blok ${tag} – Sağ`)).toBeVisible();
  await expect(next.getByRole('link', { name: 'QR ile başla' })).toHaveAttribute('href', '/field/scan');
  await tech.ctx.close();
  });
});
