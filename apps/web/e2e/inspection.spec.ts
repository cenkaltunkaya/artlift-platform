import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone, pickTechnician } from './helpers';

const H = { 'x-requested-with': 'artlift' };
test.use({ actionTimeout: 15_000 });

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

const isoDay = (offset = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offset * 86_400_000));
const trDay = (iso: string) => new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeZone: 'Europe/Istanbul' }).format(new Date(`${iso}T12:00:00Z`));
const plusYear = (iso: string) => `${Number(iso.slice(0, 4)) + 1}${iso.slice(4)}`;

/** Gerçek bir küçük fotoğraf (tarayıcının çizdiği PNG): rapor/etiket fotoğrafı yerine. */
async function photo(page: Page, name = 'rapor.png') {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 48;
    c.height = 32;
    const x = c.getContext('2d')!;
    x.fillStyle = '#e2b200';
    x.fillRect(0, 0, 48, 32);
    x.fillStyle = '#231f20';
    x.fillRect(6, 6, 20, 4);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  return { name, mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') };
}

/** Ofisin açtığı personel: geçici şifreyle girip yeni şifre belirler. */
async function staffPage(owner: Page, browser: Browser, roleName: string, firstName: string) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const role = roles.find((r) => r.name === roleName)!;
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName, lastName: 'E2E', phone, roleAssignments: [{ roleId: role.id }] });
  const ctx = await browser.newContext({ locale: 'tr-TR', ...(roleName === 'Teknisyen' ? { viewport: { width: 390, height: 844 } } : {}) });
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
  return { page: p, ctx, id: created.id as string, name: `${firstName} E2E` };
}

/** Portal kişisi (bina yöneticisi veya sakin): davet koduyla kayıt, ofis onayı, giriş. */
async function portalPage(owner: Page, browser: Browser, buildingId: string, roleKey: 'building_manager' | 'resident', tag: string) {
  const inv = await mk(owner, '/api/v1/invite-codes', { scopeType: 'BUILDING', scopeId: buildingId, roleKey });
  const phone = randomPhone();
  const reg = await owner.request.post('/api/v1/public/portal/register', {
    headers: H,
    data: { code: inv.code, firstName: roleKey === 'resident' ? 'Sakin' : 'Yönetici', lastName: `D${tag}`, phone, password: 'Portal2026x', kvkk: true },
  });
  expect(reg.status(), await reg.text()).toBe(201);
  const list = await (await owner.request.get(`/api/v1/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`, { headers: H })).json();
  expect((await owner.request.post(`/api/v1/portal/approvals/${list[0].id}/approve`, { headers: H, data: {} })).status()).toBeLessThan(300);
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  await p.goto('/login');
  await p.getByLabel('Telefon numarası').fill(phone);
  await p.getByLabel('Şifre', { exact: true }).fill('Portal2026x');
  await p.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(p).toHaveURL(/\/portal$/, { timeout: 15_000 });
  return { page: p, ctx };
}

const E2E_BODY = 'E2E Muayene A.Ş.';

/** Muayene kuruluşu artık açılır listeden seçilir: e2e kuruluşu listede yoksa eklenir (diğer ayarlar korunur). */
async function ensureBody(page: Page) {
  const cur = await (await page.request.get('/api/v1/settings/inspections', { headers: H })).json();
  if (cur.bodies.includes(E2E_BODY)) return cur;
  const r = await page.request.put('/api/v1/settings/inspections', { headers: H, data: { ...cur, bodies: [...cur.bodies, E2E_BODY] } });
  expect(r.status(), await r.text()).toBe(200);
  return r.json();
}

async function setup(page: Page, tag: string, extra: object = {}) {
  const c = await mk(page, '/api/v1/customers', { name: `E2E Denetim Sitesi ${tag}`, phone: randomPhone(), smsEnabled: true });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Denetim Blok ${tag}`, managerName: 'Deniz', managerPhone: randomPhone() });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Yolcu ${tag}`, ...extra });
  return { c, b, e };
}

