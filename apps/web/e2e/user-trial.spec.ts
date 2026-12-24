import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * Kullanıcı denemesi (18.12.2026) web düzeltmeleri: QR ile varış/bakım önerisi ve döngü koruması, müşteri bildirim
 * yönlendirmesi, sakin gizliliği, iş emri borç kartı, teklif kalemi silinince EN 81-20 maddeleri, işlenemeyen kayıt
 * ayrıntısı, mükerrer elle bakım borcu, ekstre PDF dosya adı, elle yazılan parça. Yetki denetimleri dahil.
 */
const H = { 'x-requested-with': 'artlift' };
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
test.use({ actionTimeout: 15_000 });

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

/** Ofisin açtığı personel (telefon ekranı, konum izni); geçici şifreyle girip yeni şifre belirler. */
async function staffPage(owner: Page, browser: Browser, roleName: string, firstName: string) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const role = roles.find((r) => r.name === roleName)!;
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName, lastName: 'E2E', phone, roleAssignments: [{ roleId: role.id }] });
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 }, hasTouch: true, geolocation: HERE });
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

/** Müşteri tarafı kişi (bina yöneticisi / sakin): davet koduyla kayıt, ofis onayı, giriş. */
async function customerPage(owner: Page, browser: Browser, buildingId: string, roleKey: 'building_manager' | 'resident', lastName: string) {
  const inv = await mk(owner, '/api/v1/invite-codes', { scopeType: 'BUILDING', scopeId: buildingId, roleKey });
  const phone = randomPhone();
  const reg = await owner.request.post('/api/v1/public/portal/register', {
    headers: H,
    data: { code: inv.code, firstName: roleKey === 'resident' ? 'Sakin' : 'Yönetici', lastName, phone, password: 'Musteri2026', kvkk: true },
  });
  expect(reg.status(), await reg.text()).toBe(201);
  const list = await (await owner.request.get(`/api/v1/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`, { headers: H })).json();
  expect((await owner.request.post(`/api/v1/portal/approvals/${list[0].id}/approve`, { headers: H, data: {} })).status()).toBeLessThan(300);
  const ctx = await browser.newContext({ locale: 'tr-TR' });
  const p = await ctx.newPage();
  await p.goto('/login');
  await p.getByLabel('Telefon numarası').fill(phone);
  await p.getByLabel('Şifre', { exact: true }).fill('Musteri2026');
  await p.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(p).toHaveURL(/\/portal$/, { timeout: 15_000 });
  return { page: p, ctx };
}

/** Teknisyen API ile arızaya varır ve arızayı kapatır (portal testleri için çözülmüş arıza). */
async function resolveFault(tech: Page, code: string, faultId: string) {
  await mk(tech, '/api/v1/faults/arrive', { code, method: 'QR', qrSkipReason: '', location: HERE, faultId });
  const r = await tech.request.post(`/api/v1/faults/${faultId}/complete`, {
    headers: H,
    multipart: { data: JSON.stringify({ runState: 'WORKING', cause: 'ORDINARY', parts: [], note: '', managerInformed: true, completedAt: new Date().toISOString() }) },
  });
  expect(r.status(), await r.text()).toBeLessThan(300);
}

/** Bakım ayarını değiştirip test sonunda eski hâline getirir. */
async function withMaintenanceSettings(owner: Page, patch: Record<string, unknown>, fn: () => Promise<void>) {
  const before = await (await owner.request.get('/api/v1/settings/maintenance', { headers: H })).json();
  const put = await owner.request.put('/api/v1/settings/maintenance', { headers: H, data: { ...before, ...patch } });
  expect(put.status(), await put.text()).toBeLessThan(300);
  try {
    await fn();
  } finally {
    await owner.request.put('/api/v1/settings/maintenance', { headers: H, data: before });
  }
}

