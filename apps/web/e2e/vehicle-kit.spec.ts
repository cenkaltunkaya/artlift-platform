import { expect, test, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

const H = { 'x-requested-with': 'artlift' };

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

/**
 * 19.12 kullanıcı denemesi (depocu): her araçta bulunması gereken parçalar listesi; eksikler araç sayfasında,
 * "Eksikleri tamamla" merkezden araca eksik miktarlarla dolu transfer açar; liste başka araca kopyalanır.
 */
test('araç donanım listesi: hazırla, eksikleri tamamla, başka araca kopyala', async ({ page }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const depots = (await (await page.request.get('/api/v1/depots', { headers: H })).json()) as { id: string; isDefault: boolean }[];
  const central = depots.find((d) => d.isDefault)!.id;
  const a = await mk(page, '/api/v1/materials', { name: `E2E Kapı kontağı ${tag}`, unit: 'PIECE' });
  const b = await mk(page, '/api/v1/materials', { name: `E2E Halat klipsi ${tag}`, unit: 'PIECE' });
  await mk(page, '/api/v1/stock/movements', { type: 'IN', targetDepotId: central, lines: [{ materialId: a.id, quantity: 20 }, { materialId: b.id, quantity: 20 }] });
  const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const techRole = roles.find((r) => r.name === 'Teknisyen')!.id;
  const t1 = await mk(page, '/api/v1/users', { firstName: 'E2E Donanım', lastName: `Bir${tag}`, phone: randomPhone(), roleAssignments: [{ roleId: techRole }] });
  const t2 = await mk(page, '/api/v1/users', { firstName: 'E2E Donanım', lastName: `İki${tag}`, phone: randomPhone(), roleAssignments: [{ roleId: techRole }] });
  const v1 = await mk(page, '/api/v1/depots', { type: 'VEHICLE', name: `E2E Araç A ${tag}`, userId: t1.user?.id ?? t1.id });
  const v2 = await mk(page, '/api/v1/depots', { type: 'VEHICLE', name: `E2E Araç B ${tag}`, userId: t2.user?.id ?? t2.id });
  await mk(page, '/api/v1/stock/movements', { type: 'TRANSFER', sourceDepotId: central, targetDepotId: v1.id, lines: [{ materialId: a.id, quantity: 1 }] });

  // Liste hazırla: kontak 3, klips 2.
  await page.goto(`/stock/depots/${v1.id}`);
  const kit = page.getByTestId('vehicle-kit');
  await kit.getByRole('button', { name: 'Listeyi hazırla' }).click();
  const dialog = page.getByRole('dialog');
  for (const [name, qty] of [[`E2E Kapı kontağı ${tag}`, '3'], [`E2E Halat klipsi ${tag}`, '2']]) {
    await dialog.getByPlaceholder('Malzeme ekle').fill(name);
    await dialog.getByRole('button', { name: new RegExp(name) }).click();
    await expect(dialog.getByLabel(`${name} için miktar`)).toBeFocused();
    await dialog.getByLabel(`${name} için miktar`).fill(qty);
  }
  await dialog.getByRole('button', { name: 'Kaydet' }).click();
  await expect(kit).toContainText('2 malzeme · 2 eksik');
  await expect(kit.getByText('Eksik 2 adet')).toHaveCount(2);

  // Eksikleri tamamla: transfer formu merkez → araç, eksik miktarlarla dolu.
  await page.getByRole('link', { name: 'Eksikleri tamamla (2)' }).click();
  await expect(page.getByLabel('Giren depo')).toHaveValue(v1.id);
  await expect(page.getByLabel('Çıkan depo')).toHaveValue(central);
  await expect(page.getByLabel(`E2E Kapı kontağı ${tag} miktarı`)).toHaveValue('2');
  await expect(page.getByLabel(`E2E Halat klipsi ${tag} miktarı`)).toHaveValue('2');
  await page.getByRole('button', { name: 'Transferi kaydet' }).click();
  await expect(page).toHaveURL(/\/stock\/movements\/[0-9a-f-]{36}$/);
  await page.goto(`/stock/depots/${v1.id}`);
  await expect(page.getByTestId('vehicle-kit')).toContainText('hepsi tamam');
  await expect(page.getByRole('link', { name: /Eksikleri tamamla/ })).toHaveCount(0);

  // Başka araca kopyala.
  await page.goto(`/stock/depots/${v2.id}`);
  await page.getByTestId('vehicle-kit').getByRole('button', { name: 'Listeyi hazırla' }).click();
  await page.getByRole('dialog').getByLabel('Başka araçtan kopyala').selectOption(v1.id);
  await expect(page.getByRole('dialog').getByLabel(`E2E Kapı kontağı ${tag} için miktar`)).toHaveValue('3');
  await page.getByRole('dialog').getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByTestId('vehicle-kit')).toContainText('2 malzeme · 2 eksik');
  await page.goto('/stock/depots');
  await expect(page.getByRole('link', { name: new RegExp(`E2E Araç B ${tag}`) })).toContainText('2 eksik');
});

test('teknisyen aracındaki eksikleri görür ve ofisten ister; yetkiliye bildirim gelir', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const phone = randomPhone();
  const created = await mk(page, '/api/v1/users', { firstName: 'E2E İsteyen', lastName: `Tek${tag}`, phone, roleAssignments: [{ roleId: roles.find((r) => r.name === 'Teknisyen')!.id }] });
  const v = await mk(page, '/api/v1/depots', { type: 'VEHICLE', name: `E2E Araç İ ${tag}`, userId: created.user?.id ?? created.id });
  const a = await mk(page, '/api/v1/materials', { name: `E2E Fotosel ${tag}`, unit: 'PIECE' });
  const put = await page.request.put(`/api/v1/depots/${v.id}/targets`, { headers: H, data: { version: v.version, items: [{ materialId: a.id, target: 2 }] } });
  expect(put.status()).toBe(200);

  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 } });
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

  await p.goto('/stock/my');
  await expect(p.getByText('Aracınızda 1 malzeme eksik')).toBeVisible();
  await expect(p.getByText('Eksik 2 adet')).toBeVisible();
  await p.getByRole('button', { name: 'Eksikleri ofisten iste' }).click();
  await p.getByRole('dialog').getByLabel('Not (isteğe bağlı)').fill(`E2E not ${tag}`);
  await p.getByRole('dialog').getByRole('button', { name: 'İste' }).click();
  await expect(p.getByText('İsteğiniz ofise iletildi.')).toBeVisible();
  await ctx.close();

  const notes = (await (await page.request.get('/api/v1/notifications', { headers: H })).json()) as { items: { type: string; data: { note?: string; url?: string } }[] };
  const n = notes.items.find((x) => x.type === 'stock.restock_requested' && x.data.note === `E2E not ${tag}`);
  expect(n?.data.url).toBe(`/stock/depots/${v.id}`);
});
