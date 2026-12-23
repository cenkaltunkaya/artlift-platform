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
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Date.now() + offset * 86_400_000));

/** Ofisin açtığı personel: geçici şifreyle girip yeni şifre belirler. */
async function staffPage(owner: Page, browser: Browser, roleName: string, firstName: string) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as {
    id: string;
    name: string;
  }[];
  const role = roles.find((r) => r.name === roleName)!;
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', {
    firstName,
    lastName: 'E2E',
    phone,
    roleAssignments: [{ roleId: role.id }],
  });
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
  return { page: p, ctx, name: `${firstName} E2E` };
}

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
      lastName: `Y${tag}`,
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

async function approvedQuote(owner: Page, body: object) {
  const q = await mk(owner, '/api/v1/quotes', body);
  await mk(owner, `/api/v1/quotes/${q.id}/send`, {});
  await mk(owner, `/api/v1/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
  return q as { id: string; displayNumber: string };
}

/** Onaylanan teklifin kendiliğinden açılan iş emri (24.12.2026). */
async function workOrderOf(owner: Page, quoteId: string) {
  const q = await (await owner.request.get(`/api/v1/quotes/${quoteId}`, { headers: H })).json();
  expect(q.sourceOfWorkOrder?.id, JSON.stringify(q.status)).toBeTruthy();
  return (await (await owner.request.get(`/api/v1/work-orders/${q.sourceOfWorkOrder.id}`, { headers: H })).json()) as { id: string; number: string; version: number; createdElevatorId: string | null };
}

async function userIdByPhoneName(owner: Page, firstName: string) {
  const staff = (await (
    await owner.request.get('/api/v1/elevators/staff-options', { headers: H })
  ).json()) as { id: string; firstName: string }[];
  return staff.find((s) => s.firstName === firstName)!.id;
}

/** Saha: adımlar listesinde "Yapıldı" düğmesi kalmayana kadar tek dokunuşla işaretler. */
async function markAllSteps(p: Page) {
  const buttons = p
    .getByRole('listitem', { name: /^Adım \d+:/ })
    .getByRole('button', { name: 'Yapıldı', exact: true });
  await expect(buttons.first()).toBeVisible();
  for (let left = await buttons.count(); left > 0; left--) {
    await buttons.first().click();
    await expect(buttons).toHaveCount(left - 1);
  }
}

test('revizyon: teklif → iş emri aç → planla → sahada adımlar → tamamla → teslim → portalda "Teslim aldım" (fiyatsız)', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const settings = await (await page.request.get('/api/v1/settings/work-orders', { headers: H })).json();
  const en81 = settings.en81Items[0] as { id: string; title: string };
  const customer = `E2E Revizyon Sitesi ${tag}`;
  const c = await mk(page, '/api/v1/customers', { name: customer, phone: randomPhone() });
  const b = await mk(page, '/api/v1/buildings', {
    customerId: c.id,
    name: `E2E Rev Blok ${tag}`,
    managerName: 'Ceren',
    managerPhone: randomPhone(),
  });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Yolcu ${tag}` });
  const motor = await mk(page, '/api/v1/materials', {
    name: `E2E Kapı motoru ${tag}`,
    unit: 'PIECE',
    salePrice: 5000,
    vatRate: 20,
    purchasePrice: 3000,
  });
  const q = await approvedQuote(page, {
    type: 'REVISION',
    customerId: c.id,
    buildingId: b.id,
    elevatorIds: [e.id],
    title: 'Kabin revizyonu',
    lines: [
      { materialId: motor.id, quantity: 1 },
      { name: 'İşçilik', unit: 'HOUR', quantity: '10', unitPrice: '1000' },
    ],
    en81Items: [{ itemId: en81.id, elevatorId: e.id, color: 'RED' }],
    customerTasks: [{ title: `Kuyu boyası ${tag}` }],
  });
  const tech = await staffPage(page, browser, 'Teknisyen', `Rev${tag}`);
  const manager = await managerPage(page, browser, b.id, tag);

  // Teklif görünümünde EN 81-20 tespitleri ve müşteriye ait işler.
  await page.goto(`/quotes/${q.id}`);
  await expect(page.getByText('EN 81-20 tespitleri')).toBeVisible();
  await expect(page.getByText(en81.title).first()).toBeVisible();
  await expect(page.getByText(`Kuyu boyası ${tag}`)).toBeVisible();

  // 24.12.2026: onayla birlikte "Planlanacak" şantiye açılır (Aktif şantiyeler > Planlanacaklar).
  await page.goto('/work-orders');
  await page.getByPlaceholder('Şantiye no, cari, bina…').fill(customer);
  await page.getByTestId('wo-section-to_plan').getByRole('listitem').filter({ hasText: customer }).getByRole('link').first().click();
  await page.waitForURL(/\/work-orders\/[0-9a-f-]{36}$/);
  const woUrl = page.url();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText(en81.title).first()).toBeVisible();

  // Malzemeler: yetkiliye maliyet görünür; merkez depoda stok yoksa eksik işareti.
  await page.getByRole('tab', { name: 'Malzemeler' }).click();
  await expect(page.getByText(`E2E Kapı motoru ${tag}`).first()).toBeVisible();
  await expect(page.getByText('Maliyet').first()).toBeVisible();

  // Planla: sorumlu teknisyen ve tarihler.
  await page.getByRole('button', { name: 'Planla', exact: true }).click();
  const plan = page.getByRole('dialog');
  await pickTechnician(page, plan.getByLabel('Sorumlu teknisyen'), tech.name);
  await plan.getByLabel('Planlanan bitiş').fill(isoDay(10));
  await plan.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByText('Plan kaydedildi')).toBeVisible();

  // Listede de "Malzeme eksik" etiketi görünür (merkez depoda motor yok).
  await page.goto('/work-orders');
  await page.getByPlaceholder('Şantiye no, cari, bina…').fill(customer);
  await expect(page.getByRole('listitem').filter({ hasText: customer }).getByText('Malzeme eksik')).toBeVisible();

  // Portal: müşteriden beklenen iş görünür.
  await manager.page.goto('/portal/work-orders');
  await expect(manager.page.getByText('sizden 1 iş bekleniyor').first()).toBeVisible();

  // Saha: teknisyen işi açar, adımları tek dokunuşla bitirir, tamamlar ve teslim eder.
  const p = tech.page;
  await p.goto('/field/work-orders');
  await p.getByRole('link', { name: new RegExp(`E2E Rev Blok ${tag}`) }).click();
  await expect(p.getByRole('heading', { level: 1, name: `E2E Rev Blok ${tag}` })).toBeVisible();
  // Saha ekranında fiyat ve maliyet yok.
  await expect(p.getByText('Maliyet')).toHaveCount(0);
  await markAllSteps(p);
  await p.getByRole('button', { name: 'Tamamlandı' }).click();
  await p
    .getByRole('alertdialog')
    .or(p.getByRole('dialog'))
    .getByRole('button', { name: 'Tamamlandı' })
    .click();
  await expect(p.getByText('İş tamamlandı; şimdi teslim edebilirsiniz.')).toBeVisible();
  await expect(p.getByLabel('Teslim alan (ad soyad)')).toHaveValue('Ceren');
  await p.getByRole('switch', { name: 'Yönetici bilgilendirildi' }).click();
  await p.getByLabel('İmza alınamadı – gerekçe').fill('Yönetici sahada değildi');
  await p.getByRole('button', { name: 'Teslim et' }).click();
  await expect(p.getByText(/teslim edildi/).first()).toBeVisible();

  // Portal: işi açar, "Teslim aldım" der; ekranda fiyat yok.
  await manager.page.goto('/portal/work-orders');
  await manager.page
    .getByRole('link', { name: /Kabin revizyonu|İE-|E2E Rev Blok/ })
    .first()
    .click();
  await expect(manager.page.getByText('Teslim onayınız bekleniyor').first()).toBeVisible();
  await manager.page.getByRole('button', { name: 'Teslim aldım' }).click();
  await manager.page.getByRole('dialog').getByRole('button', { name: 'Evet, teslim aldım' }).click();
  await expect(manager.page.getByText('Teslim onayınız kaydedildi').first()).toBeVisible();
  const portalText = await manager.page.locator('main').innerText();
  expect(portalText).not.toMatch(/₺|\bTL\b|5\.000|10\.000/);

  // Ofis: teslim edildi, yönetici onayı işlendi, kayıtlar kilitli.
  await page.goto(woUrl);
  await expect(
    page.getByText('Teslim edildi. Kayıtlar kilitli; düzeltme yalnızca ek kayıtla yapılır.'),
  ).toBeVisible();
  await expect(page.getByText(/Yönetici Y\d+ teslim aldı/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ek kayıt' })).toBeVisible();

  // Asansör kartı: son revizyon bağlantısı.
  await page.goto(`/elevators/${e.id}`);
  await expect(page.getByText('Son revizyon')).toBeVisible();

  await tech.ctx.close();
  await manager.ctx.close();
});