test('QR: atanmış arıza varsa bakım yerine önce arızaya varış önerilir; bakım ancak onayla başlar', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E QR Varış Sitesi ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E QR Blok ${tag}`, latitude: HERE.latitude, longitude: HERE.longitude });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const tech = await staffPage(page, browser, 'Teknisyen', `Qr${tag}`);
  const t = tech.page;
  try {
    const fault = await mk(page, '/api/v1/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor', assigneeId: tech.id });
    const starts: string[] = [];
    t.on('request', (r) => {
      if (r.method() === 'POST' && r.url().includes('/api/v1/maintenance/start')) starts.push(r.postData() ?? '');
    });

    // Telefonun kamerasıyla okutulan etiket (/q) saha ekranına düşer; bakım KENDİLİĞİNDEN BAŞLAMAZ.
    await t.goto(`/q/${e.code}`);
    await expect(t).toHaveURL(/\/field\/scan\?code=/);
    await expect(t.getByText(`Bu asansörde size atanmış açık arıza var: ${fault.number}`)).toBeVisible();
    await expect(t.getByRole('button', { name: 'Yine de bakımı başlat' })).toBeVisible();
    expect(starts).toHaveLength(0);
    expect((await (await t.request.get('/api/v1/maintenance/mine', { headers: H })).json()).active ?? null).toBeNull();

    await t.getByRole('button', { name: `Arızaya varış (${fault.number})` }).click();
    await expect(t).toHaveURL(new RegExp(`/field/faults/${fault.id}$`), { timeout: 20_000 });
    expect(starts).toHaveLength(0);

    // Sunucu 409 FAULT_ASSIGNED_ON_ELEVATOR dönerse (öneri ile başlatma arasında arıza atanmış): sorulur, onayla
    // confirmOpenFault ile yeniden gönderilir. Öneri ucu "bakım başlat" diyecek şekilde değiştirilir.
    await t.route('**/api/v1/maintenance/scan/**', async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      await route.fulfill({ response: res, json: { ...body, suggestion: { action: 'MAINTENANCE_START', maintenanceId: body.maintenance.id } } });
    });
    await t.goto(`/field/scan?code=${e.code}`);
    const dlg = t.getByRole('dialog', { name: 'Açık arıza var' });
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText(fault.number);
    expect(starts).toHaveLength(1);
    expect(JSON.parse(starts[0]!).confirmOpenFault).toBeUndefined();
    await dlg.getByRole('button', { name: 'Yine de bakımı başlat' }).click();
    await expect(t).toHaveURL(/\/field\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    expect(starts).toHaveLength(2);
    expect(JSON.parse(starts[1]!).confirmOpenFault).toBe(true);
    const active = (await (await t.request.get('/api/v1/maintenance/mine', { headers: H })).json()).active;
    if (active) await t.request.post(`/api/v1/maintenance/${active.id}/cancel`, { headers: H });
  } finally {
    await tech.ctx.close();
  }
});

test('QR: binadan uzaktayken hata bir kez gösterilir, kendiliğinden tekrar denenmez', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  await withMaintenanceSettings(page, { locationRequired: true, radiusM: 150 }, async () => {
    const c = await mk(page, '/api/v1/customers', { name: `E2E Uzak Sitesi ${tag}` });
    // Teknisyenin konumundan ~10 km uzakta
    const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Uzak Blok ${tag}`, latitude: 40.3, longitude: 29.05 });
    const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
    const tech = await staffPage(page, browser, 'Teknisyen', `Uzak${tag}`);
    const t = tech.page;
    try {
      let starts = 0;
      t.on('request', (r) => {
        if (r.method() === 'POST' && r.url().includes('/api/v1/maintenance/start')) starts++;
      });
      await t.goto(`/field/scan?code=${e.code}`);
      await expect(t.getByText(/Binaya yaklaşık [\d.]+ m uzaktasınız \(sınır 150 m\)/)).toBeVisible({ timeout: 20_000 });
      // Eskiden saniyede ~33 istek gidiyordu: 3 sn bekleyip tek istek kaldığı doğrulanır.
      await t.waitForTimeout(3000);
      expect(starts).toBe(1);
      await expect(t.getByText('Bakım başlatılıyor…')).toHaveCount(0);
      await expect(t.getByText(/\{distance\}/)).toHaveCount(0);
      // Yeniden deneme yalnız kullanıcı dokununca
      await t.getByRole('button', { name: 'Tekrar dene' }).click();
      await expect.poll(() => starts).toBe(2);
      await t.waitForTimeout(2000);
      expect(starts).toBe(2);
    } finally {
      await tech.ctx.close();
    }
  });
});

