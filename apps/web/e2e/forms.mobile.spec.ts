import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * Cenk 22.12 "Formlar benim hassas noktam": telefonda (390 px) formlar ve açılır bölümler sayfayı sağa taşırmaz;
 * kontrol listesi kapalı gelir, içindeki gruplar tek açık akordeondur; uzun formlarda isteğe bağlı bölümler kapalı
 * gelir ve başlıkta doldurulanın özeti görünür. Dosya adı `.mobile.spec.ts`: yalnız "mobil" projesinde koşar.
 */
const H = { 'x-requested-with': 'artlift' };
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
test.use({ viewport: { width: 390, height: 844 }, actionTimeout: 15_000 });

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

/** Uzun ad, e-posta ve adresli kayıtlar: taşma ancak bunlarla ortaya çıkar. */
async function seedLong(page: Page) {
  const tag = String(Date.now()).slice(-6);
  const c = await mk(page, '/api/v1/customers', {
    name: `E2E Uzunadlı Yeşilvadi Konutları Site Yönetimi Kooperatifi ${tag}`,
    contactName: `Ceren Altunkaya Yılmazoğulları ${tag}`,
    phone: '05325442494',
    email: 'ceren.altunkaya.yonetim@yesilvadikonutlari-siteyonetimi.com.tr',
    address: 'Atatürk Mahallesi Cumhuriyet Caddesi Yeşilvadi Konutları B Blok No:123/45 Daire 67 Kat 8',
  });
  const b = await mk(page, '/api/v1/buildings', {
    customerId: c.id,
    name: `E2E Yeşilvadi Konutları B Blok Yüksek Katlı Rezidans ${tag}`,
    managerName: `Mehmet Ali Karaosmanoğlu Büyükyılmaz ${tag}`,
    managerPhone: '05321112233',
    managerEmail: 'mehmetali.karaosmanoglu.buyukyilmaz@yesilvadikonutlari.com.tr',
    latitude: HERE.latitude,
    longitude: HERE.longitude,
  });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'B Blok Sağ Taraf Yolcu Asansörü Uzun Ad Örneği' });
  const f = await mk(page, '/api/v1/faults', {
    elevatorId: e.id,
    description: 'Kabin kapısı kapanmıyor. ÇokUzunBirKelimeÖrneğiAyrılmadanDevamEdenMetinBozukVeriTaşmaDenemesiİçin',
  });
  return { c, b, e, f, tag };
}

/** Sayfadaki kapalı bölümleri tek tek açar; her adımda yatay taşma olmamalı. */
async function expectNoOverflow(page: Page, url: string) {
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  const measure = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await measure(), `${url} açılışta yatay taşıyor`).toBeLessThanOrEqual(0);
  const closed = page.locator('main [aria-expanded="false"]:not([aria-haspopup]):not([role="combobox"])');
  for (let i = 0; i < 12; i++) {
    const n = await closed.count();
    let opened = false;
    for (let j = 0; j < n; j++) {
      const b = closed.nth(j);
      if (!(await b.isVisible())) continue;
      const label = (await b.innerText()).split('\n')[0];
      await b.click();
      await page.waitForTimeout(250);
      expect(await measure(), `${url} · "${label}" açılınca yatay taşıyor`).toBeLessThanOrEqual(0);
      opened = true;
      break;
    }
    if (!opened) break;
  }
}