test('montaj: "Uygun değil" madde tamamlamayı durdurur; ofis gerekçeyle onaylayınca tamamlanır', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Montaj Sitesi ${tag}`, phone: randomPhone() });
  const b = await mk(page, '/api/v1/buildings', {
    customerId: c.id,
    name: `E2E Mnt Blok ${tag}`,
    managerName: 'Ceren',
    managerPhone: randomPhone(),
  });
  const q = await approvedQuote(page, {
    type: 'INSTALLATION',
    customerId: c.id,
    buildingId: b.id,
    title: 'C Blok asansörü',
    lines: [{ name: 'Montaj', unitPrice: '750000' }],
  });
  const tech = await staffPage(page, browser, 'Teknisyen', `Mnt${tag}`);
  // 24.12.2026: onayla birlikte açılan şantiye (asansör adı teklifin konusundan; tahrik tipi muayeneden önce sorulur).
  const w = await workOrderOf(page, q.id);
  const el = await (await page.request.get(`/api/v1/elevators/${w.createdElevatorId}`, { headers: H })).json();
  const upd = await page.request.patch(`/api/v1/elevators/${w.createdElevatorId}`, { headers: H, data: { name: `C Blok ${tag}`, driveType: 'HYDRAULIC', version: el.version } });
  expect(upd.status(), await upd.text()).toBe(200);
  const techId = await userIdByPhoneName(page, `Mnt${tag}`);
  const plan = await page.request.put(`/api/v1/work-orders/${w.id}/plan`, {
    headers: H,
    data: {
      responsibleId: techId,
      helperIds: [],
      plannedStart: isoDay(),
      plannedEnd: isoDay(20),
      version: w.version,
    },
  });
  expect(plan.status(), await plan.text()).toBe(200);

  // Asansör kartında "Montajda".
  await page.goto(`/elevators/${w.createdElevatorId}`);
  await expect(page.getByText('Montajda').first()).toBeVisible();

  const p = tech.page;
  await p.goto(`/field/work-orders/${w.id}`);
  await expect(p.getByRole('heading', { level: 1, name: `E2E Mnt Blok ${tag}` })).toBeVisible();
  await markAllSteps(p);

  // Son muayene: formu başlat; ilk maddeyi "Uygun değil", kalanları API ile "Uygun".
  await p.getByRole('button', { name: 'Formu başlat' }).click();
  const firstGroup = p.getByRole('radiogroup').first();
  await expect(firstGroup).toBeVisible();
  await firstGroup.getByRole('radio', { name: 'Uygun değil' }).click();
  await expect(firstGroup.getByRole('radio', { name: 'Uygun değil' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  // "Uygun değil" cevabı saha kuyruğundan gönderilir; sunucuya ulaşmasını bekle, yoksa aşağıdaki
  // toplu "Uygun" cevabı o maddeyi de kapsar (yarış).
  let detail: { inspection: { items: { id: string; unit: string | null; result: string | null }[] } } | undefined;
  await expect
    .poll(async () => {
      detail = await (await p.request.get(`/api/v1/work-orders/${w.id}`, { headers: H })).json();
      return detail!.inspection.items.some((i) => i.result === 'NOT_OK');
    })
    .toBe(true);
  const items = detail!.inspection.items as { id: string; unit: string | null; result: string | null }[];
  const answers = Object.fromEntries(
    items
      .filter((i) => i.result !== 'NOT_OK')
      .map((i) => [i.id, { result: 'OK', value: i.unit ? '0.5' : '' }]),
  );
  const put = await p.request.put(`/api/v1/work-orders/${w.id}/inspection`, {
    headers: H,
    data: { clientId: crypto.randomUUID(), answers },
  });
  expect(put.status(), await put.text()).toBe(200);
  await p.reload();
  await expect(p.getByText(/"Uygun değil" madde varken iş tamamlanamaz/)).toBeVisible();

  await p.getByRole('button', { name: 'Tamamlandı' }).click();
  await p
    .getByRole('alertdialog')
    .or(p.getByRole('dialog'))
    .getByRole('button', { name: 'Tamamlandı' })
    .click();
  await expect(p.getByText("Son muayenede 'Uygun değil' madde var; ofis onayı gerekir.")).toBeVisible();
  // Teknisyen onaylayamaz.
  await expect(p.getByRole('button', { name: 'Gerekçeyle onayla' })).toHaveCount(0);

  // Ofis gerekçeyle onaylar.
  await page.goto(`/work-orders/${w.id}`);
  await page.getByRole('tab', { name: 'Son muayene' }).click();
  await page.getByRole('button', { name: 'Gerekçeyle onayla' }).click();
  await page.getByRole('dialog').getByLabel('Gerekçe').fill('Kuyu aydınlatması müşteri işi');
  await page.getByRole('dialog').getByRole('button', { name: 'Onayla' }).click();
  await expect(page.getByText(/tarafından onaylandı: Kuyu aydınlatması müşteri işi/)).toBeVisible();

  await p.reload();
  await p.getByRole('button', { name: 'Tamamlandı' }).click();
  await p
    .getByRole('alertdialog')
    .or(p.getByRole('dialog'))
    .getByRole('button', { name: 'Tamamlandı' })
    .click();
  await expect(p.getByText('İş tamamlandı; şimdi teslim edebilirsiniz.')).toBeVisible();
  await tech.ctx.close();
});

test('ekipte olmayan teknisyen iş emrini açamaz; ofis menüsünü görmez', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Ekip Dışı ${tag}`, phone: randomPhone() });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Dış Blok ${tag}` });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Yolcu ${tag}` });
  const w = await mk(page, '/api/v1/work-orders', {
    type: 'REVISION',
    customerId: c.id,
    buildingId: b.id,
    elevatorIds: [e.id],
    reason: 'Garanti kapsamında',
  });
  const tech = await staffPage(page, browser, 'Teknisyen', `Dis${tag}`);
  const p = tech.page;

  await p.goto(`/field/work-orders/${w.id}`);
  await expect(p.getByText('İş bulunamadı')).toBeVisible();
  await expect(p.getByText(w.number)).toHaveCount(0);
  const api = await p.request.get(`/api/v1/work-orders/${w.id}`, { headers: H });
  expect([403, 404]).toContain(api.status());

  await p.goto('/field/work-orders');
  await expect(p.getByText('Size atanmış iş yok')).toBeVisible();
  // Teknisyen menüsünde "İş emirlerim" var, ofis "İş emirleri" yok.
  await expect(p.getByRole('link', { name: 'İş emirlerim' }).first()).toBeVisible();
  await expect(p.getByRole('link', { name: 'İş emirleri', exact: true })).toHaveCount(0);
  await tech.ctx.close();
});