test('müşteri bildirimi portal sayfasını açar; müşteri personel sayfalarını ve saha uçlarını açamaz; sakin binadaki tüm arızaları ve formları görür, iç notu görmez', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Bildirim Sitesi ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Bildirim Blok ${tag}`, latitude: HERE.latitude, longitude: HERE.longitude });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const manager = await customerPage(page, browser, b.id, 'building_manager', `Y${tag}`);
  const resident = await customerPage(page, browser, b.id, 'resident', `S${tag}`);
  const tech = await staffPage(page, browser, 'Teknisyen', `Bld${tag}`);
  try {
    const m = manager.page;
    // Yönetici portaldan arıza bildirir → "bildiriminiz alındı" bildirimi.
    await mk(m, '/api/v1/portal/faults', { elevatorId: e.id, description: `Yönetici bildirimi ${tag}`, trapped: false });
    await expect
      .poll(async () => ((await (await m.request.get('/api/v1/notifications', { headers: H })).json()).items as unknown[]).length, { timeout: 30_000 })
      .toBeGreaterThan(0);
    const items = (await (await m.request.get('/api/v1/notifications', { headers: H })).json()).items as { data: Record<string, unknown> }[];
    for (const n of items) {
      expect(String(n.data.url)).toMatch(/^\/portal/);
      expect(n.data.faultId).toBeUndefined();
    }
    await m.reload();
    await m.getByRole('button', { name: /^Bildirimler/ }).click();
    await m.getByRole('dialog').getByRole('link').first().click();
    await expect(m).toHaveURL(new RegExp(`/portal/elevators/${e.id}$`));
    await expect(m.getByText('Bu sayfayı görme yetkiniz yok')).toHaveCount(0);

    // Personel sayfaları müşteriye kapalı (görünüm), saha ve ayar uçları 403 (asıl kontrol).
    for (const path of ['/me', '/me/leave', '/field/scan', '/field']) {
      await m.goto(path);
      await expect(m.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
    }
    expect((await m.request.get(`/api/v1/maintenance/scan/${e.code}`, { headers: H })).status()).toBe(403);
    expect((await m.request.get('/api/v1/settings/maintenance', { headers: H })).status()).toBe(403);

    // Sakin: kendi arızası + ofisin açtığı arıza; ikisi de kapatılır.
    // (Yöneticinin bildirimi önce kapatılır: açık arıza varken yeni bildirim ayrı kayıt açmaz, o kayda eklenir.)
    const managerFault = ((await (await page.request.get(`/api/v1/faults?elevatorId=${e.id}&tab=all`, { headers: H })).json()).items as { id: string }[])[0]!;
    await mk(page, `/api/v1/faults/${managerFault.id}/assign`, { userId: tech.id });
    await resolveFault(tech.page, e.code, managerFault.id);
    const r = resident.page;
    const own = await mk(r, '/api/v1/portal/faults', { elevatorId: e.id, description: `Sakin bildirimi ${tag}`, trapped: false });
    const officeFault = await mk(page, '/api/v1/faults', { elevatorId: e.id, description: `Ofis açıklaması ${tag}`, internalNote: `Gizli iç not ${tag}`, assigneeId: tech.id });
    const list = (await (await page.request.get(`/api/v1/faults?elevatorId=${e.id}&tab=all`, { headers: H })).json()).items as { id: string; number: string; description: string }[];
    const ownFault = list.find((f) => f.description === `Sakin bildirimi ${tag}`)!;
    expect(ownFault, JSON.stringify(own)).toBeTruthy();
    await mk(page, `/api/v1/faults/${ownFault.id}/assign`, { userId: tech.id });
    await resolveFault(tech.page, e.code, officeFault.id);
    await resolveFault(tech.page, e.code, ownFault.id);

    await r.goto(`/portal/elevators/${e.id}`);
    await expect(r.getByText(`Sakin bildirimi ${tag}`)).toBeVisible();
    // Sakin görünürlüğü (19.12.2026 Cenk): sakin binadaki tüm arızaların açıklamasını ve formlarını görür; iç not hiç görünmez.
    await expect(r.getByText(`Ofis açıklaması ${tag}`)).toBeVisible();
    await expect(r.getByText(`Gizli iç not ${tag}`)).toHaveCount(0);
    await r.getByRole('button', { name: new RegExp(ownFault.number) }).click();
    await r.getByRole('button', { name: new RegExp(officeFault.number) }).click();
    await expect(r.getByRole('button', { name: 'Servis formu' })).toHaveCount(2);
    expect((await r.request.get(`/api/v1/portal/faults/${officeFault.id}/pdf`, { headers: H })).status()).toBe(200);

    // Yönetici hepsini görür.
    await m.goto(`/portal/elevators/${e.id}`);
    await expect(m.getByText(`Ofis açıklaması ${tag}`)).toBeVisible();
    await expect(m.getByText(`Gizli iç not ${tag}`)).toHaveCount(0);
    await m.getByRole('button', { name: new RegExp(ownFault.number) }).click();
    await m.getByRole('button', { name: new RegExp(officeFault.number) }).click();
    await expect(m.getByRole('button', { name: 'Servis formu' })).toHaveCount(2);
  } finally {
    await manager.ctx.close();
    await resident.ctx.close();
    await tech.ctx.close();
  }
});

test('tekliften açılan iş emrinde borç kartı teklif tutarını gösterir; teknisyen borç özetini göremez', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Borç Kartı Sitesi ${tag}`, phone: randomPhone() });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Borç Blok ${tag}` });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const q = await mk(page, '/api/v1/quotes', {
    type: 'REVISION',
    customerId: c.id,
    buildingId: b.id,
    elevatorIds: [e.id],
    title: 'Kapı revizyonu',
    lines: [{ name: 'Kapı değişimi', unit: 'LUMP', quantity: '1', unitPrice: '10000' }],
  });
  await mk(page, `/api/v1/quotes/${q.id}/send`, {});
  await mk(page, `/api/v1/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
  // 24.12.2026: onaylanan revizyon teklifi kendiliğinden iş emri açar.
  const src = (await (await page.request.get(`/api/v1/quotes/${q.id}`, { headers: { 'x-requested-with': 'artlift' } })).json()).sourceOfWorkOrder as { id: string };
  const w = (await (await page.request.get(`/api/v1/work-orders/${src.id}`, { headers: { 'x-requested-with': 'artlift' } })).json()) as { id: string; number: string };

  await page.goto(`/work-orders/${w.id}`);
  const card = page.locator('dl').filter({ hasText: 'Teklif + ek teklif' });
  await expect(page.getByText('Cari borç durumu', { exact: true })).toBeVisible();
  await expect(page.getByText('Teklif + ek teklif')).toBeVisible();
  await expect(page.getByText('İş emrinin teklifi yok; borç ofisten elle yazılır.')).toHaveCount(0);
  await expect(card).toContainText('12.000,00');

  const tech = await staffPage(page, browser, 'Teknisyen', `Brc${tag}`);
  try {
    expect((await tech.page.request.get(`/api/v1/account/work-orders/${w.id}`, { headers: H })).status()).toBe(403);
  } finally {
    await tech.ctx.close();
  }
});

