import { mkdirSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * 19.12.2026 — ilk işlemde konum kaydı (gereksinimler "İlk işlemde konum kaydı"). Konumsuz binada QR/kod sonrası
 * kapatılamayan pencere: doğruluk ≤ 50 m olunca "Konumu kaydet"; kaydedince işlem kaldığı yerden sürer; "Vazgeç"
 * işlemi başlatmaz; anahtar kapalıyken pencere çıkmaz; ofis "Konumu sıfırla" ile siler.
 */
const H = { 'x-requested-with': 'artlift' };
const HERE = { latitude: 40.2219, longitude: 28.9667 };
// Ekran görüntüleri yalnız E2E_SHOT_DIR verilince alınır (CI'da yok).
const SHOTS = process.env.E2E_SHOT_DIR;
const DIALOG = 'Asansörün konumunu kaydedin';

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

/** Telefon boyutunda (390 px) teknisyen; konum doğruluğu sonradan `ctx.setGeolocation` ile değiştirilir. */
async function techPage(owner: Page, browser: Browser, lastName: string, accuracy: number) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName: 'Konum', lastName, phone, roleAssignments: [{ roleId: roles.find((r) => r.name === 'Teknisyen')!.id }] });
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, geolocation: { ...HERE, accuracy } });
  const p = await ctx.newPage();
  await ctx.grantPermissions(['geolocation'], { origin: new URL(owner.url()).origin });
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

