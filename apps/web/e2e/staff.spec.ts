import { expect, test, type Browser, type Page } from '@playwright/test';
import { istanbulDay, istanbulMonth, loginOwner, randomPhone, twoWorkdaysAhead } from './helpers';

/**
 * Aşama 12 (personel) kritik akışları: izin, giriş-çıkış, harcama, zimmet ve yetki sınırları.
 * Tarihler Türkiye saatine bağlı olmasın diye izin ileri bir yılın hafta içine verilir; giriş-çıkış
 * kontrolü gün adı yerine "SS:DD – SS:DD" satırının varlığına bakar.
 */
const H = { 'x-requested-with': 'artlift' };
const tagOf = () => String(Date.now()).slice(-6);

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), await r.text()).toBe(201);
  return r.json();
}

/** Yeni personel açar, kendi bağlamında giriş yaptırır (konum izni verilmiş, İstanbul'da). */
async function staffPage(
  owner: Page,
  browser: Browser,
  roleName: string,
  firstName: string,
  lastName: string,
) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as {
    id: string;
    name: string;
  }[];
  const role = roles.find((r) => r.name === roleName)!;
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', {
    firstName,
    lastName,
    phone,
    roleAssignments: [{ roleId: role.id }],
  });
  const ctx = await browser.newContext({
    locale: 'tr-TR',
    geolocation: { latitude: 41.0082, longitude: 28.9784 },
    permissions: ['geolocation'],
  });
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
  return { page: p, ctx, id: (created.user?.id ?? created.id) as string, name: `${firstName} ${lastName}` };
}

/** 1x1 PNG (fiş fotoğrafı yerine). */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('teknisyen izin ister, yetkili onaylar, kalan izin düşer', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const tag = tagOf();
  await loginOwner(page);
  const tech = await staffPage(page, browser, 'Teknisyen', 'Izinli', `Tek${tag}`);
  // Açılış bakiyesi 10 gün
  await mk(page, `/api/v1/leave/ledger/${tech.id}`, {
    kind: 'OPENING',
    days: '10.0',
    effectiveOn: istanbulDay(),
    reason: 'E2E açılış',
  });

  const t = tech.page;
  await t.goto('/me/leave');
  await expect(t.getByTestId('leave-balance')).toHaveText('10');
  await t.getByRole('link', { name: 'İzin iste' }).first().click();
  await expect(t.getByRole('heading', { level: 1, name: 'İzin iste' })).toBeVisible();
  // İleri tarihli sıradan bir salı-çarşamba (resmî tatil değil)
  const [leaveFrom, leaveTo] = twoWorkdaysAhead();
  await t.getByLabel('Başlangıç').fill(leaveFrom);
  await t.getByLabel('Bitiş').fill(leaveTo);
  await expect(t.getByTestId('leave-days')).toHaveText('2');
  await t.getByRole('button', { name: 'İzni iste' }).click();
  await expect(t.getByText(/İzin talebi gönderildi: IZN-/)).toBeVisible();
  await t.waitForURL(/\/me\/leave$/);
  await expect(t.getByText('Onay bekliyor').first()).toBeVisible();

  // Yetkili onay bekleyenlerde görür, talebi açar ve onaylar
  await page.goto('/staff/approvals');
  await page
    .getByRole('link', { name: new RegExp(`Izinli Tek${tag}`) })
    .first()
    .click();
  await page.waitForURL(/\/leave\/[0-9a-f-]{36}$/);
  await page.getByRole('button', { name: 'Onayla' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Onayla' }).click();
  await expect(page.getByText('İzin onaylandı').first()).toBeVisible();

  await t.goto('/me/leave');
  await expect(t.getByTestId('leave-balance')).toHaveText('8');
  await tech.ctx.close();
});

test('teknisyen günü başlatıp bitirir, puantajda görünür', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const tag = tagOf();
  await loginOwner(page);
  const tech = await staffPage(page, browser, 'Teknisyen', 'Mesai', `Tek${tag}`);
  const t = tech.page;
  // 24.12.2026: kart hep "Benim işlerim"de; ana sayfada yalnız mesai saatine yakın hatırlatma olarak çıkar.
  await t.goto('/me');
  await t.getByRole('button', { name: 'Günü başlat' }).click();
  await expect(t.getByText('Çalışıyorsunuz')).toBeVisible();
  // Günü bitirmek onay ister (eldivenle yanlış basma); bitince "Gün bitti SS:DD – SS:DD" yazar.
  await t.getByRole('button', { name: 'Günü bitir' }).click();
  await t.getByRole('dialog').getByRole('button', { name: 'Günü bitir' }).click();
  await expect(t.getByRole('button', { name: 'Günü başlat' })).toBeVisible();
  await expect(t.locator('#main').getByText('Gün bitti')).toBeVisible();
  await expect(t.getByText(/\d{2}:\d{2} – \d{2}:\d{2}/).first()).toBeVisible();

  // Kendi puantajında ve ofisin gördüğü kartta giriş-çıkış satırı
  await t.goto('/me/timesheet');
  await expect(t.getByText(/\d{2}:\d{2} – \d{2}:\d{2}/).first()).toBeVisible();
  await page.goto(`/staff/${tech.id}?tab=timesheet`);
  await expect(page.getByText(/\d{2}:\d{2} – \d{2}:\d{2}/).first()).toBeVisible();
  await expect(page.getByTestId('ts-worked')).toBeVisible();
  await tech.ctx.close();
});