test('teklif: kalem silinince bağlı EN 81-20 maddesi düşer, bağlı olmayan için sorulur; bağlantı kalem kimliğiyle kaydedilir', async ({ page }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E EN81 Sitesi ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E EN81 Blok ${tag}` });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const q = await mk(page, '/api/v1/quotes', {
    type: 'REVISION',
    customerId: c.id,
    buildingId: b.id,
    elevatorIds: [e.id],
    title: 'Revizyon',
    lines: [
      { name: 'Kapı değişimi', unit: 'LUMP', quantity: '1', unitPrice: '10000' },
      { name: 'Kumanda kartı', unit: 'LUMP', quantity: '1', unitPrice: '5000' },
    ],
    en81Items: [
      { title: `Kumanda maddesi ${tag}`, color: 'RED', linePosition: 2 },
      { title: `Kapı maddesi ${tag}`, color: 'RED', linePosition: 1 },
      { title: `Engel algılama ${tag}`, color: 'YELLOW' },
    ],
  });
  const detail = await (await page.request.get(`/api/v1/quotes/${q.id}`, { headers: H })).json();
  const kumanda = (detail.lines as { id: string; name: string }[]).find((l) => l.name === 'Kumanda kartı')!;

  const patches: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PATCH' && r.url().endsWith(`/api/v1/quotes/${q.id}`)) patches.push(r.postData() ?? '');
  });
  await page.goto(`/quotes/${q.id}`);
  await page.getByRole('button', { name: 'Kapı değişimi kalemini çıkar' }).click();
  const dlg = page.getByRole('dialog', { name: 'Kalem silinsin mi?' });
  await expect(dlg).toContainText('Bu kaleme bağlı 1 EN 81-20 maddesi de teklif kapsamından çıkar.');
  // Bağlı olmayan madde sorulur; başka kaleme bağlı olan sorulmaz.
  await expect(dlg.getByText(`Engel algılama ${tag}`)).toBeVisible();
  await expect(dlg.getByText(`Kumanda maddesi ${tag}`)).toHaveCount(0);
  await dlg.getByRole('checkbox').check();
  await dlg.getByRole('button', { name: 'Kalemi sil' }).click();
  await expect(page.getByRole('listitem', { name: /Kapı maddesi/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
  await expect(page.getByText(/kaydedildi/).first()).toBeVisible();

  const after = await (await page.request.get(`/api/v1/quotes/${q.id}`, { headers: H })).json();
  expect(after.lines).toHaveLength(1);
  expect(after.en81Items).toHaveLength(1);
  expect(after.en81Items[0].title).toBe(`Kumanda maddesi ${tag}`);
  expect(after.en81Items[0].linePosition).toBe(1);
  expect(after.en81Items[0].lineId).toBe(after.lines[0].id);
  // Bağlantı sıra numarasıyla değil kalem kimliğiyle gönderildi.
  const sent = JSON.parse(patches[0]!);
  expect(sent.en81Items).toHaveLength(1);
  expect(sent.en81Items[0].lineId).toBe(kumanda.id);
  expect(sent.en81Items[0].linePosition).toBeUndefined();

  // Vazgeçilirse kalem yerinde kalır.
  await page.reload();
  await page.getByRole('button', { name: 'Kumanda kartı kalemini çıkar' }).click();
  await expect(page.getByRole('dialog', { name: 'Kalem silinsin mi?' })).toContainText('Bu kaleme bağlı 1 EN 81-20 maddesi');
  await page.getByRole('dialog').getByRole('button', { name: 'Vazgeç' }).click();
  await expect(page.getByRole('button', { name: 'Kumanda kartı kalemini çıkar' })).toBeVisible();
});

test('teklif formu: birim işçilik maliyeti adetle çarpılır (kâr önizlemesi sunucuyla aynı)', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E İşçilik Sitesi ${tag}` });
  const q = await mk(page, '/api/v1/quotes', {
    type: 'REPAIR',
    customerId: c.id,
    title: 'İşçilik',
    lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '24', unitPrice: '900', laborCost: '450' }],
  });
  const detail = await (await page.request.get(`/api/v1/quotes/${q.id}`, { headers: H })).json();
  await page.goto(`/quotes/${q.id}`);
  // Teklif formu (tasarım 28-29. tur): maliyetler düğmeyle açılır, kalem ayrıntısı açılır-kapanır.
  await page.getByRole('switch', { name: 'Maliyetleri göster' }).click();
  const details = page.getByRole('button', { name: /Kalem 1 ayrıntıları/ });
  if ((await details.getAttribute('aria-expanded')) !== 'true') await details.click();
  await expect(page.getByLabel('Birim işçilik maliyeti').first()).toBeVisible();
  // 24 × 900 = 21.600 satış, 24 × 450 = 10.800 maliyet → kâr 10.800
  await expect(page.getByText(/Kâr: ₺10\.800,00/).first()).toBeVisible();
  expect(detail.totals.profit).toBe('10800.00');
});

