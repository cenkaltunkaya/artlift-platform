import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';
import { portalPage, portalUser } from './portal-kit';

/**
 * Ar-Ge tur 6 kalanları (docs/01): mahsur arızada "Yolcular kurtarıldı" (web saha + ofis + portal) ve QR okunmuyorsa
 * "Ofisten izin iste" (web saha → Onaylar → QR'sız başlat). Telefon görünümü 390 px.
 */
const H = { 'x-requested-with': 'artlift' };
const SHOTS = process.env.E2E_SHOT_DIR;
const PHONE = { width: 390, height: 844 };
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
test.use({ viewport: PHONE, hasTouch: true, isMobile: true, deviceScaleFactor: SHOTS ? 2 : 1, actionTimeout: 15_000 });

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

async function technicianPage(owner: Page, browser: Browser) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const role = roles.find((r) => r.name === 'Teknisyen')!;
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName: 'Hakan', lastName: 'Saha', phone, roleAssignments: [{ roleId: role.id }] });
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: PHONE, hasTouch: true, isMobile: true, deviceScaleFactor: SHOTS ? 2 : 1, geolocation: HERE });
  await ctx.grantPermissions(['geolocation'], { origin: new URL(owner.url()).origin });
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

async function site(owner: Page, tag: string) {
  const c = await mk(owner, '/api/v1/customers', { name: `E2E Kurtarma Sitesi ${tag}` });
  const b = await mk(owner, '/api/v1/buildings', { customerId: c.id, name: `E2E Kurtarma Blok ${tag}`, latitude: HERE.latitude, longitude: HERE.longitude, managerName: 'Ceren', managerPhone: '0532 999 88 77' });
  const e = await mk(owner, '/api/v1/elevators', { buildingId: b.id, name: `A Asansör ${tag}` });
  return { c, b, e };
}

test('mahsur arıza: teknisyen "Yolcular kurtarıldı" der → ofis zaman çizelgesinde, portalda yönetici görür', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const s = await site(page, tag);
  const tech = await technicianPage(page, browser);
  const manager = await portalUser(page, 'BUILDING', s.b.id, 'building_manager', 'Ceren', 'Yönetici');
  const f = await mk(page, '/api/v1/faults', { elevatorId: s.e.id, description: `Kabinde 2 kişi ${tag}`, trapped: true, reporterName: 'Ceren', assigneeId: tech.id });

  // Teknisyen (web saha ekranı): büyük "Yolcular kurtarıldı" düğmesi, onay sorulur.
  const p = tech.page;
  await p.goto(`/field/faults/${f.id}`);
  const btn = p.getByTestId('rescue-button');
  await expect(btn).toBeVisible();
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/1-saha-kurtarildi-dugmesi.png` });
  await btn.click();
  const dlg = p.getByRole('dialog', { name: 'Yolcular kurtarıldı mı?' });
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: 'Yolcular kurtarıldı' }).click();
  await expect(p.getByTestId('rescued-note')).toBeVisible();
  await expect(p.getByTestId('rescue-button')).toHaveCount(0);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/2-saha-kurtarildi.png` });

  // Ofis: yeşil şerit + zaman çizelgesi satırı; "kurtarıldı" düğmesi artık yok.
  await page.goto(`/faults/${f.id}`);
  await expect(page.getByTestId('rescued-note')).toContainText('Yolcular kurtarıldı');
  await expect(page.getByTestId('rescued-note')).toContainText('Hakan Saha');
  await expect(page.getByText(/Yolcular kurtarıldı · Hakan Saha/).first()).toBeVisible();
  await expect(page.getByTestId('rescue-button')).toHaveCount(0);
  if (SHOTS) {
    await page.getByText('Süreç', { exact: true }).first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/3-ofis-zaman-cizelgesi.png` });
  }

  // Portal: bina yöneticisi arıza satırını açınca "Yolcular kurtarıldı" satırı.
  const m = await portalPage(browser, manager.phone, PHONE);
  await m.page.goto(`/portal/elevators/${s.e.id}`);
  await m.page.getByRole('button', { name: new RegExp(`Kabinde 2 kişi ${tag}`) }).click();
  await expect(m.page.getByTestId('timeline-rescued')).toContainText('Yolcular kurtarıldı');
  await expect(m.page.getByTestId('timeline-rescued')).not.toContainText('Hakan');
  if (SHOTS) {
    await m.page.getByTestId('timeline-rescued').scrollIntoViewIfNeeded();
    await m.page.screenshot({ path: `${SHOTS}/4-portal-kurtarildi.png` });
  }
  await m.ctx.close();
  await tech.ctx.close();
});

test('ofis de işaretleyebilir (ör. itfaiye çıkardı); mahsur olmayan arızada düğme yok', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const s = await site(page, tag);
  const f = await mk(page, '/api/v1/faults', { elevatorId: s.e.id, description: `Mahsur ${tag}`, trapped: true, reporterName: 'Ceren' });
  const normal = await mk(page, '/api/v1/faults', { elevatorId: s.e.id, description: `Ses ${tag}`, reporterName: 'Ceren' });
  await page.goto(`/faults/${normal.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByTestId('rescue-button')).toHaveCount(0);
  await page.goto(`/faults/${f.id}`);
  await page.getByTestId('rescue-button').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Yolcular kurtarıldı' }).click();
  await expect(page.getByTestId('rescued-note')).toBeVisible();
});