test('teknisyen fişli harcama girer, ofis onaylar', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const tag = tagOf();
  await loginOwner(page);
  const tech = await staffPage(page, browser, 'Teknisyen', 'Harcama', `Tek${tag}`);
  const office = await staffPage(page, browser, 'Ofis Personeli', 'Onayci', `Ofis${tag}`);
  const t = tech.page;
  await t.goto('/me/expenses/new');
  await expect(t.getByRole('heading', { level: 1, name: 'Harcama gir' })).toBeVisible();
  await t.getByTestId('receipt-input').setInputFiles({ name: 'fis.png', mimeType: 'image/png', buffer: PNG });
  await expect(t.getByRole('img', { name: 'Fiş fotoğrafı 1' })).toBeVisible();
  await t.getByLabel('Tutar').fill('245,50');
  await t.getByRole('radio', { name: 'Yakıt' }).click();
  await t.getByRole('radio', { name: /Kendi cebimden/ }).click();
  await t.getByRole('button', { name: 'Harcamayı gönder' }).click();
  await t.waitForURL(/\/expenses\/[0-9a-f-]{36}$/);
  const url = new URL(t.url()).pathname;
  await expect(t.getByText('Onay bekliyor').first()).toBeVisible();

  const o = office.page;
  await o.goto('/staff/approvals');
  await expect(o.getByRole('link', { name: new RegExp(`Harcama Tek${tag}`) }).first()).toBeVisible();
  await o.goto(url);
  await o.getByRole('button', { name: 'Onayla' }).click();
  await o.getByRole('dialog').getByRole('button', { name: 'Onayla' }).click();
  await expect(o.getByText('Harcama onaylandı').first()).toBeVisible();

  await t.reload();
  await expect(t.getByText('Onaylandı').first()).toBeVisible();
  // Kendi cebinden ödendiği için firmanın ona borcu oluşur
  const acc = await (await t.request.get('/api/v1/me/account', { headers: H })).json();
  expect(acc.owedToStaff).toBe('245.50');
  await tech.ctx.close();
  await office.ctx.close();
});

test('ofis demirbaş zimmetler, teknisyen imzalar, tutanak PDF açılır', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const tag = tagOf();
  await loginOwner(page);
  const tech = await staffPage(page, browser, 'Teknisyen', 'Zimmet', `Tek${tag}`);
  const office = await staffPage(page, browser, 'Ofis Personeli', 'Depocu', `Ofis${tag}`);
  const asset = await mk(office.page, '/api/v1/assets', {
    name: `E2E Pens ampermetre ${tag}`,
    type: 'MEASURING',
    serial: `SN${tag}`,
  });

  const o = office.page;
  await o.goto(`/staff/assets/${asset.id}`);
  await expect(
    o.getByRole('heading', { level: 1, name: new RegExp(`Pens ampermetre ${tag}`) }),
  ).toBeVisible();
  await o.getByRole('button', { name: 'Zimmetle' }).click();
  const dlg = o.getByRole('dialog');
  await dlg.getByLabel('Kişi', { exact: true }).selectOption({ label: tech.name });
  await dlg.getByLabel('Teslim durumu').fill('Sağlam, kutusuyla');
  await dlg.getByRole('button', { name: 'Zimmetle' }).click();
  await expect(o.getByText(/Zimmet verildi: ZMT-/)).toBeVisible();

  const t = tech.page;
  await t.goto('/me/assets');
  await expect(t.getByText(/1 zimmet imzanızı bekliyor/)).toBeVisible();
  await t.getByRole('button', { name: 'İmzala' }).click();
  const sd = t.getByRole('dialog');
  const pad = sd.getByLabel('İmza');
  const box = (await pad.boundingBox())!;
  await t.mouse.move(box.x + 20, box.y + 30);
  await t.mouse.down();
  await t.mouse.move(box.x + 80, box.y + 60, { steps: 5 });
  await t.mouse.move(box.x + 140, box.y + 25, { steps: 5 });
  await t.mouse.up();
  await sd.getByRole('button', { name: 'Teslim aldım, imzala' }).click();
  await expect(t.getByText('Zimmet imzalandı')).toBeVisible();
  await expect(t.getByText('İmzalı').first()).toBeVisible();

  // Tutanak düğmesi PDF menüsünü açar; İndir dosyayı indirir.
  await t.getByRole('button', { name: 'Zimmet tutanağı (PDF)' }).first().click();
  const dl = t.waitForEvent('download');
  await t.getByRole('menuitem', { name: 'İndir' }).or(t.getByRole('dialog').getByRole('button', { name: 'İndir' })).click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/\.pdf$/);
  // Ofis de değerini görür; teknisyenin yanıtında değer alanı yoktur
  const mine = await (await t.request.get('/api/v1/me/assets', { headers: H })).json();
  expect(JSON.stringify(mine)).not.toContain('"value"');
  await tech.ctx.close();
  await office.ctx.close();
});