test('işlenemeyen saha kaydı: değişkenler dolu, ham alanlar okunur, yöntem doğru etiketli', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E İşlenemeyen Uzak ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E İşl Blok ${tag}`, latitude: 40.3, longitude: 29.05 });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const tech = await staffPage(page, browser, 'Teknisyen', `Isl${tag}`);
  try {
    const fault = await mk(page, '/api/v1/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor', assigneeId: tech.id });
    const r = await tech.page.request.post('/api/v1/field/unprocessed', {
      headers: H,
      multipart: {
        data: JSON.stringify({
          clientId: randomUUID(),
          action: 'FAULT_ARRIVE',
          method: 'POST',
          path: '/faults/arrive',
          payload: { code: e.code, method: 'QR', qrSkipReason: '', faultId: fault.id, location: HERE, clientId: randomUUID() },
          errorStatus: 400,
          errorCode: 'LOCATION_TOO_FAR',
          occurredAt: new Date(Date.now() - 600_000).toISOString(),
        }),
      },
    });
    expect(r.status(), await r.text()).toBe(201);
    const row = (await r.json()) as { id: string };

    await page.goto(`/field-unprocessed/${row.id}`);
    await expect(page.getByText(/Binaya yaklaşık [\d.]+ m uzaktasınız \(sınır \d+ m\)/)).toBeVisible();
    await expect(page.getByText('{distance}', { exact: false })).toHaveCount(0);
    const main = page.locator('main');
    await expect(main).toContainText('QR okutuldu');
    await expect(main).toContainText('Yöntem');
    await expect(main.getByText('Ödeme şekli')).toHaveCount(0);
    // Ham alan adları yalnız kapalı "Ham veri (teknik)" bölümünde kalır.
    await expect(main.getByText('faultId', { exact: true })).toHaveCount(0);
    await expect(main.getByText('qrSkipReason', { exact: true })).toHaveCount(0);
    await expect(main.getByText('clientId', { exact: true })).toHaveCount(0);
    await expect(main.getByText('QR okutulamama gerekçesi')).toBeVisible();
    await expect(main.getByRole('link', { name: fault.number }).first()).toBeVisible();
    await expect(main.getByRole('link', { name: new RegExp(e.code) }).first()).toBeVisible();
    // Uzaklık reddi bir kural reddidir (Ar-Ge tur 6 kalanları): kayıt saklanır ama ofise iş düşmez, kendiliğinden kapanır.
    await expect(main).toContainText('Kural gereği reddedildi');
    await expect(page.getByRole('button', { name: 'Kayda bağla' })).toHaveCount(0);
  } finally {
    await tech.ctx.close();
  }
});

test('elle bakım borcu: aynı ayın bakım borcu varsa uyarır, onayla yazılır; aynı dönemin ikinci elle bakım borcu yazılmaz', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Mükerrer Bakım ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Mük Blok ${tag}`, latitude: HERE.latitude, longitude: HERE.longitude });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const tech = await staffPage(page, browser, 'Teknisyen', `Muk${tag}`);
  try {
    // Bakım tamamlanır ve ücreti girilir → o ayın bakım borcu yazılır.
    const t = tech.page;
    const m = await mk(t, '/api/v1/maintenance/start', { code: e.code, method: 'QR', qrSkipReason: '', location: HERE });
    const cfg = await (await t.request.get('/api/v1/settings/maintenance', { headers: H })).json();
    const answers = Object.fromEntries((cfg.checklist as { items: { id: string }[] }[]).flatMap((g) => g.items.map((i) => [i.id, 'OK'])));
    const done = await t.request.post(`/api/v1/maintenance/${m.id}/complete`, {
      headers: H,
      multipart: { data: JSON.stringify({ answers, parts: [], managerInformed: true, completedAt: new Date().toISOString() }) },
    });
    expect(done.status(), await done.text()).toBeLessThan(300);
    const priced = await mk(page, `/api/v1/account/maintenance/${m.id}/price`, { price: '1000' });
    expect(priced.entry, JSON.stringify(priced)).toBeTruthy();

    await page.goto(`/account/customers/${c.id}`);
    const posts: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/api/v1/account/entries')) posts.push(r.postData() ?? '');
    });
    const openManual = async () => {
      await page.getByRole('button', { name: 'Elle borç / alacak' }).click();
      const d = page.getByRole('dialog', { name: 'Elle borç veya alacak' });
      await d.getByLabel('Tutar (KDV hariç)').fill('1000');
      await d.getByLabel('Açıklama').fill('Aralık bakım ücreti');
      await d.getByLabel('Gerekçe').fill('Aylık bakım');
      await d.getByLabel('Bu bir aylık bakım ücreti').check();
      return d;
    };
    const d = await openManual();
    await d.getByRole('button', { name: 'Kaydet' }).click();
    await expect(d.getByText('Bu ayın bakım borcu zaten yazılmış')).toBeVisible();
    await expect(d).toContainText(priced.entry.number);
    const first = JSON.parse(posts[0]!);
    expect(first.maintenancePeriod).toMatch(/^\d{4}-\d{2}$/);
    expect(first.clientId).toMatch(/^[0-9a-f-]{36}$/);
    expect(first.confirmDuplicate).toBeUndefined();
    await d.getByRole('button', { name: 'Yine de yaz' }).click();
    await expect(d).toBeHidden();
    expect(JSON.parse(posts[1]!).confirmDuplicate).toBe(true);
    expect(JSON.parse(posts[1]!).clientId).toBe(first.clientId);

    // Aynı dönem için ikinci elle bakım borcu: onay seçeneği yok, açık hata.
    const d2 = await openManual();
    await d2.getByRole('button', { name: 'Kaydet' }).click();
    await expect(d2.getByRole('alert')).toContainText('elle bakım borcu zaten yazılmış');
    await expect(d2.getByRole('button', { name: 'Yine de yaz' })).toHaveCount(0);
    await d2.getByRole('button', { name: 'Vazgeç' }).click();
  } finally {
    await tech.ctx.close();
  }
});