test('ofis sarı etiketli denetim girer, 2 kusur ekler; asansör kartı sarı görünür; kusurdan revizyon teklifi açılır', async ({ page }) => {
  test.setTimeout(180_000);
  const tag = `d${randomUUID().slice(0, 8)}`;
  await loginOwner(page);
  const settings = await (await page.request.get('/api/v1/settings/work-orders', { headers: H })).json();
  const en81 = settings.en81Items[0] as { id: string; title: string };
  const task = settings.customerTaskTemplates[0] as { id: string; title: string };
  const { e } = await setup(page, tag);
  await ensureBody(page);
  const today = isoDay();

  await page.goto(`/inspections/new?elevator=${e.id}`);
  await expect(page.getByText(`Yolcu ${tag}`).first()).toBeVisible();
  await page.getByRole('radio', { name: 'Sarı' }).click();
  // Geçerlilik ve kusur giderme son tarihi kendiliğinden dolar.
  await expect(page.getByLabel('Etiket geçerlilik bitişi')).toHaveValue(plusYear(today));
  await expect(page.getByLabel('Kusur giderme son tarihi')).not.toHaveValue('');
  await page.getByLabel('Muayene kuruluşu').selectOption(E2E_BODY);
  await page.getByLabel('Rapor numarası').fill(`R-${tag}`);
  await page.getByLabel('İç not').fill(`GİZLİ İÇ NOT ${tag}`);
  await page.locator('input[type=file]').setInputFiles(await photo(page));
  await expect(page.getByText(/rapor\.jpg/)).toBeVisible();
  await page.getByRole('button', { name: 'Kaydet ve kusurlara geç' }).click();

  // Kusur adımı: pencere kendiliğinden açılır.
  await expect(page).toHaveURL(/\/inspections\/[0-9a-f-]+\?defects=1/);
  const dlg = page.getByRole('dialog', { name: 'Kusur ekle' });
  await dlg.getByRole('checkbox', { name: en81.title }).first().check();
  await dlg.getByRole('tab', { name: 'Müşteriye ait' }).click();
  await dlg.getByRole('checkbox', { name: task.title }).check();
  await dlg.getByRole('button', { name: '2 kusur ekle' }).click();
  await expect(dlg).toBeHidden();
  const defects = page.getByRole('list', { name: 'Kusur listesi' });
  await expect(defects.getByRole('listitem')).toHaveCount(2);
  await expect(defects.getByRole('listitem', { name: task.title })).toContainText('Müşteriye ait');
  const inspectionUrl = page.url().split('?')[0]!;

  // Asansör kartı: etiket denetim kaydından gelir (sarı + geçerlilik bitişi).
  await page.goto(`/elevators/${e.id}`);
  const card = page.locator('div.rounded-xl', { has: page.getByRole('heading', { name: 'Yıllık denetim ve etiket' }) });
  await expect(card).toContainText('Sarı');
  await expect(card).toContainText(trDay(plusYear(today)));
  await expect(card).toContainText('Geçerli');
  // Elle etiket düzenleme kaldırıldı.
  await expect(page.getByLabel('Etiket geçerlilik tarihi')).toHaveCount(0);

  // Kusuru seçip revizyon teklifi hazırla → taslak teklif kusurla açılır.
  await page.goto(inspectionUrl);
  await page.getByRole('checkbox', { name: `Seç: ${en81.title}` }).check();
  await page.getByRole('button', { name: 'Revizyon teklifi hazırla' }).click();
  await expect(page).toHaveURL(/\/quotes\/[0-9a-f-]+$/, { timeout: 15_000 });
  await expect(page.getByText(en81.title).first()).toBeVisible();
  await expect(page.getByText('Hazırlanıyor').first()).toBeVisible();

  // Kusur artık teklife bağlı; ikinci teklifte uyarı çıkar.
  await page.goto(inspectionUrl);
  await expect(page.getByRole('list', { name: 'Kusur listesi' }).getByRole('listitem', { name: en81.title }).getByRole('link', { name: /TKL-/ })).toBeVisible();
});

