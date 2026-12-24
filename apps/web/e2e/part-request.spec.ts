import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * Ek istekler 1 — sahadan acil parça talebi ve en çok arıza yapan asansörler (docs/01 "Ek istekler 1 kararları").
 * Teknisyen telefon ekranında (390 px) çalışır; konum izni grantPermissions ile verilir (başsız Chromium bildirim
 * iznini reddeder, bu akış bildirim iznine dayanmaz).
 */
const H = { 'x-requested-with': 'artlift' };
test.use({ actionTimeout: 15_000 });

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

/** Ofisin açtığı teknisyen: telefon ekranı, konum izni; geçici şifreyle girip yeni şifre belirler. */
async function technicianPage(owner: Page, browser: Browser, firstName: string) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as {
    id: string;
    name: string;
  }[];
  const role = roles.find((r) => r.name === 'Teknisyen')!;
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', {
    firstName,
    lastName: 'E2E',
    phone,
    roleAssignments: [{ roleId: role.id }],
  });
  const geolocation = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
  const ctx = await browser.newContext({
    locale: 'tr-TR',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    geolocation,
  });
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

/** Teknisyen hiçbir ekranda fiyat görmez: sayfa metninde ₺/TL ya da kartın satış fiyatı yoktur. */
async function expectNoPrice(p: Page) {
  const text = await p.locator('body').innerText();
  expect(text).not.toMatch(/₺|\bTL\b|TRY/);
  expect(text).not.toContain('1.500');
}

