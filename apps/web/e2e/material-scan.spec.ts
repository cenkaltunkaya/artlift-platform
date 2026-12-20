import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

const H = { 'x-requested-with': 'artlift' };

/**
 * 20.12 malzeme QR etiketi ve okutma. Kamera testte yok: "Okut" penceresinde kod elle yazılır (aynı arama yolu).
 * Listeden okutunca kart açılır; sayımda listedeki satırın miktar kutusuna gidilir; etiket sayfası kodu ve rafı basar;
 * QR adresi (/stock/m/<kod>) karta yönlendirir.
 */
test('okut: listede, sayımda, harekette; raf etiketi ve QR adresi', async ({ page }) => {
  test.setTimeout(120_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const depots = (await (await page.request.get('/api/v1/depots', { headers: H })).json()) as { id: string; isDefault: boolean }[];
  const central = depots.find((d) => d.isDefault)!.id;
  const r = await page.request.post('/api/v1/materials', { headers: H, data: { name: `E2E Okut fotosel ${tag}`, unit: 'PIECE', barcode: `869${tag}`, shelfLocation: `R-${tag}` } });
  const m = (await r.json()) as { id: string; code: string };
  await page.request.post('/api/v1/stock/movements', { headers: H, data: { type: 'IN', targetDepotId: central, lines: [{ materialId: m.id, quantity: 3 }] } });

  // Malzeme listesi (Okut düğmesi telefon/tablet genişliğinde; masaüstünde barkod tabancası arama kutusuna yazar): barkodla bulunur, kart açılır.
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto('/stock/materials');
  await page.getByRole('button', { name: 'Okut', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Malzeme okut' });
  await dialog.getByLabel('Malzeme kodu veya barkod').fill('YOK-000');
  await dialog.getByRole('button', { name: 'Bul' }).click();
  await expect(dialog.getByRole('alert')).toContainText('"YOK-000" koduna veya barkoduna sahip malzeme yok.');
  await dialog.getByLabel('Malzeme kodu veya barkod').fill(`869${tag}`);
  await dialog.getByRole('button', { name: 'Bul' }).click();
  await expect(page).toHaveURL(new RegExp(`/stock/materials/${m.id}$`));
  await page.setViewportSize({ width: 1280, height: 860 });

  // Karttan QR etiketi.
  await page.getByRole('link', { name: 'QR etiketi' }).click();
  await expect(page).toHaveURL(/\/stock\/materials\/labels\?ids=/);
  await expect(page.getByText('1 etiket, 1 yaprak')).toBeVisible();
  await expect(page.locator('.label-cell').filter({ hasText: m.code })).toContainText(`Raf R-${tag}`);

  // Sayım: süzgeçte başka bir şey yazılıyken okutulan satır bulunur, miktar kutusuna gidilir.
  await page.goto(`/stock/count?depot=${central}`);
  await page.getByPlaceholder('Listede ara (ad veya kod)').fill('zzz-yok');
  await page.getByRole('button', { name: 'Okut', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Malzeme kodu veya barkod').fill(m.code.toLowerCase());
  await page.getByRole('dialog').getByRole('button', { name: 'Bul' }).click();
  await expect(page.getByLabel(`E2E Okut fotosel ${tag} sayılan miktar`)).toBeFocused();

  // Stok hareketi: okutulan malzeme satıra eklenir; ikinci kez okutunca yeni satır açılmaz.
  await page.goto('/stock/movements/new');
  await page.getByRole('button', { name: 'Okut', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Malzeme kodu veya barkod').fill(m.code);
  await page.getByRole('dialog').getByRole('button', { name: 'Bul' }).click();
  await expect(page.getByText(`E2E Okut fotosel ${tag}`)).toHaveCount(1);
  await page.getByRole('button', { name: 'Okut', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Malzeme kodu veya barkod').fill(m.code);
  await page.getByRole('dialog').getByRole('button', { name: 'Bul' }).click();
  await expect(page.getByText(`E2E Okut fotosel ${tag} zaten listede.`)).toBeVisible();

  // QR adresi (telefonun kendi kamerası) karta götürür.
  await page.goto(`/stock/m/${m.code}`);
  await expect(page).toHaveURL(new RegExp(`/stock/materials/${m.id}$`));
});