test('teknisyen başkasının kartını ve performansını göremez; performans tablosunda puan yok', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const tag = tagOf();
  await loginOwner(page);
  const meRes = await (await page.request.get('/api/v1/me', { headers: H })).json();
  const ownerId = meRes.user.id as string;
  const tech = await staffPage(page, browser, 'Teknisyen', 'Yetkisiz', `Tek${tag}`);
  const t = tech.page;

  await t.goto(`/staff/${ownerId}`);
  await expect(t.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
  await t.goto('/staff/performance');
  await expect(t.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
  for (const url of [
    `/api/v1/performance/${ownerId}?month=${istanbulMonth(-1)}`,
    `/api/v1/performance/${ownerId}/records?month=${istanbulMonth(-1)}&metric=maintCompleted`,
    `/api/v1/staff/${ownerId}`,
    `/api/v1/leave/balance/${ownerId}`,
    `/api/v1/performance?month=${istanbulMonth(-1)}`,
  ]) {
    const r = await t.request.get(url, { headers: H });
    expect([403, 404], url).toContain(r.status());
  }
  // Kendi performansı açılır; firma ortalaması adsızdır
  await t.goto('/me/performance');
  await expect(t.getByRole('heading', { level: 1, name: 'Performansım' })).toBeVisible();
  await expect(t.getByText(/Puan veya sıralama yoktur/)).toBeVisible();

  // Yetkili performans tablosu: kişi başına sayılar, puan/sıra sütunu yok
  await page.goto('/staff/performance');
  const table = page.getByTestId('performance-table');
  await expect(table).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Kişi' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: /puan|sıra|skor/i })).toHaveCount(0);
  await expect(page.getByText(/otomatik karar için kullanılmaz/)).toBeVisible();
  await tech.ctx.close();
});

/**
 * 19.12.2026 (ofisin günlük hızı): Onaylar'da satırdan Onayla / gerekçeli Reddet ve seçip toplu onay; liste sayfa
 * yenilenmeden güncellenir. Teknisyen Onaylar adresini açınca yetki uyarısı görür.
 */
test('onaylar: satırdan onay, gerekçeli ret ve toplu onay; teknisyen sayfayı açamaz', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const tag = tagOf();
  await loginOwner(page);
  const tech = await staffPage(page, browser, 'Teknisyen', 'Avansci', `Tek${tag}`);
  const t = tech.page;
  const advance = async (amount: string) => {
    const r = await t.request.post('/api/v1/advances', { headers: H, data: { amount, reason: `E2E ${tag}`, clientId: crypto.randomUUID() } });
    expect(r.status(), await r.text()).toBe(201);
    return (await r.json()) as { id: string; number: string };
  };
  const [a1, a2, a3, a4] = [await advance('101'), await advance('102'), await advance('103'), await advance('104')];

  await page.goto('/staff/approvals');
  const row = (n: string) => page.locator('li', { hasText: n });
  // Satırdan onay: düğmeler kalkar, avans "Ödeme bekliyor" olur (sayfa yenilenmeden).
  await row(a1.number).getByRole('button', { name: 'Onayla' }).click();
  await expect(page.getByText('Onaylandı').first()).toBeVisible();
  await expect(row(a1.number).getByRole('button', { name: 'Onayla' })).toHaveCount(0);
  await expect(row(a1.number).getByText('Ödeme bekliyor')).toBeVisible();

  // Ret gerekçesiz gönderilmez.
  await row(a2.number).getByRole('button', { name: 'Reddet' }).click();
  const dialog = page.getByRole('dialog', { name: 'Talebi reddet' });
  await expect(dialog.getByRole('button', { name: 'Reddet' })).toBeDisabled();
  await dialog.getByLabel('Gerekçe').fill('Bu ay bütçe yok');
  await dialog.getByRole('button', { name: 'Reddet' }).click();
  await expect(page.getByText('Reddedildi').first()).toBeVisible();
  await expect(row(a2.number)).toHaveCount(0);

  // Toplu onay: iki satır seçilir, tek düğmeyle onaylanır.
  await row(a3.number).getByRole('checkbox').check();
  await row(a4.number).getByRole('checkbox').check();
  await expect(page.getByText('2 talep seçili')).toBeVisible();
  await page.getByRole('button', { name: 'Seçilenleri onayla' }).click();
  await expect(page.getByText('2 talep onaylandı.')).toBeVisible();
  await expect(row(a3.number).getByText('Ödeme bekliyor')).toBeVisible();
  await expect(row(a4.number).getByText('Ödeme bekliyor')).toBeVisible();

  // Teknisyen: adresle açınca yetki uyarısı (sunucu zaten boş dönüyordu; görünüm tutarlı).
  await t.goto('/staff/approvals');
  await expect(t.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
  await tech.ctx.close();
});

/** Firmanın saat diliminde şu andan `delta` dakika sonrası "SS:DD" (gece yarısını aşarsa null). */
function istanbulHm(delta: number) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const m = Number(p.find((x) => x.type === 'hour')!.value) * 60 + Number(p.find((x) => x.type === 'minute')!.value) + delta;
  if (m < 0 || m >= 24 * 60) return null;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

test('ana sayfa hatırlatması: kişinin mesai saatine 15 dk kala Günü başlat, basınca kalkar; bitişe 15 dk kala Günü bitir', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const dow = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Istanbul', weekday: 'short' }).format(new Date());
  const start = istanbulHm(10);
  const end = istanbulHm(180);
  const soonEnd = istanbulHm(10);
  const pastStart = istanbulHm(-60);
  // Hafta sonu (firmanın kapalı günü) ve gece yarısına yakın saatlerde anlamsız; atlanır.
  test.skip(['Sat', 'Sun'].includes(dow) || !start || !end || !soonEnd || !pastStart, 'iş günü saatinde çalışır');
  const tag = tagOf();
  await loginOwner(page);
  const tech = await staffPage(page, browser, 'Teknisyen', 'Hatirlat', `Tek${tag}`);
  const t = tech.page;

  // Personel kartı > Mesai saatleri: başlangıç 10 dk sonra → hatırlatma şimdiden görünmeli (15 dk kala).
  await page.goto(`/staff/${tech.id}`);
  const card = page.getByTestId('staff-work-hours');
  await expect(card.getByText(/Firmanın mesai saatleri geçerli/)).toBeVisible();
  await card.getByLabel('Mesai başlangıcı').fill(start!);
  await card.getByLabel('Mesai bitişi').fill(end!);
  await card.getByRole('button', { name: 'Kaydet' }).click();
  await expect(card.getByText(`Bu kişiye özel: ${start} – ${end}`)).toBeVisible();

  await t.goto('/');
  const prompt = t.getByTestId('attendance-prompt');
  await expect(prompt).toHaveAttribute('data-kind', 'start');
  await expect(prompt.getByText(`Mesai başlangıcınız ${start}`)).toBeVisible();
  await prompt.getByRole('button', { name: 'Günü başlat' }).click();
  await expect(prompt).toHaveCount(0);
  // Benim işlerim'de kart duruyor.
  await t.goto('/me');
  await expect(t.getByText('Çalışıyorsunuz')).toBeVisible();

  // Bitiş 10 dk sonra → "Günü bitir" ana sayfaya gelir, basınca (onayla) kalkar.
  await page.goto(`/staff/${tech.id}`);
  await card.getByLabel('Mesai başlangıcı').fill(pastStart!);
  await card.getByLabel('Mesai bitişi').fill(soonEnd!);
  await card.getByRole('button', { name: 'Kaydet' }).click();
  await expect(card.getByText(`Bu kişiye özel: ${pastStart} – ${soonEnd}`)).toBeVisible();
  await t.goto('/');
  await expect(prompt).toHaveAttribute('data-kind', 'end');
  await prompt.getByRole('button', { name: 'Günü bitir' }).click();
  await t.getByRole('dialog').getByRole('button', { name: 'Günü bitir' }).click();
  await expect(prompt).toHaveCount(0);
  // Gün bitti: tekrar "Günü başlat" çıkmaz.
  await t.reload();
  await expect(t.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(prompt).toHaveCount(0);

  // Firmanın saatine dön.
  await page.goto(`/staff/${tech.id}`);
  await card.getByRole('button', { name: 'Firmanın saatine dön' }).click();
  await expect(card.getByText(/Firmanın mesai saatleri geçerli/)).toBeVisible();
  await tech.ctx.close();
});