test('teknisyen parça ister → ofis fiyatlayıp gönderir → telefonla onay işlenir → parça kapatma formunda hazır gelir', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const material = `E2E Kapı dedektörü ${tag}`;
  await mk(page, '/api/v1/materials', {
    name: material,
    unit: 'PIECE',
    salePrice: 1500,
    vatRate: 20,
    purchasePrice: 900,
  });
  const c = await mk(page, '/api/v1/customers', { name: `E2E Parça Sitesi ${tag}` });
  const building = `E2E Parça Blok ${tag}`;
  // 19.12.2026: binanın konumu ofiste girilmiş (konumsuz binada önce "ilk konum kaydı" penceresi çıkar; ayrı test: location-first.spec).
  const b = await mk(page, '/api/v1/buildings', {
    customerId: c.id,
    name: building,
    latitude: 40.2219,
    longitude: 28.9667,
    managerName: 'Mehmet Yılmaz',
    managerPhone: '0532 111 22 12',
  });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'A asansörü' });
  const tech = await technicianPage(page, browser, `Parca${tag.slice(2)}`);
  const fault = await mk(page, '/api/v1/faults', {
    elevatorId: e.id,
    description: 'Kapı kapanmıyor',
    assigneeId: tech.id,
  });
  const t = tech.page;

  try {
    // 1) Teknisyen sahaya varır (QR bağlantısı), "Parça ekle" → parça seçer → not → "Onaya gönder".
    await t.goto(`/field/scan?mode=fault&fault=${fault.id}&code=${e.code}`);
    await expect(t).toHaveURL(new RegExp(`/field/faults/${fault.id}$`), { timeout: 30_000 });
    await t.getByRole('button', { name: 'Parça ekle' }).click();
    await expect(t.getByRole('heading', { name: 'Parça ekle' })).toBeVisible();
    const send = t.getByRole('button', { name: 'Onaya gönder' });
    await expect(send).toBeDisabled();
    await t.getByLabel('Parça ara (ad, kod)').fill(material);
    await t
      .getByRole('list', { name: 'Parça listesi' })
      .getByRole('button', { name: new RegExp(material) })
      .click();
    await t.getByRole('button', { name: 'Listeyi kapat' }).click();
    await t.getByLabel('Kısa not (isteğe bağlı)').fill('Kapı dedektörü yanmış');
    await expectNoPrice(t);
    await send.click();
    await expect(t.getByText('Gönderildi, ofis fiyatlıyor.').first()).toBeVisible();
    const card = t.getByTestId('part-request');
    await expect(card.getByText('Fiyat bekliyor')).toBeVisible();
    await expect(card.getByText(new RegExp(`${material} × 1`))).toBeVisible();
    await expectNoPrice(t);

    // 2) Onay beklerken "Sonra döneceğim": arıza açık kalır, teknisyen listeye döner.
    await t.getByRole('button', { name: 'Sonra döneceğim' }).click();
    await t.getByRole('dialog').getByRole('button', { name: 'Sonra döneceğim' }).click();
    await expect(t).toHaveURL(/\/field\/faults$/);
    await expect(t.locator('li', { hasText: building }).getByText('Parça onayı bekliyor')).toBeVisible();

    // 3) Ofis: ana sayfada kırmızı şerit ve köşede uyarı kutusu; şeritten talep ekranı.
    await page.goto('/');
    const strip = page.getByRole('region', { name: 'Acil parça talepleri' });
    await expect(strip).toBeVisible();
    await expect(strip.getByText(/acil parça talebi/i).first()).toBeVisible();
    // Ana sayfada talep tek kez, kırmızı kartta görünür (gorsel-08); diğer sayfalarda üst uyarı durur.
    const alert = page.getByRole('alert').filter({ hasText: 'Talebi aç' });
    await expect(alert).toHaveCount(0);
    await page.goto('/customers');
    await expect(alert).toBeVisible();
    await page.goto('/');
    await strip
      .getByRole('link', { name: new RegExp(building) })
      .first()
      .click();
    await expect(page).toHaveURL(/\/part-requests\/[0-9a-f-]+$/);
    await expect(page.getByRole('heading', { level: 1, name: `${building} – A asansörü` })).toBeVisible();
    await expect(page.getByText('Kapı dedektörü yanmış')).toBeVisible();
    // Fiyat ve KDV malzeme kartından hazır gelir.
    const line = page.getByTestId('quote-line').first();
    await expect(line.getByLabel('Birim fiyat')).toHaveValue('1.500,00');
    await expect(line.getByLabel('KDV %')).toHaveValue('20');
    await page.getByRole('button', { name: 'Ben bakıyorum' }).click();
    await expect(page.getByText('Talep sizde; diğer ekranlarda adınız görünür.')).toBeVisible();
    await expect(page.getByText('SMS şu numaraya gidecek:')).toBeVisible();
    await page.getByRole('button', { name: 'Teklifi gönder' }).click();
    await expect(page.getByText(/Teklif gönderildi/).first()).toBeVisible();
    await expect(page.getByText('Müşteriye gönderildi').first()).toBeVisible();
    await expect(page.getByText('Gönderilen teklif')).toBeVisible();

    // 4) Ofis telefonla onayı müşteri adına işler: ad ve sıfat olmadan kaydedemez.
    await page.getByRole('button', { name: 'Müşteri kararını işle' }).click();
    const dec = page.getByRole('dialog');
    await dec.getByRole('radio', { name: 'Onayladı' }).click();
    await dec.getByRole('radio', { name: 'Telefon', exact: true }).click();
    const save = dec.getByRole('button', { name: 'Kararı kaydet' });
    await expect(save).toBeDisabled();
    await expect(dec.getByText(/onay verenin adı ve sıfatı zorunludur/)).toBeVisible();
    await dec.getByLabel('Adı soyadı').fill('Mehmet Yılmaz');
    await expect(save).toBeDisabled();
    await dec.getByRole('radio', { name: 'Bina yöneticisi' }).click();
    await save.click();
    await expect(page.getByText('Karar kaydedildi: Onaylandı')).toBeVisible();
    await expect(page.getByText('Onaylandı', { exact: true }).first()).toBeVisible();
    // Teklifte onay veren kişi görünür.
    await page.getByRole('link', { name: /TKL-\d{4}-\d{4}/ }).click();
    await expect(page.getByText('Mehmet Yılmaz (Bina yöneticisi)')).toBeVisible();

    // 5) Teknisyen: talep "Onaylandı"; yeniden varınca parça kapatma formunda hazır; hiçbir yerde fiyat yok.
    await t.goto(`/field/faults/${fault.id}`);
    await expect(t.getByTestId('part-request').getByText('Onaylandı', { exact: true }).first()).toBeVisible();
    // 19.12 (Cenk): adım çizgisi ve yeşil "değişimi yapabilirsiniz" kutusu.
    await expect(t.getByTestId('part-request').getByTestId('parts-steps')).toContainText('Müşteriye gönderildi');
    await expect(t.getByTestId('part-request').getByRole('status')).toContainText('değişimi yapabilirsiniz');
    await expectNoPrice(t);
    await t.goto(`/field/scan?mode=fault&fault=${fault.id}&code=${e.code}`);
    await expect(t).toHaveURL(new RegExp(`/field/faults/${fault.id}$`), { timeout: 30_000 });
    await expect(t.getByText('Onaylanan parça forma eklendi.', { exact: false })).toBeVisible();
    await expect(t.getByLabel(`${material} miktarı`, { exact: true })).toHaveValue('1');
    await expectNoPrice(t);
    await t.getByRole('radio', { name: 'Çalışıyor' }).click();
    await t.getByRole('radio', { name: 'Olağan', exact: true }).click();
    await t.getByRole('switch', { name: 'Yönetici / sorumlu bilgilendirildi' }).click();
    await t.getByRole('button', { name: 'Arızayı kapat' }).click();
    await t.getByRole('dialog').getByRole('button', { name: 'Arızayı kapat' }).click();
    await expect(t.getByText(/Arıza kapatıldı: AR-\d{4}-\d{4}/).first()).toBeVisible();
    await expect(t.getByTestId('part-request').getByText('Takıldı', { exact: true })).toBeVisible();
    await expectNoPrice(t);

    // 6) Teknisyen ofis sayfalarına giremez (arayüz uyarısı + sunucu 403).
    for (const path of ['/faults/stats', '/part-requests']) {
      await t.goto(path);
      await expect(t.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
    }
    expect((await t.request.get('/api/v1/faults/stats/top', { headers: H })).status()).toBe(403);
    expect((await t.request.get('/api/v1/fault-part-requests', { headers: H })).status()).toBe(403);
  } finally {
    await tech.ctx.close();
    // Köşedeki uyarı kutusu sonraki testlerde ekranı örtmesin.
    await page.request.post('/api/v1/notifications/read-all', { headers: H });
  }
});

