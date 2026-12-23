import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';
import { H, mk, portalPage, portalUser, tagOf } from './portal-kit';

/**
 * Cenk 23.12.2026: teknisyen fotoğrafı müşteriye gösterilir. Portalda arıza ayrıntısında teknisyenin fotoğrafı (imzalı
 * adresle) görünür; aynı fotoğraf imzasız adresle müşteriye açılmaz. Telefon genişliği 390 px.
 */

/** Personel (teknisyen): geçici şifreyle girip yeni şifre belirler. */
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

/** Kişi fotoğrafı yerine basit bir çizim (kare, 512 px). */
async function portraitJpeg(page: Page) {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const x = c.getContext('2d')!;
    const g = x.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, '#93c5fd');
    g.addColorStop(1, '#1d4ed8');
    x.fillStyle = g;
    x.fillRect(0, 0, 512, 512);
    x.fillStyle = '#f97316'; // iş tulumu
    x.beginPath();
    x.ellipse(256, 520, 200, 150, 0, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = '#f1c27d'; // yüz
    x.beginPath();
    x.arc(256, 230, 105, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = '#facc15'; // baret
    x.beginPath();
    x.ellipse(256, 160, 125, 75, 0, Math.PI, 0);
    x.fill();
    x.fillRect(120, 150, 272, 22);
    return c.toDataURL('image/jpeg', 0.9).split(',')[1]!;
  });
  return Buffer.from(b64, 'base64');
}

test('portalda arıza ayrıntısında teknisyenin fotoğrafı görünür; imzasız adres müşteriye kapalı', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const tag = tagOf();
  await loginOwner(page);
  const tech = await staffPage(page, browser, 'Teknisyen', 'Emre', `Kaya${tag.slice(0, 3)}`);
  const up = await tech.page.request.post('/api/v1/me/photo', { headers: H, multipart: { file: { name: 'foto.jpg', mimeType: 'image/jpeg', buffer: await portraitJpeg(tech.page) } } });
  expect(up.status(), await up.text()).toBe(201);
  const plainUrl = (await up.json()).photoUrl as string;

  const c = await mk(page, '/api/v1/customers', { name: `E2E Foto Sitesi ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `Papatya Apt. ${tag}` });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Ana Asansör', maintenanceTechnicianId: tech.id });
  const f = await mk(page, '/api/v1/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor, asansör katta bekliyor' });
  await mk(page, `/api/v1/faults/${f.id}/assign`, { userId: tech.id });
  // Yola çıktı (teknisyenin günü başlamadıysa olmayabilir; ekran yine "görevlendirildi" adımını gösterir).
  await tech.page.request.post(`/api/v1/faults/${f.id}/depart`, { headers: H, data: {} });

  const pu = await portalUser(page, 'BUILDING', b.id, 'building_manager', 'Nurten', 'Yönetici');
  const { page: p, ctx } = await portalPage(browser, pu.phone, { width: 390, height: 844 });
  await p.goto(`/portal/elevators/${e.id}`);
  await p.getByRole('button', { name: /Kapı kapanmıyor/ }).click();
  const box = p.getByTestId('fault-technician');
  await expect(box).toContainText('Emre K.');
  const img = box.getByTestId('avatar-photo');
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  expect(await img.getAttribute('src')).toMatch(/&e=\d+&s=/);
  if (process.env.SHOT_DIR) await p.screenshot({ path: `${process.env.SHOT_DIR}/portal-ariza-teknisyen-foto.png`, fullPage: false });

  // Aynı fotoğraf kimlikle (imzasız) müşteriye açılmaz.
  expect((await p.request.get(plainUrl, { headers: H })).status()).toBe(403);
  await ctx.close();
  await tech.ctx.close();
});