test('randevu verilir, teknisyen görür; teknisyen sonucu çekimsiz girer, çekim gelince gider; ofis onaylayınca etiket değişir', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const tag = `d${randomUUID().slice(0, 8)}`;
  await loginOwner(page);
  const tech = await staffPage(page, browser, 'Teknisyen', `Denetci${tag.slice(1, 5)}`);
  const { e, b } = await setup(page, tag, { maintenanceTechnicianId: tech.id });

  // Ofis: genel görünümden randevu ver (SMS önizlemesi gizlenmiş numarayı gösterir).
  await page.goto('/inspections');
  await page.getByRole('searchbox', { name: 'Asansör, bina veya cari ara' }).fill(tag);
  const row = page.getByRole('list', { name: 'Etiketler' }).getByRole('listitem').filter({ hasText: `Yolcu ${tag}` });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'Randevu ver' }).click();
  const dlg = page.getByRole('dialog', { name: 'Denetim randevusu ver' });
  await dlg.getByLabel('Tarih', { exact: true }).fill(isoDay(3));
  await dlg.getByLabel('Saat aralığı').fill('10:00–12:00');
  await pickTechnician(page, dlg.getByLabel('Eşlik edecek teknisyen'), tech.name);
  await dlg.getByRole('checkbox', { name: 'Bina yöneticisine SMS ile bildir' }).check();
  await expect(dlg.getByText('SMS şu numaraya gidecek:')).toBeVisible();
  await dlg.getByRole('button', { name: 'Randevuyu kaydet' }).click();
  await expect(dlg).toBeHidden();
  await expect(row).toContainText('10:00–12:00');

  // Teknisyen: randevusunu görür, sonucu çekimsiz girer.
  const t = tech.page;
  await t.goto('/field/inspections');
  await expect(t.getByRole('heading', { name: 'Denetimlerim', level: 1 })).toBeVisible();
  // Teknisyen ofis denetim listesini menüde görmez; başka asansöre kayıt giremez (sunucu 404).
  await t.getByRole('button', { name: 'Menüyü aç' }).click();
  await expect(t.getByRole('dialog').getByRole('link', { name: 'Denetimlerim' })).toBeVisible();
  await expect(t.getByRole('dialog').getByRole('link', { name: 'Denetim ve etiketler' })).toHaveCount(0);
  await t.keyboard.press('Escape');
  const other = await setup(page, `${tag}x`);
  const denied = await t.request.post('/api/v1/inspections/record', {
    headers: H,
    multipart: { data: JSON.stringify({ clientId: randomUUID(), elevatorId: other.e.id, inspectedOn: isoDay(), labelColor: 'GREEN' }), files: await photo(t) },
  });
  expect(denied.status()).toBe(404);
  await expect(t.getByText(b.name).first()).toBeVisible();
  await expect(t.getByText(trDay(isoDay(3))).first()).toBeVisible();
  await t.getByRole('link', { name: new RegExp(`Yolcu ${tag}: denetim sonucu gir`) }).click();
  await t.getByRole('radio', { name: 'Yeşil' }).click();
  await expect(t.getByLabel('Denetim tarihi')).toHaveValue(isoDay());
  await expect(t.getByRole('button', { name: 'Gönder' })).toBeDisabled();
  await t.getByTestId('inspection-camera').setInputFiles(await photo(t, 'etiket.png'));
  await expect(t.getByRole('img', { name: 'Fotoğraf 1' })).toBeVisible();
  await tech.ctx.setOffline(true);
  await t.getByRole('button', { name: 'Gönder' }).click();
  await expect(t.getByText('Telefonda bekliyor')).toBeVisible();
  await tech.ctx.setOffline(false);
  await t.getByRole('link', { name: 'Denetimlerime dön' }).click();
  // 24.12.2026: gönderimi panel kabuğu da yapabilir ("Bekleyen 1 işlem gönderildi.").
  await expect(t.getByText(/1 kayıt gönderildi|Bekleyen 1 işlem gönderildi/)).toBeVisible({ timeout: 20_000 });
  await expect(t.getByText(/telefonda gönderilmeyi bekliyor/)).toHaveCount(0);
  await expect(t.getByText('Onay bekliyor').first()).toBeVisible();

  // Onaylanmadan asansör etiketi değişmez.
  const before = await (await page.request.get(`/api/v1/elevators/${e.id}`, { headers: H })).json();
  expect(before.labelColor).toBe('NONE');

  // Ofis onaylar → etiket yeşil.
  await page.goto('/inspections?tab=pending');
  await page.getByRole('link', { name: new RegExp(`Yolcu ${tag}`) }).click();
  await expect(page.getByText('Bu kayıt sahadan geldi')).toBeVisible();
  await page.getByRole('button', { name: 'Onayla' }).first().click();
  await page.getByRole('dialog', { name: 'Denetim kaydını onayla' }).getByRole('button', { name: 'Onayla' }).click();
  await expect(page.getByText('Kayıt onaylandı.')).toBeVisible();
  await page.goto(`/elevators/${e.id}`);
  const card = page.locator('div.rounded-xl', { has: page.getByRole('heading', { name: 'Yıllık denetim ve etiket' }) });
  await expect(card).toContainText('Yeşil');
  await expect(card).toContainText(trDay(plusYear(isoDay())));
  await tech.ctx.close();
});