test('en çok arıza yapan asansörler: ana sayfa kartı, tümünü göster, binaya göre topla, asansörün arıza listesi', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const customer = `E2E Sayım Cari ${tag}`;
  const c = await mk(page, '/api/v1/customers', { name: customer });
  const building = `E2E Sayım Blok ${tag}`;
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: building });
  const e1 = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const e2 = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yük' });
  const open = (elevatorId: string, trapped = false) =>
    mk(page, '/api/v1/faults', { elevatorId, description: 'Kabin sarsıntılı', trapped });
  await open(e1.id, true);
  await open(e1.id);
  await open(e1.id);
  await open(e2.id);
  // İptal edilen arıza sayılmaz.
  const cancelled = await open(e1.id);
  expect(
    (
      await page.request.post(`/api/v1/faults/${cancelled.id}/cancel`, {
        headers: H,
        data: { reason: 'Mükerrer kayıt' },
      })
    ).status(),
  ).toBeLessThan(300);

  await page.goto('/');
  const card = page.getByTestId('top-faults');
  await expect(card.getByRole('heading', { name: 'En çok arıza yapan asansörler' })).toBeVisible();
  await expect(card.getByText('İptaller ve kullanıcı hatası sayılmaz.')).toBeVisible();
  await card.getByRole('link', { name: 'Tümünü göster' }).click();
  await expect(page).toHaveURL(/\/faults\/stats$/);
  await expect(page.getByRole('heading', { level: 1, name: 'En çok arıza yapan asansörler' })).toBeVisible();

  // Cari süzgeci: yalnız bu carinin iki asansörü.
  await page.getByLabel('Cari', { exact: true }).fill(customer);
  await page.getByRole('button', { name: customer }).click();
  await expect(page).toHaveURL(/customerId=/);
  const row1 = page.locator('tbody tr', { hasText: e1.code });
  await expect(row1.locator('td').nth(5)).toHaveText('3');
  await expect(row1.locator('td').nth(6)).toHaveText('1');
  await expect(page.locator('tbody tr', { hasText: e2.code }).locator('td').nth(5)).toHaveText('1');
  await expect(page.locator('tbody tr')).toHaveCount(2);

  // Sütuna göre sıralama: toplam artan → Yük önce.
  await page.getByRole('button', { name: 'Toplam', exact: true }).click();
  await expect(page.getByRole('columnheader', { name: 'Toplam', exact: true })).toHaveAttribute(
    'aria-sort',
    'ascending',
  );
  await expect(page.locator('tbody tr').first()).toContainText(e2.code);

  // Binaya göre topla: iki asansörün toplamı ve "2 asansör".
  await page.getByRole('button', { name: 'Binaya göre topla' }).click();
  const brow = page.locator('tbody tr', { hasText: building });
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(brow).toContainText('2 asansör');
  await expect(brow.locator('td').nth(4)).toHaveText('4');
  await page.getByRole('button', { name: 'Binaya göre topla' }).click();

  // Satırdan o asansörün o dönemdeki arıza listesi: sayı satırla aynı.
  await page.locator('tbody tr', { hasText: e1.code }).getByRole('link').click();
  await expect(page).toHaveURL(
    new RegExp(
      `/faults\\?tab=all&elevatorId=${e1.id}&from=\\d{4}-\\d{2}-\\d{2}&to=\\d{4}-\\d{2}-\\d{2}&counted=true`,
    ),
  );
  await expect(page.getByTestId('fault-count')).toHaveText('3 arıza listeleniyor');
  await expect(page.getByRole('tab', { name: 'Tümü' })).toHaveAttribute('aria-selected', 'true');
});