test('telefonda formlar ve açılır bölümler sayfayı sağa taşırmaz', async ({ page }) => {
  test.setTimeout(180_000);
  await loginOwner(page);
  const { c, b, e, f } = await seedLong(page);
  for (const url of [
    `/customers/${c.id}`,
    `/buildings/${b.id}`,
    `/elevators/${e.id}`,
    `/faults/${f.id}`,
    '/customers/new',
    `/elevators/new?building=${b.id}`,
    '/faults/new',
    '/stock/materials/new',
    '/account/payments/new',
  ]) {
    await expectNoOverflow(page, url);
  }
  // Rehberden seçilmiş yetkili kartında ad, telefon · e-posta ve "Değiştir" ekrana sığar.
  await page.goto(`/customers/${c.id}`);
  await page.getByRole('button', { name: /^İletişim ve adres/ }).click();
  const picked = page.getByTestId('contact-picked');
  await expect(picked).toBeVisible();
  const box = (await picked.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await expect(picked.getByRole('button', { name: 'Değiştir' })).toBeInViewport();
});

test('uzun formda isteğe bağlı bölümler kapalı gelir; özet görünür; kart başlığındaki düğme aynı satırda', async ({ page }) => {
  await loginOwner(page);
  const { c } = await seedLong(page);
  await page.goto('/customers/new');
  const identity = page.getByRole('button', { name: /^Cari bilgileri/ });
  const contact = page.getByRole('button', { name: /^İletişim ve adres/ });
  await expect(identity).toHaveAttribute('aria-expanded', 'true');
  await expect(contact).toHaveAttribute('aria-expanded', 'false');
  // Kapalı bölümün başlığında özet satırı var (boşsa "Henüz doldurulmadı", doluysa alanların kısa özeti).
  await expect(contact.getByTestId('section-summary')).not.toBeEmpty();
  // Çoklu açık: iletişim açılınca zorunlu alanların bölümü kapanmaz.
  await contact.click();
  await expect(contact).toHaveAttribute('aria-expanded', 'true');
  await expect(identity).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('textbox', { name: 'E-posta', exact: true }).fill('ofis@ornek.com.tr');
  await contact.click();
  await expect(contact.getByTestId('section-summary')).toContainText('ofis@ornek.com.tr');

  // Cari ayrıntısı: "Bina ekle" başlık satırında, başlıkla aynı hizada (alt satıra düşmez).
  await page.goto(`/customers/${c.id}`);
  const header = page.getByRole('button', { name: 'Binalar', exact: true }).locator('..');
  const add = page.getByRole('link', { name: 'Bina ekle' });
  const title = header.getByRole('heading', { name: 'Binalar' });
  const [hb, ab] = [(await title.boundingBox())!, (await add.boundingBox())!];
  expect(Math.abs(hb.y + hb.height / 2 - (ab.y + ab.height / 2))).toBeLessThan(16);
});

async function technician(owner: Page, browser: Browser) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const role = roles.find((r) => r.name === 'Teknisyen')!;
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName: 'Kontrol', lastName: 'E2E', phone, roleAssignments: [{ roleId: role.id }] });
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
  return { page: p, ctx };
}

test('bakım ayrıntısında kontrol listesi kapalı gelir; gruplar tek açık; uygun olmayan grup işaretli', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  const { e } = await seedLong(page);
  const tech = await technician(page, browser);
  let maintenanceId = '';
  try {
    const t = tech.page;
    const m = await mk(t, '/api/v1/maintenance/start', { code: e.code, method: 'QR', qrSkipReason: '', location: HERE });
    maintenanceId = m.id;
    const cfg = await (await t.request.get('/api/v1/settings/maintenance', { headers: H })).json();
    const groups = cfg.checklist as { title: string; items: { id: string }[] }[];
    const faultyId = groups[0]!.items[0]!.id;
    const answers = Object.fromEntries(groups.flatMap((g) => g.items.map((i) => [i.id, i.id === faultyId ? 'FAULT' : 'OK'])));
    const done = await t.request.post(`/api/v1/maintenance/${m.id}/complete`, {
      headers: H,
      multipart: { data: JSON.stringify({ answers, parts: [], managerInformed: true, completedAt: new Date().toISOString() }) },
    });
    expect(done.status(), await done.text()).toBeLessThan(300);

    await page.goto(`/maintenance/${maintenanceId}`);
    const card = page.getByTestId('checklist-card');
    const head = card.getByRole('button', { name: 'Kontrol listesi', exact: true });
    await expect(head).toHaveAttribute('aria-expanded', 'false');
    await expect(card.getByText('1 madde uygun değil', { exact: true })).toBeVisible();
    const view = card.getByTestId('checklist-view');
    await expect(view).toBeHidden();

    await head.click();
    await expect(head).toHaveAttribute('aria-expanded', 'true');
    const g1 = view.getByRole('button', { name: new RegExp(`^${groups[0]!.title}`) });
    const g2 = view.getByRole('button', { name: new RegExp(`^${groups[1]!.title}`) });
    // Gruplar kapalı gelir; uygun olmayan madde içeren grup başlıkta işaretli.
    await expect(g1).toHaveAttribute('aria-expanded', 'false');
    await expect(g2).toHaveAttribute('aria-expanded', 'false');
    await expect(g1).toContainText('1 uygun değil');
    await expect(view.locator('section[data-fault]')).toHaveCount(1);

    // Tek açık: biri açılınca diğeri kapanır.
    await g1.click();
    await expect(g1).toHaveAttribute('aria-expanded', 'true');
    await g2.click();
    await expect(g2).toHaveAttribute('aria-expanded', 'true');
    await expect(g1).toHaveAttribute('aria-expanded', 'false');
    // Klavye ile de açılır.
    await g1.focus();
    await page.keyboard.press('Enter');
    await expect(g1).toHaveAttribute('aria-expanded', 'true');
    await expect(g2).toHaveAttribute('aria-expanded', 'false');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  } finally {
    await tech.ctx.close();
  }
});