test('portal: bina yöneticisi denetimi ve kusurları görür (iç not yok); sakin yalnızca etiketi görür', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const tag = `d${randomUUID().slice(0, 8)}`;
  await loginOwner(page);
  const { e, b } = await setup(page, tag);
  const settings = await (await page.request.get('/api/v1/settings/work-orders', { headers: H })).json();
  const en81 = settings.en81Items[1] as { id: string; title: string };
  const created = await page.request.post('/api/v1/inspections', {
    headers: H,
    multipart: {
      data: JSON.stringify({ elevatorId: e.id, inspectedOn: isoDay(-2), labelColor: 'YELLOW', bodyName: 'E2E Kuruluş', reportNo: `R-${tag}`, note: `GİZLİ İÇ NOT ${tag}` }),
      files: await photo(page),
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const ins = await created.json();
  const withDefects = await mk(page, `/api/v1/inspections/${ins.id}/defects`, {
    defects: [
      { en81ItemId: en81.id, note: `KUSUR NOTU ${tag}` },
      { title: `Serbest kusur ${tag}`, color: 'BLUE', responsibility: 'CUSTOMER', note: '' },
    ],
  });
  const free = withDefects.defects.find((d: { title: string }) => d.title.startsWith('Serbest'));
  expect((await page.request.patch(`/api/v1/inspections/${ins.id}/defects/${free.id}`, { headers: H, data: { status: 'DECLINED', declineReason: `GEREKÇE ${tag}` } })).status()).toBe(200);
  // Ofisten randevu (yöneticiye görünür).
  await mk(page, '/api/v1/inspections/appointments', { elevatorId: e.id, plannedOn: isoDay(5), timeWindow: '09:00' });

  const manager = await portalPage(page, browser, b.id, 'building_manager', tag);
  const m = manager.page;
  await m.goto(`/portal/elevators/${e.id}`);
  await expect(m.getByRole('heading', { name: 'Periyodik kontrol' })).toBeVisible();
  await expect(m.getByText('Sarı').first()).toBeVisible();
  await expect(m.getByText(trDay(isoDay(5)), { exact: false })).toBeVisible();
  await expect(m.getByText('Denetim geçmişi')).toBeVisible();
  await m.getByRole('link', { name: new RegExp(ins.number) }).click();
  await expect(m.getByRole('heading', { level: 1 })).toContainText('Denetim:');
  await expect(m.getByText(en81.title)).toBeVisible();
  await expect(m.getByText(`Serbest kusur ${tag}`)).toBeVisible();
  await expect(m.getByText('Müşteri yaptırmıyor')).toBeVisible();
  await expect(m.getByRole('img', { name: 'Fotoğraf 1' })).toBeVisible();
  const html = await m.content();
  expect(html).not.toContain(`GİZLİ İÇ NOT ${tag}`);
  expect(html).not.toContain(`GEREKÇE ${tag}`);
  expect(html).not.toContain(`KUSUR NOTU ${tag}`);
  await manager.ctx.close();

  const resident = await portalPage(page, browser, b.id, 'resident', tag);
  const r = resident.page;
  await r.goto(`/portal/elevators/${e.id}`);
  await expect(r.getByRole('heading', { name: 'Periyodik kontrol' })).toBeVisible();
  await expect(r.getByText('Sarı').first()).toBeVisible();
  await expect(r.getByText('Denetim geçmişi')).toHaveCount(0);
  await expect(r.getByText('Denetim randevusu')).toHaveCount(0);
  expect((await r.request.get(`/api/v1/portal/inspections?elevatorId=${e.id}`, { headers: H })).status()).toBe(403);
  await resident.ctx.close();
});

test('ayarlarda ilçeye muayene kuruluşu atanır; o ilçedeki binanın asansörüne denetim girerken kuruluş kendiliğinden seçili gelir', async ({ page }) => {
  test.setTimeout(120_000);
  const tag = `d${randomUUID().slice(0, 8)}`;
  await loginOwner(page);
  const before = await ensureBody(page);
  const district = 'Keles';
  const shots = process.env.SHOTS_DIR;
  try {
    // Ayarlar > Yıllık denetim: 17 ilçe alfabetik; Keles'e e2e kuruluşu seçilir ve kaydedilir.
    await page.goto('/settings#inspections');
    const card = page.locator('#inspections');
    await expect(card.getByRole('heading', { name: 'İlçelere göre muayene kuruluşu' })).toBeVisible();
    const rows = card.getByTestId('district-bodies').getByRole('listitem');
    await expect(rows).toHaveCount(17);
    await expect(rows.first()).toContainText('Büyükorhan');
    await expect(rows.last()).toContainText('Yıldırım');
    const keles = card.getByLabel(district, { exact: true });
    await keles.selectOption(E2E_BODY);
    await card.getByRole('button', { name: 'Kaydet' }).click();
    await expect(page.getByText('Denetim ayarları kaydedildi.')).toBeVisible();
    await page.reload();
    await expect(page.locator('#inspections').getByLabel(district, { exact: true })).toHaveValue(E2E_BODY);
    if (shots) {
      const section = page.locator('#inspections').getByRole('region', { name: 'İlçelere göre muayene kuruluşu' });
      await section.screenshot({ path: `${shots}/ayarlar-masaustu.png` });
      await page.setViewportSize({ width: 390, height: 844 });
      await section.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${shots}/ayarlar-telefon.png` });
      await page.setViewportSize({ width: 1280, height: 800 });
    }

    // Binası Keles'te olan asansöre ofis denetim kaydı: kuruluş kendiliğinden seçili, değiştirilebilir.
    const c = await mk(page, '/api/v1/customers', { name: `E2E İlçe Sitesi ${tag}`, phone: randomPhone() });
    const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E İlçe Blok ${tag}`, district: 'KELES' });
    const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Yolcu ${tag}` });
    await page.goto(`/inspections/new?elevator=${e.id}`);
    await expect(page.getByText(`Yolcu ${tag}`).first()).toBeVisible();
    const body = page.getByLabel('Muayene kuruluşu');
    await expect(body).toHaveValue(E2E_BODY);
    if (shots) {
      await body.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: `${shots}/form-masaustu.png` });
      await page.setViewportSize({ width: 390, height: 844 });
      await body.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: `${shots}/form-telefon.png` });
      await page.setViewportSize({ width: 1280, height: 800 });
    }
    await body.selectOption('');
    await expect(body).toHaveValue('');

    // İlçesi eşlenmemiş binada alan boş kalır.
    const b2 = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E İlçe Blok2 ${tag}` });
    const e2 = await mk(page, '/api/v1/elevators', { buildingId: b2.id, name: `Yük ${tag}` });
    await page.goto(`/inspections/new?elevator=${e2.id}`);
    await expect(page.getByText(`Yük ${tag}`).first()).toBeVisible();
    await expect(page.getByLabel('Muayene kuruluşu')).toHaveValue('');
  } finally {
    // Geliştirme verisi bozulmasın: Keles eşlemesi eski haline döner.
    const cur = await (await page.request.get('/api/v1/settings/inspections', { headers: H })).json();
    const districtBodies = { ...cur.districtBodies };
    if (before.districtBodies[district]) districtBodies[district] = before.districtBodies[district];
    else delete districtBodies[district];
    await page.request.put('/api/v1/settings/inspections', { headers: H, data: { ...cur, districtBodies } });
  }
});