/** Bina yöneticisi: davet koduyla kayıt, ofis onayı, giriş. */
async function managerPage(owner: Page, browser: Browser, buildingId: string, tag: string) {
  const inv = await mk(owner, '/api/v1/invite-codes', {
    scopeType: 'BUILDING',
    scopeId: buildingId,
    roleKey: 'building_manager',
  });
  const phone = randomPhone();
  const reg = await owner.request.post('/api/v1/public/portal/register', {
    headers: H,
    data: {
      code: inv.code,
      firstName: 'Yönetici',
      lastName: `P${tag}`,
      phone,
      password: 'Yonetici2026',
      kvkk: true,
    },
  });
  expect(reg.status(), await reg.text()).toBe(201);
  const list = await (
    await owner.request.get(`/api/v1/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`, { headers: H })
  ).json();
  expect(
    (
      await owner.request.post(`/api/v1/portal/approvals/${list[0].id}/approve`, { headers: H, data: {} })
    ).status(),
  ).toBeLessThan(300);
  const ctx = await browser.newContext({ locale: 'tr-TR' });
  const p = await ctx.newPage();
  await p.goto('/login');
  await p.getByLabel('Telefon numarası').fill(phone);
  await p.getByLabel('Şifre', { exact: true }).fill('Yonetici2026');
  await p.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(p).toHaveURL(/\/portal$/, { timeout: 15_000 });
  return { page: p, ctx };
}