test('cari ekstre PDF: Türkçe karakterli ad indirilir (dosya adı sunucudan, filename*)', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  // Başsız test tarayıcısı ASCII dışı indirme adını "download"a çeviriyor (ortam kısıtı); bu yüzden indirme
  // bağlantısına verilen ad da kaydedilir. ASCII adlı caride gerçek indirme adı ayrıca doğrulanır.
  await page.addInitScript(() => {
    const w = window as unknown as { __names: string[] };
    w.__names = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      if (this.download) w.__names.push(this.download);
      return click.call(this);
    };
  });
  const c = await mk(page, '/api/v1/customers', { name: `E2E Yeşilvadi Şişli ${tag}` });
  await page.goto(`/account/customers/${c.id}`);
  const res = await page.request.get(`/api/v1/account/customers/${c.id}/statement.pdf`, { headers: H });
  expect(res.status()).toBe(200);
  const cd = res.headers()['content-disposition'] ?? '';
  expect(cd).toContain("filename*=UTF-8''");
  const expected = decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(cd)![1]!);
  expect(expected).toContain('Yeşilvadi-Şişli');
  const download = page.waitForEvent('download');
  // PDF düğmesi menü açar; İndir seçilir.
  await page.getByRole('button', { name: 'PDF ekstre' }).click();
  await page.getByRole('menuitem', { name: 'İndir' }).click();
  await download;
  expect(await page.evaluate(() => (window as unknown as { __names: string[] }).__names.at(-1))).toBe(expected);

  const ascii = await mk(page, '/api/v1/customers', { name: `E2E Ekstre Ascii ${tag}` });
  await page.goto(`/account/customers/${ascii.id}`);
  const cd2 = (await page.request.get(`/api/v1/account/customers/${ascii.id}/statement.pdf`, { headers: H })).headers()['content-disposition'] ?? '';
  const d2 = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PDF ekstre' }).click();
  await page.getByRole('menuitem', { name: 'İndir' }).click();
  expect((await d2).suggestedFilename()).toBe(/filename="([^"]+)"/.exec(cd2)![1]);
});

