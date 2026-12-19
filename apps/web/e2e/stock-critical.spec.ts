import { expect, test, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

const H = { 'x-requested-with': 'artlift' };

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

/**
 * 19.12 kullanıcı denemesi (ofis/satın alma): kritik stok listesinde eksik miktar ve son tedarikçi,
 * "Sipariş listesi" Excel'i, Türkçe ek aramada bulunur, hareketlerde malzeme süzgeci,
 * transferde giren depo boş gelir, araç sayfasında "Bu araca gönder" / "Merkeze iade".
 */
test('kritik stok, sipariş listesi, malzeme süzgeci, araca gönder', async ({ page }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const depots = (await (await page.request.get('/api/v1/depots', { headers: H })).json()) as { id: string; isDefault: boolean }[];
  const central = depots.find((d) => d.isDefault)!.id;
  const mat = await mk(page, '/api/v1/materials', { name: `E2E Kapı kontağı ${tag}`, unit: 'PIECE', criticalLevel: 10 });
  await mk(page, '/api/v1/stock/movements', { type: 'IN', targetDepotId: central, supplier: `E2E Tedarik ${tag}`, lines: [{ materialId: mat.id, quantity: 3, unitCost: 42 }] });

  // Kritik altı: eksik 7, son tedarikçi; Excel düğmesi "Sipariş listesi" olur.
  await page.goto('/stock/materials');
  await page.getByPlaceholder('Kod, ad, marka veya barkod ara').fill('kontak ' + tag);
  await page.getByRole('button', { name: /Kritik altında/ }).click();
  const row = page.getByRole('row', { name: new RegExp(`E2E Kapı kontağı ${tag}`) });
  await expect(row.getByTestId('shortage')).toHaveText(/7\s*adet/);
  await expect(row.getByText(`E2E Tedarik ${tag}`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sipariş listesi' })).toBeVisible();

  // Hareketler: malzemeye göre süz.
  await page.goto('/stock/movements');
  const filter = page.getByTestId('movement-material-filter');
  await filter.getByPlaceholder('Malzemeye göre süz').fill('kontak ' + tag);
  await filter.getByRole('button', { name: new RegExp(`E2E Kapı kontağı ${tag}`) }).click();
  await expect(page.getByRole('button', { name: new RegExp(`E2E Kapı kontağı ${tag}`) })).toBeVisible();
  await expect(page.getByRole('link', { name: /SH-\d{4}-\d{4}/ })).toHaveCount(1);
  await expect(page.getByRole('link', { name: /SH-\d{4}-\d{4}/ })).toContainText(/3\s*adet/);

  // Transfer merkezden açılınca giren depo boş; kaydet düğmesi depo seçilmeden çalışmaz.
  await page.goto('/stock/movements/new?type=TRANSFER');
  await expect(page.getByLabel('Giren depo')).toHaveValue('');

  // Araç deposu sayfası: "Bu araca gönder" hedefi araç, kaynak merkez.
  const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const tech = await mk(page, '/api/v1/users', { firstName: 'E2E Kritik', lastName: `Tek${tag}`, phone: randomPhone(), roleAssignments: [{ roleId: roles.find((r) => r.name === 'Teknisyen')!.id }] });
  const vehicle = await mk(page, '/api/v1/depots', { type: 'VEHICLE', name: `E2E Araç ${tag}`, userId: tech.user?.id ?? tech.id });
  await page.goto(`/stock/depots/${vehicle.id}`);
  await page.getByRole('link', { name: 'Bu araca gönder' }).click();
  await expect(page.getByLabel('Giren depo')).toHaveValue(vehicle.id);
  await expect(page.getByLabel('Çıkan depo')).toHaveValue(central);
  await page.goto(`/stock/depots/${vehicle.id}`);
  await page.getByRole('link', { name: 'Merkeze iade' }).click();
  await expect(page.getByLabel('Çıkan depo')).toHaveValue(vehicle.id);
  await expect(page.getByLabel('Giren depo')).toHaveValue(central);

  // Cenk 19.12: kritik seviye yalnız depolardaki stokla; araçtaki malzeme sayılmaz.
  await mk(page, '/api/v1/stock/movements', { type: 'TRANSFER', sourceDepotId: central, targetDepotId: vehicle.id, lines: [{ materialId: mat.id, quantity: 2 }] });
  await page.goto('/stock/materials?belowCritical=true');
  await page.getByPlaceholder('Kod, ad, marka veya barkod ara').fill('kontak ' + tag);
  const row2 = page.getByRole('row', { name: new RegExp(`E2E Kapı kontağı ${tag}`) });
  await expect(row2.getByText('araçlarla 3 adet')).toBeVisible();
  await expect(row2.getByTestId('shortage')).toHaveText(/9\s*adet/);
  await page.screenshot({ path: 'test-results/critical-central.png' });
  await page.goto(`/stock/materials/${mat.id}`);
  await expect(page.getByText('Depolarda 1 adet var (araçlar sayılmaz).')).toBeVisible();
});

/** Malzeme formunda "Satın alma" bölümü: tedarikçi, raf yeri, en az sipariş; kritik altı listede sipariş önerisi. */
test('malzeme formu Satın alma bölümü ve sipariş önerisi', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  await page.goto('/stock/materials/new');
  await page.getByLabel('Malzeme adı').fill(`E2E Halat ${tag}`);
  await page.getByLabel('Birim', { exact: true }).selectOption('METER');
  await page.getByLabel('Kritik stok seviyesi').fill('50');
  const section = page.getByRole('button', { name: /Satın alma/ });
  await expect(section).toHaveAttribute('aria-expanded', 'false');
  await section.click();
  await page.getByLabel('Varsayılan tedarikçi').fill(`E2E Halat Ltd ${tag}`);
  await page.getByLabel('Raf yeri').fill('B1');
  await page.getByLabel('En az sipariş miktarı').fill('100');
  await page.getByRole('button', { name: 'Malzemeyi kaydet' }).click();
  await page.waitForURL(/\/stock\/materials\/[0-9a-f-]{36}$/);
  await expect(page.getByText(`Raf B1 · E2E Halat Ltd ${tag}`, { exact: false })).toBeVisible();
  await expect(page.getByText('En az sipariş: 100 metre')).toBeVisible();

  await page.goto('/stock/materials?belowCritical=true');
  await page.getByPlaceholder('Kod, ad, marka veya barkod ara').fill('halat ' + tag);
  const row = page.getByRole('row', { name: new RegExp(`E2E Halat ${tag}`) });
  await expect(row.getByTestId('shortage')).toContainText(/50\s*metre/);
  await expect(row.getByTestId('order-qty')).toHaveText('Sipariş: 100 metre');
  await expect(row.getByText(`E2E Halat Ltd ${tag}`)).toBeVisible();
});

/** Stok girişinde tedarikçi: ilk malzemenin varsayılan tedarikçisi yazılır, daha önce yazılan adlar önerilir. */
test('stok girişinde varsayılan tedarikçi ve öneri listesi', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  await mk(page, '/api/v1/materials', { name: `E2E Buton ${tag}`, unit: 'PIECE', defaultSupplier: `E2E Buton Ltd ${tag}` });
  await page.goto('/stock/movements/new?type=IN');
  const supplier = page.getByLabel('Tedarikçi');
  await expect(supplier).toHaveValue('');
  await page.getByPlaceholder(/Malzeme ara/).fill(`Buton ${tag}`);
  await page.getByRole('button', { name: new RegExp(`E2E Buton ${tag}`) }).click();
  await expect(supplier).toHaveValue(`E2E Buton Ltd ${tag}`);
  await expect(page.locator(`#stock-suppliers option[value="E2E Buton Ltd ${tag}"]`)).toHaveCount(1);
});