test('çekimsiz talep kuyrukta bekler ve bir kez gönderilir; portalda "Parça onayı bekleniyor"; onay beklerken "yine de kapat"', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const material = `E2E Kontak ${tag}`;
  await mk(page, '/api/v1/materials', { name: material, unit: 'PIECE', salePrice: 1500, vatRate: 20 });
  const c = await mk(page, '/api/v1/customers', { name: `E2E Çekimsiz Sitesi ${tag}` });
  const building = `E2E Çekimsiz Blok ${tag}`;
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: building, latitude: 40.2219, longitude: 28.9667 });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const tech = await technicianPage(page, browser, `Cekim${tag.slice(2)}`);
  const fault = await mk(page, '/api/v1/faults', {
    elevatorId: e.id,
    description: 'Kapı kilitlenmiyor',
    assigneeId: tech.id,
  });
  const manager = await managerPage(page, browser, b.id, tag);
  const t = tech.page;
  try {
    await t.goto(`/field/scan?mode=fault&fault=${fault.id}&code=${e.code}`);
    await expect(t).toHaveURL(new RegExp(`/field/faults/${fault.id}$`), { timeout: 30_000 });
    await t.getByRole('button', { name: 'Parça ekle' }).click();
    await t.getByLabel('Parça ara (ad, kod)').fill(material);
    await t
      .getByRole('list', { name: 'Parça listesi' })
      .getByRole('button', { name: new RegExp(material) })
      .click();
    // Makine dairesinde çekim yok: talep telefonda bekler.
    await tech.ctx.setOffline(true);
    await t.getByRole('button', { name: 'Onaya gönder' }).click();
    await expect(
      t.getByText('Çekim yok: talep telefonda bekliyor, çekim gelince gönderilecek.'),
    ).toBeVisible();
    await expect(t.getByText('Çekim gelince gönderilecek', { exact: true })).toBeVisible();
    // Çekim gelince bir kez gönderilir; tekrar açılan ekran ikinci talep oluşturmaz.
    await tech.ctx.setOffline(false);
    await t.evaluate(() => window.dispatchEvent(new Event('online')));
    // 24.12.2026: gönderimi panel kabuğu da yapabilir ("Bekleyen 1 işlem gönderildi.").
    await expect(t.getByText(/Bekleyen parça talebi gönderildi\.|Bekleyen 1 işlem gönderildi\./)).toBeVisible();
    await expect(t.getByTestId('part-request').getByText('Fiyat bekliyor')).toBeVisible();
    await t.reload();
    await expect(t.getByTestId('part-request')).toHaveCount(1);
    const listed = await (
      await page.request.get(`/api/v1/fault-part-requests?view=all&faultId=${fault.id}`, { headers: H })
    ).json();
    expect(listed.items).toHaveLength(1);

    // Portal: bina yöneticisi asansörü "Parça onayı bekleniyor" olarak görür (fiyatsız).
    await manager.page.goto('/portal');
    await expect(manager.page.getByText('Parça onayı bekleniyor').first()).toBeVisible();
    await manager.page.goto(`/portal/elevators/${e.id}`);
    await expect(manager.page.getByText('Parça onayı bekleniyor').first()).toBeVisible();
    await expect(manager.page.locator('body')).not.toContainText('1.500');

    // Onay beklerken kapatma: uyarı + "Yine de kapat".
    await t.getByRole('radio', { name: 'Çalışmıyor' }).click();
    await t.getByRole('radio', { name: 'Olağan', exact: true }).click();
    await t.getByRole('switch', { name: 'Yönetici / sorumlu bilgilendirildi' }).click();
    await t.getByRole('button', { name: 'Arızayı kapat' }).click();
    const dlg = t.getByRole('dialog');
    await expect(dlg.getByText('Parçasız mı kapatıyorsunuz?', { exact: false })).toBeVisible();
    await dlg.getByRole('button', { name: 'Yine de kapat' }).click();
    await expect(t.getByText(/Arıza kapatıldı: AR-\d{4}-\d{4}/).first()).toBeVisible();
    await expectNoPrice(t);
  } finally {
    await tech.ctx.close();
    await manager.ctx.close();
    await page.request.post('/api/v1/notifications/read-all', { headers: H });
  }
});