test('elle yazılan parça "Ekle"ye basılmadan kutudan çıkılınca listeye eklenir', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Elle Parça ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Elle Blok ${tag}`, latitude: HERE.latitude, longitude: HERE.longitude });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const tech = await staffPage(page, browser, 'Teknisyen', `Elle${tag}`);
  try {
    const t = tech.page;
    const fault = await mk(page, '/api/v1/faults', { elevatorId: e.id, description: 'Kabin ışığı yanmıyor', assigneeId: tech.id });
    await mk(t, '/api/v1/faults/arrive', { code: e.code, method: 'QR', qrSkipReason: '', location: HERE, faultId: fault.id });
    await t.goto(`/field/faults/${fault.id}`);
    // Telefonda parça bölümü kapalı gelir (ekran-telefon-06): önce açılır.
    await t.getByRole('button', { name: /^Kullanılan parçalar/ }).click();
    await t.getByRole('button', { name: 'Listede yok, elle yaz' }).click();
    await t.getByLabel('Parça adı').fill(`LED kabin lambası ${tag}`);
    // "Ekle"ye basmadan başka bir alana geçilir (eskiden parça sessizce kayboluyordu).
    await t.getByLabel('Not', { exact: true }).click();
    await expect(t.getByText(`LED kabin lambası ${tag}`)).toBeVisible();
    await expect(t.getByText('Elle yazıldı · stoktan düşmez')).toBeVisible();
    // Taslakta kalır (sayfa yenilense de).
    await t.reload();
    await expect(t.getByText(`LED kabin lambası ${tag}`)).toBeVisible();
  } finally {
    await tech.ctx.close();
  }
});