test('QR okunmuyor: teknisyen ofisten izin ister → ofis Onaylar\'dan onaylar → teknisyen QR\'sız başlatır', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  // QR zorunlu açık olsun (varsayılan); test sonunda eski ayara dönülür.
  const cfg = await (await page.request.get('/api/v1/settings/maintenance', { headers: H })).json();
  await page.request.put('/api/v1/settings/maintenance', { headers: H, data: { ...cfg, qrRequired: true } });
  try {
    const s = await site(page, tag);
    const tech = await technicianPage(page, browser);
    const f = await mk(page, '/api/v1/faults', { elevatorId: s.e.id, description: `Kapı açılmıyor ${tag}`, reporterName: 'Ceren', assigneeId: tech.id });

    const p = tech.page;
    await p.goto(`/field/scan?mode=fault&fault=${f.id}`);
    await p.getByTestId('qr-permission-ask').click();
    const dlg = p.getByRole('dialog', { name: 'Ofisten izin iste' });
    await dlg.getByRole('radio', { name: 'Etiket bozuk / okunmuyor' }).click();
    await dlg.getByLabel('Not (isteğe bağlı)').fill('Etiket çizilmiş');
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/5-saha-qr-izin-iste.png` });
    await dlg.getByTestId('qr-permission-send').click();
    await expect(p.getByTestId('qr-permission-pending')).toBeVisible();
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/6-saha-qr-onay-bekleniyor.png` });

    // Ofis (yetkili): Onaylar kutusunda "QR izni" satırı, tek dokunuşla Onayla.
    await page.goto('/staff/approvals');
    const row = page.getByTestId('qr-permission-row').filter({ hasText: s.e.code });
    await expect(row).toContainText('Hakan Saha');
    await expect(row).toContainText('Etiket bozuk / okunmuyor');
    await expect(row).toContainText(f.number);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/7-ofis-onaylar-qr-izni.png` });
    await row.getByTestId('qr-approve').click();
    await expect(page.getByTestId('qr-permission-row').filter({ hasText: s.e.code })).toHaveCount(0);

    // Teknisyen: onay gelir (10 sn'de bir sorulur) → QR'sız başlat → arıza sahada.
    await expect(p.getByTestId('qr-permission-approved')).toBeVisible({ timeout: 20_000 });
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/8-saha-qr-izin-verildi.png` });
    await p.getByTestId('qr-permission-use').click();
    await p.waitForURL(new RegExp(`/field/faults/${f.id}`));
    const d = await (await page.request.get(`/api/v1/faults/${f.id}`, { headers: H })).json();
    expect(d).toMatchObject({ status: 'IN_PROGRESS', startMethod: 'MANUAL', qrPermission: { reason: 'DAMAGED' } });
    await page.goto(`/faults/${f.id}`);
    await expect(page.getByTestId('qr-permission-note')).toContainText('ofis izniyle');
    await tech.ctx.close();
  } finally {
    await page.request.put('/api/v1/settings/maintenance', { headers: H, data: cfg });
  }
});