async function site(owner: Page, tag: string, techId: string) {
  const c = await mk(owner, '/api/v1/customers', { name: `E2E Konum Sitesi ${tag}` });
  const b = await mk(owner, '/api/v1/buildings', { customerId: c.id, name: `E2E Konum Blok ${tag}` });
  const e = await mk(owner, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu', maintenanceTechnicianId: techId });
  return { c, b, e };
}

const buildingOf = async (owner: Page, id: string) => (await (await owner.request.get(`/api/v1/buildings/${id}`, { headers: H })).json()) as { latitude: number | null };

test('bakım: doğruluk 50 m altına inene kadar kaydedilemez; 30 sn sonra açık alan uyarısı; kaydedince bakım başlar', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const tech = await techPage(page, browser, `Kb${tag}`, 120);
  const t = tech.page;
  try {
    const { b, e } = await site(page, tag, tech.id);
    await t.goto(`/field/scan?code=${e.code}`);
    const dlg = t.getByRole('dialog', { name: DIALOG });
    await expect(dlg).toBeVisible({ timeout: 20_000 });
    await expect(dlg).toContainText(`E2E Konum Blok ${tag}`);
    // Konum kaydedilmeden bakım başlamaz.
    expect((await (await t.request.get('/api/v1/maintenance/mine', { headers: H })).json()).active ?? null).toBeNull();
    await expect(dlg.getByTestId('first-location-accuracy')).toHaveText('Doğruluk: yaklaşık 120 m');
    await expect(dlg.getByText(/Konum iyileştiriliyor/)).toBeVisible();
    const save = dlg.getByRole('button', { name: 'Konumu kaydet' });
    await expect(save).toBeDisabled();
    // Kapatılamaz: Esc ve dışarı dokunma pencereyi kapatmaz; kapatma (X) düğmesi yok.
    await t.keyboard.press('Escape');
    await t.mouse.click(195, 20);
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole('button', { name: 'Kapat' })).toHaveCount(0);

    if (SHOTS) mkdirSync(SHOTS, { recursive: true });
    if (SHOTS) await t.screenshot({ path: `${SHOTS}/1-konum-iyilestiriliyor-390.png` });
    // 30 sn'de 50 m'ye inmezse uyarı.
    await expect(dlg.getByTestId('first-location-hint')).toHaveText('Bina kapısına ya da açık alana çıkıp tekrar deneyin.', { timeout: 40_000 });
    if (SHOTS) await t.screenshot({ path: `${SHOTS}/2-acik-alan-uyarisi-390.png` });

    // Açık alana çıkınca doğruluk 30 m: düğme açılır.
    await tech.ctx.setGeolocation({ ...HERE, accuracy: 30 });
    await expect(dlg.getByTestId('first-location-accuracy')).toHaveText('Doğruluk: yaklaşık 30 m', { timeout: 15_000 });
    await expect(save).toBeEnabled();
    await expect(dlg.getByText('Konum yeterince net (en çok 50 m).')).toBeVisible();
    if (SHOTS) await t.screenshot({ path: `${SHOTS}/3-kaydetmeye-hazir-390.png` });
    await save.click();
    await t.waitForURL(/\/field\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    expect((await buildingOf(page, b.id)).latitude).toBeCloseTo(HERE.latitude);
    const m = (await (await t.request.get('/api/v1/maintenance/mine', { headers: H })).json()).active;
    expect(m).toBeTruthy();
    const detail = await (await t.request.get(`/api/v1/maintenance/${m.id}`, { headers: H })).json();
    expect(detail.locationStatus).toBe('VERIFIED');
    await t.request.post(`/api/v1/maintenance/${m.id}/cancel`, { headers: H });

    // Bir kez kaydedildi: tekrar okutunca pencere çıkmaz.
    await t.goto(`/field/scan?code=${e.code}`);
    await t.waitForURL(/\/field\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    await expect(t.getByRole('dialog', { name: DIALOG })).toHaveCount(0);
    const again = (await (await t.request.get('/api/v1/maintenance/mine', { headers: H })).json()).active;
    if (again) await t.request.post(`/api/v1/maintenance/${again.id}/cancel`, { headers: H });
  } finally {
    await tech.ctx.close();
  }
});

test('Vazgeç işlemi başlatmaz; arıza ve iş emri varışında da pencere çıkar ve varış kaldığı yerden sürer', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const tech = await techPage(page, browser, `Ka${tag}`, 15);
  const t = tech.page;
  try {
    const { c, b, e } = await site(page, tag, tech.id);
    const fault = await mk(page, '/api/v1/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor', assigneeId: tech.id });

    await t.goto(`/field/scan?mode=fault&fault=${fault.id}&code=${e.code}`);
    const dlg = t.getByRole('dialog', { name: DIALOG });
    await expect(dlg).toBeVisible({ timeout: 20_000 });
    await dlg.getByRole('button', { name: 'Vazgeç' }).click();
    await expect(dlg).toHaveCount(0);
    await expect(t.getByText('Konum kaydedilmedi; işlem başlamadı. Hazır olduğunuzda tekrar deneyin.')).toBeVisible();
    expect((await (await t.request.get(`/api/v1/faults/${fault.id}`, { headers: H })).json()).status).toBe('ASSIGNED');
    expect((await buildingOf(page, b.id)).latitude).toBeNull();

    // Tekrar dene → pencere yine çıkar → kaydet → arızaya varılır.
    await t.getByRole('button', { name: 'Tekrar dene' }).click();
    await expect(dlg).toBeVisible({ timeout: 20_000 });
    await dlg.getByRole('button', { name: 'Konumu kaydet' }).click();
    await expect(t).toHaveURL(new RegExp(`/field/faults/${fault.id}$`), { timeout: 30_000 });
    expect((await (await t.request.get(`/api/v1/faults/${fault.id}`, { headers: H })).json()).locationStatus).toBe('VERIFIED');

    // İş emri varışı: başka konumsuz bina.
    const b2 = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Konum Rev ${tag}` });
    const e2 = await mk(page, '/api/v1/elevators', { buildingId: b2.id, name: 'Yük' });
    const w = await mk(page, '/api/v1/work-orders', { type: 'REVISION', customerId: c.id, buildingId: b2.id, title: 'Revizyon', reason: 'Denetim sonrası', elevatorIds: [e2.id] });
    const wv = await (await page.request.get(`/api/v1/work-orders/${w.id}`, { headers: H })).json();
    const day = String(wv.createdAt).slice(0, 10);
    const planned = await page.request.put(`/api/v1/work-orders/${w.id}/plan`, { headers: H, data: { responsibleId: tech.id, helperIds: [], plannedStart: day, plannedEnd: day, version: wv.version } });
    expect(planned.status(), await planned.text()).toBe(200);
    await t.goto(`/field/scan?mode=workorder&wo=${w.id}&code=${e2.code}`);
    await expect(dlg).toBeVisible({ timeout: 20_000 });
    await dlg.getByRole('button', { name: 'Konumu kaydet' }).click();
    await expect(t).toHaveURL(new RegExp(`/field/work-orders/${w.id}$`), { timeout: 30_000 });
    expect((await buildingOf(page, b2.id)).latitude).toBeCloseTo(HERE.latitude);
  } finally {
    await tech.ctx.close();
  }
});

test('"Konum zorunlu" kapalıyken pencere çıkmaz, bina konumu boş kalır; ofis "Konumu sıfırla" onayla siler', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const tech = await techPage(page, browser, `Kk${tag}`, 15);
  const t = tech.page;
  const before = await (await page.request.get('/api/v1/settings/maintenance', { headers: H })).json();
  try {
    const { b, e } = await site(page, tag, tech.id);
    expect((await page.request.put('/api/v1/settings/maintenance', { headers: H, data: { ...before, locationRequired: false } })).status()).toBeLessThan(300);
    await t.goto(`/field/scan?code=${e.code}`);
    try {
      await t.waitForURL(/\/field\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    } catch {
      throw new Error(`Bakım başlamadı. Ekran: ${await t.locator('body').innerText().catch(() => '?')}`);
    }
    await expect(t.getByRole('dialog', { name: DIALOG })).toHaveCount(0);
    expect((await buildingOf(page, b.id)).latitude).toBeNull();
    const m = (await (await t.request.get('/api/v1/maintenance/mine', { headers: H })).json()).active;
    if (m) await t.request.post(`/api/v1/maintenance/${m.id}/cancel`, { headers: H });
    await page.request.put('/api/v1/settings/maintenance', { headers: H, data: before });

    // Ofis: konumu olan bina → "Konumu sıfırla" → onay penceresi → konum silinir, düğme kaybolur.
    const loc = await page.request.patch(`/api/v1/buildings/${b.id}`, { headers: H, data: { ...HERE, version: (await (await page.request.get(`/api/v1/buildings/${b.id}`, { headers: H })).json()).version } });
    expect(loc.status(), await loc.text()).toBe(200);
    await page.goto(`/buildings/${b.id}`);
    await page.getByTestId('building-location-reset').click();
    const confirm = page.getByRole('dialog', { name: 'Binanın konumu sıfırlansın mı?' });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Sıfırla' }).click();
    await expect(page.getByText('Binanın konumu sıfırlandı.')).toBeVisible();
    await expect(page.getByTestId('building-location-reset')).toHaveCount(0);
    expect((await buildingOf(page, b.id)).latitude).toBeNull();
    // Teknisyen sıfırlayamaz.
    expect((await t.request.post(`/api/v1/buildings/${b.id}/location/reset`, { headers: H })).status()).toBe(403);
  } finally {
    await page.request.put('/api/v1/settings/maintenance', { headers: H, data: before });
    await tech.ctx.close();
  }
});
