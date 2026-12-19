import { expect, test, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

const H = { 'x-requested-with': 'artlift' };
test.use({ geolocation: { latitude: 40.2219, longitude: 28.9667, accuracy: 10 }, permissions: ['geolocation'], actionTimeout: 15_000 });

/** Ekranda görünen depo miktarı (ör. "4 adet"). */
const qtyText = (n: number) => new RegExp(`^${n}\\s*adet$`);

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

/**
 * Stok akışı: malzeme → merkeze giriş → teknisyenin araç deposu → transfer → teknisyen aracında görür →
 * bakımda parçayı seçer, araç stoğu düşer → sayım farkı → hareket iptali → yetersiz stok uyarısı.
 */
test('malzeme, giriş, araç deposu, transfer, sahada kullanım, sayım ve iptal', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const tag = String(Date.now()).slice(-6);
  const name = `E2E Kapı kontağı ${tag}`;
  await loginOwner(page);
  // Eksi stok kapalı olmalı (yetersiz stok uyarısı için); test sonunda eski haline döner.
  const before = await (await page.request.get('/api/v1/settings/stock', { headers: H })).json();
  await page.request.put('/api/v1/settings/stock', { headers: H, data: { allowNegative: false } });

  try {
    // 1) Malzeme: yalnızca ad yazılarak kaydedilir; kod sistemden gelir.
    await page.goto('/stock/materials/new');
    await page.getByLabel('Malzeme adı').fill(name);
    // Liftdesk'ten gelen alanlar: fiş kısa adı (kalan karakter), garanti, "bakım listesinde göster".
    // Seyrek alanlar "Ek bilgiler" altında kapalı gelir.
    const extra = page.getByRole('button', { name: /^Ek bilgiler/ });
    await expect(extra).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByLabel('Fiş kısa adı')).toBeHidden();
    await extra.click();
    await page.getByLabel('Fiş kısa adı').fill('Kapı kont.');
    await expect(page.getByText('20 karakter kaldı')).toBeVisible();
    await page.getByLabel('Garanti (yıl)').fill('2');
    await page.getByLabel('Arıza ve bakım listesinde göster').check();
    await page.getByRole('button', { name: 'Malzemeyi kaydet' }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.getByText(/^MZ-\d{4}/)).toBeVisible();
    const materialUrl = page.url();

    // 2) Merkez depoya giriş: malzeme sayfasından açılınca satır hazır, depo ön seçili.
    await page.getByRole('link', { name: 'Stok hareketi' }).click();
    await expect(page.getByRole('tab', { name: 'Giriş' })).toHaveAttribute('aria-selected', 'true');
    await page.getByLabel(`${name} miktarı`, { exact: true }).fill('10');
    await page.getByLabel('Tedarikçi').fill('E2E Tedarik');
    await page.getByRole('button', { name: 'Girişi kaydet' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /SH-\d{4}-\d{4}/ })).toBeVisible();

    // 3) Teknisyen ve araç deposu (teknisyeni seçmek yeterli; ad önerilir).
    const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
    const techRole = roles.find((r) => r.name === 'Teknisyen')!;
    const phone = randomPhone();
    const created = await mk(page, '/api/v1/users', { firstName: 'Stok', lastName: `Tek${tag}`, phone, roleAssignments: [{ roleId: techRole.id }] });
    await page.goto('/stock/depots');
    await page.getByRole('button', { name: 'Yeni depo' }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByLabel('Sorumlu teknisyen').selectOption({ label: `Stok Tek${tag}` });
    await dlg.getByRole('button', { name: 'Depoyu kaydet' }).click();
    await expect(page.getByRole('heading', { level: 1, name: `Araç – Stok Tek${tag}` })).toBeVisible();
    const vehicleId = page.url().split('/').pop()!;

    // 4) Merkezden araca transfer (malzeme aranarak eklenir).
    await page.goto('/stock/movements/new');
    await page.getByRole('tab', { name: 'Transfer' }).click();
    await page.getByLabel('Giren depo').selectOption({ value: vehicleId });
    await page.getByPlaceholder('Malzeme ara ve ekle').fill(name);
    await page.getByRole('button', { name: new RegExp(name) }).click();
    await expect(page.getByText('depoda: 10 adet').first()).toBeVisible();
    // Seçimden sonra imleç doğrudan miktar kutusuna geçer.
    await expect(page.getByLabel(`${name} miktarı`, { exact: true })).toBeFocused();
    // Aranan malzeme zaten eklendi: "henüz malzeme yok" değil, doğru mesaj görünür.
    await page.getByPlaceholder('Malzeme ara ve ekle').fill(name);
    await expect(page.getByText('Eşleşen malzemelerin hepsi zaten eklendi.')).toBeVisible();
    await page.getByLabel(`${name} miktarı`, { exact: true }).fill('4');
    await page.getByRole('button', { name: 'Transferi kaydet' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /SH-\d{4}-\d{4}/ })).toBeVisible();
    await expect(page.getByText('Transfer', { exact: true }).first()).toBeVisible();

    // 5) Yetersiz stok: merkezde 6 varken 100 çıkış istenir, açık uyarı görünür.
    await page.goto('/stock/movements/new?type=OUT');
    await page.getByRole('button', { name: 'Fire' }).click();
    await page.getByPlaceholder('Malzeme ara ve ekle').fill(name);
    await page.getByRole('button', { name: new RegExp(name) }).click();
    await page.getByLabel(`${name} miktarı`, { exact: true }).fill('100');
    await page.getByRole('button', { name: 'Çıkışı kaydet' }).click();
    await expect(page.getByRole('alert').filter({ hasText: `Stok yetersiz: ${name}` })).toBeVisible();

    // 6) Teknisyen: aracındaki stokta görür.
    const tctx = await browser.newContext({ locale: 'tr-TR', geolocation: { latitude: 40.2219, longitude: 28.9667, accuracy: 10 }, permissions: ['geolocation'] });
    const tech = await tctx.newPage();
    await tech.goto('/login');
    await tech.getByLabel('Telefon numarası').fill(phone);
    await tech.getByLabel('Şifre', { exact: true }).fill(created.tempPassword);
    await tech.getByRole('button', { name: 'Giriş yap' }).click();
    await tech.waitForURL(/change-password/);
    await tech.getByLabel('Mevcut şifre').fill(created.tempPassword);
    await tech.getByLabel('Yeni şifre', { exact: true }).fill('Teknik1234');
    await tech.getByLabel('Yeni şifre (tekrar)').fill('Teknik1234');
    await tech.getByRole('button', { name: /Şifreyi kaydet/ }).click();
    await tech.waitForURL((u) => !u.pathname.startsWith('/change-password'));
    // Teknisyen ofis stok ekranlarını menüde görmez.
    await expect(tech.getByRole('link', { name: 'Malzemeler' })).toHaveCount(0);
    await tech.getByRole('link', { name: 'Aracımdaki stok' }).click();
    const myRow = tech.locator('li', { hasText: name });
    await expect(myRow.getByText(qtyText(4))).toBeVisible();

    // 7) Teknisyen bakımda parçayı listeden seçer (araçta: 4), miktarı 2 yapar ve tamamlar.
    const c = await mk(page, '/api/v1/customers', { name: `E2E Stok Sitesi ${tag}` });
    // Bina konumu girilmiş (konumsuz binada önce "ilk konum kaydı" penceresi çıkar; ayrı test: location-first.spec).
    const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Stok Blok ${tag}`, latitude: 40.2219, longitude: 28.9667 });
    const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'A Asansörü' });
    await tech.goto(`/field/scan?code=${e.code}`);
    await tech.waitForURL(/\/field\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    await expect(tech.getByRole('button', { name: /: tümü uygun$/ }).first()).toBeVisible();
    for (const btn of await tech.getByRole('button', { name: /: tümü uygun$/ }).all()) await btn.click();
    await tech.getByPlaceholder('Parça ara (ad, kod)').fill(name);
    const option = tech.getByRole('button', { name: new RegExp(name) });
    await expect(option.getByText('araçta: 4 adet')).toBeVisible();
    await expect(option.getByText('Bakım', { exact: true })).toBeVisible();
    await option.click();
    await tech.getByRole('button', { name: `${name} miktarını artır` }).click();
    await expect(tech.getByLabel(`${name} miktarı`, { exact: true })).toHaveValue('2');
    // Taslak telefonda: sayfa yenilense de seçilen parça durur.
    await tech.reload();
    await expect(tech.getByLabel(`${name} miktarı`, { exact: true })).toHaveValue('2');
    // Listede olmayan parça elle yazılır (stoktan düşmez).
    await tech.getByRole('button', { name: 'Listede yok, elle yaz' }).click();
    await tech.getByLabel('Parça adı').fill('Özel vida');
    await tech.getByRole('button', { name: 'Parça ekle' }).click();
    await expect(tech.getByText('Elle yazıldı · stoktan düşmez')).toBeVisible();
    const maintenanceId = tech.url().split('/').pop()!;
    await tech.getByRole('switch', { name: 'Yönetici / sorumlu bilgilendirildi' }).click();
    await tech.getByRole('button', { name: 'Bakımı tamamla' }).click();
    await tech.getByRole('dialog').getByRole('button', { name: 'Bakımı tamamla' }).click();
    await expect(tech.getByText(/Bakım tamamlandı: BK-\d{4}-\d{4}/).first()).toBeVisible();
    await tech.goto('/stock/my');
    await expect(tech.locator('li', { hasText: name }).getByText(qtyText(2))).toBeVisible();
    await tctx.close();

    // Ofis: bakım formunda parça birimiyle, elle yazılan "kayıtsız parça" olarak görünür.
    await page.goto(`/maintenance/${maintenanceId}`);
    await expect(page.locator('li', { hasText: name }).getByText(/×\s*2\s*adet/)).toBeVisible();
    await expect(page.locator('li', { hasText: 'Özel vida' }).getByText('Kayıtsız parça')).toBeVisible();

    // Ofis: kullanım hareketi malzemenin son hareketlerinde, bakım bağlantısıyla.
    await page.goto(materialUrl);
    await page.getByRole('link', { name: /Kullanım/ }).first().click();
    await expect(page.getByRole('link', { name: /BK-\d{4}-\d{4}/ })).toBeVisible();

    // 8) Sayım: araçta 2 görünürken 1 sayılır → 1 fark.
    await page.goto(`/stock/count?depot=${vehicleId}`);
    await page.getByLabel(`${name} sayılan miktar`).fill('1');
    await expect(page.getByText('1 satır sayıldı, 1 fark')).toBeVisible();
    await page.getByRole('button', { name: 'Sayımı kaydet' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Sayımı kaydet' }).click();
    await expect(page.getByText('Sayım kaydedildi: 1 satır, 1 fark.')).toBeVisible();

    // 9) İptal: sayım hareketi gerekçeyle iptal edilir, araç tekrar 2 olur.
    await page.getByRole('link', { name: /hareketini aç/ }).click();
    await page.getByRole('button', { name: 'İptal et' }).click();
    await page.getByRole('dialog').getByLabel('İptal gerekçesi').fill('Yanlış sayım');
    await page.getByRole('dialog').getByRole('button', { name: 'İptal et' }).click();
    await expect(page.getByText('Bu hareket iptal edildi.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'İptal et' })).toHaveCount(0);
    await page.goto(`/stock/depots/${vehicleId}`);
    await expect(page.locator('li', { hasText: name }).getByText(qtyText(2))).toBeVisible();
  } finally {
    await page.request.put('/api/v1/settings/stock', { headers: H, data: before });
  }
});

/** Kritik seviyenin altındaki malzeme listede işaretlenir ve süzgeçle bulunur. */
test('stok listesi ve kritik altı süzgeci çalışır', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  await mk(page, '/api/v1/materials', { name: `E2E Kritik ${tag}`, criticalLevel: 5, warrantyYears: 2, showInField: true });
  await page.goto('/stock/materials');
  await page.getByRole('button', { name: 'Kritik altında' }).click();
  await page.getByLabel('Kod, ad, marka veya barkod ara').fill(`E2E Kritik ${tag}`);
  const row = page.locator('tr', { hasText: `E2E Kritik ${tag}` });
  await expect(row).toBeVisible();
  await expect(row.getByText('Kritik altında')).toBeVisible();
  // "Arıza ve bakım listesinde göster" etiketi ve garanti sütunu.
  await expect(row.getByText('Bakım', { exact: true })).toBeVisible();
  // Kritik görünümünde eksik miktar ve son giriş; garanti sütunu normal listede.
  await expect(row.getByTestId('shortage')).toHaveText(/5\s*adet/);
  await expect(row.getByText('Henüz giriş yok')).toBeVisible();
  await page.getByRole('button', { name: 'Kritik altında' }).click();
  await expect(row.getByRole('cell', { name: '2 yıl' })).toBeVisible();
});
