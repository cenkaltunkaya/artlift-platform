import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Cenk 23.12: Ayarlar > Hızlı menü. Madde kapatılınca Hızlı oluştur'da görünmez; kişisel başlık eklenip maddeler
 * taşınır ve sıralanır (oklar + tutup sürükleme); Hızlı oluştur aynı sırayı gösterir; "Varsayılana dön". Telefon 390 px.
 */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
const H = { 'x-requested-with': 'artlift' };

const list = (page: Page) => page.getByTestId('quick-menu-list');
const itemRow = (page: Page, name: string) => list(page).getByTestId('quick-menu-item').filter({ hasText: name });

async function openSheet(page: Page) {
  await page.getByRole('button', { name: 'Hızlı oluştur (Alt+N)' }).last().click();
  const sheet = page.getByTestId('quick-sheet');
  await expect(sheet).toBeVisible();
  return sheet;
}
async function closeSheet(page: Page) {
  await page.getByTestId('quick-sheet').getByRole('button', { name: 'Kapat' }).click();
  await expect(page.getByTestId('quick-sheet')).toHaveCount(0);
  // Kapanış geçmişten bir adım geri alır; o bitmeden yenilenirse yenileme iptal olur (ERR_ABORTED).
  await expect.poll(() => page.evaluate(() => !!(window.history.state as Record<string, unknown> | null)?.['__artliftGuard'])).toBe(false);
}
/** Hızlı oluştur'daki başlıklar ve maddeleri sırayla. */
async function sheetLayout(page: Page) {
  const sheet = await openSheet(page);
  const out = await sheet.getByTestId('quick-section').evaluateAll((els) =>
    els.map((s) => ({ title: s.querySelector('h3')?.textContent ?? '', items: [...s.querySelectorAll('a')].map((a) => a.querySelector('.font-semibold')?.textContent ?? '') })),
  );
  await closeSheet(page);
  return out;
}

test.beforeEach(async ({ page }) => {
  await loginOwner(page);
  expect((await page.request.put('/api/v1/me/quick-menu', { headers: H, data: { menu: null } })).status()).toBe(200);
});
test.afterEach(async ({ page }) => {
  await page.request.put('/api/v1/me/quick-menu', { headers: H, data: { menu: null } });
});

test('madde kapatılınca Hızlı oluştur’da görünmez; Ayarlar’dan açılır, ‹ Ayarlar ile döner', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('link', { name: /Hızlı menü/ }).click();
  await expect(page).toHaveURL(/\/settings\/quick-menu$/);
  await expect(page.getByTestId('header-back')).toHaveText('Ayarlar');

  let sheet = await openSheet(page);
  await expect(sheet.getByRole('link', { name: /Cari ekle/ })).toBeVisible();
  await closeSheet(page);

  const sw = itemRow(page, 'Cari ekle').getByRole('switch', { name: 'Cari ekle' });
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('status').filter({ hasText: 'Kaydedildi' })).toBeVisible();

  sheet = await openSheet(page);
  await expect(sheet.getByRole('link', { name: /Arıza aç/ })).toBeVisible();
  await expect(sheet.getByRole('link', { name: /Cari ekle/ })).toHaveCount(0);
  await closeSheet(page);

  // Kalıcı (sunucuda): yeniden yükleyince de kapalı.
  await page.reload();
  await expect(itemRow(page, 'Cari ekle').getByRole('switch')).toHaveAttribute('aria-checked', 'false');

  await page.getByTestId('header-back').click();
  await expect(page).toHaveURL(/\/settings$/);
});

test('başlık ekle, maddeleri taşı ve sırala (oklar ve sürükleme); Hızlı oluştur aynı sırada; varsayılana dön', async ({ page }) => {
  await page.goto('/settings/quick-menu');
  await page.getByRole('button', { name: 'Başlık ekle' }).click();
  const name = page.getByLabel('Başlık adı');
  await expect(name).toHaveValue('Sık kullanılanlar');
  await name.fill('Sık kullanılanlar');
  await page.getByRole('button', { name: 'Kaydet' }).click();
  await expect(list(page).getByTestId('quick-menu-section').first()).toContainText('Sık kullanılanlar');

  // "Arıza aç" Kayıt aç başlığının ilk maddesi: bir kez yukarı = yeni başlığın altına geçer.
  await page.getByRole('button', { name: 'Yukarı taşı: Arıza aç' }).click();
  // "Tamirat" teklifi aşağıdan yukarı taşınır (her basış bir satır); başlığa gelince üstteki başlığa geçer.
  const up = page.getByRole('button', { name: 'Yukarı taşı: Tamirat' });
  for (let i = 0; i < 30; i++) {
    const rows = await list(page).locator('[data-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-row')));
    if (rows.indexOf('i:quote-REPAIR') === 1) break;
    await up.click();
  }
  // Sürükleme: "Tahsilat al" tutulup "Arıza aç"ın üstüne bırakılır.
  const grip = itemRow(page, 'Tahsilat al').getByTestId('quick-grip');
  const target = itemRow(page, 'Arıza aç');
  await target.scrollIntoViewIfNeeded();
  const g = (await grip.boundingBox())!;
  const tb = (await target.boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2, tb.y + 6, { steps: 12 });
  await page.mouse.up();

  const order = async () => list(page).locator('[data-row]').evaluateAll((els) => els.slice(0, 4).map((e) => e.getAttribute('data-row')));
  await expect.poll(order).toEqual([expect.stringMatching(/^s:c-/), 'i:quote-REPAIR', 'i:payment', 'i:fault']);
  await expect(page.getByRole('status').filter({ hasText: 'Kaydedildi' })).toBeVisible();

  const layout = await sheetLayout(page);
  expect(layout[0]).toEqual({ title: 'Sık kullanılanlar', items: ['Tamirat', 'Tahsilat al', 'Arıza aç'] });
  expect(layout[1]!.title).toBe('Kayıt aç');
  expect(layout[1]!.items).not.toContain('Arıza aç');

  // Başlık sırası: Kayıt aç başlığı en üste alınır (Sık kullanılanlar bloğu aşağı iner).
  await page.getByRole('button', { name: 'Yukarı taşı: Kayıt aç' }).click();
  expect((await sheetLayout(page)).map((s) => s.title).slice(0, 2)).toEqual(['Kayıt aç', 'Sık kullanılanlar']);

  // Başka cihazda da aynı (sunucuda saklanır).
  await page.reload();
  await expect(list(page).getByTestId('quick-menu-section').nth(1)).toContainText('Sık kullanılanlar');

  await page.getByRole('button', { name: 'Varsayılana dön' }).click();
  await expect(page.getByText('Varsayılan düzene dönüldü')).toBeVisible();
  await expect(list(page).getByText('Sık kullanılanlar')).toHaveCount(0);
  const def = await sheetLayout(page);
  expect(def.map((s) => s.title)).toEqual(['Kayıt aç', 'Teklif hazırla', 'Kendim için']);
  expect(def[0]!.items[0]).toBe('Arıza aç');
  await expect.poll(async () => (await page.request.get('/api/v1/me')).json().then((m) => m.user.quickMenu)).toBeNull();
});

test('kişisel başlık silinince maddeleri eski başlığına döner; bilinmeyen madde sunucuda reddedilir', async ({ page }) => {
  const bad = await page.request.put('/api/v1/me/quick-menu', { headers: H, data: { menu: { sections: [{ id: 'main', items: [{ key: 'yok-boyle' }] }] } } });
  expect(bad.status()).toBe(422);
  await page.request.put('/api/v1/me/quick-menu', {
    headers: H,
    data: { menu: { sections: [{ id: 'c-x1', title: 'Benim', items: [{ key: 'stock' }] }, { id: 'main', items: [] }] } },
  });
  await page.goto('/settings/quick-menu');
  await page.getByRole('button', { name: 'Başlığı sil: Benim' }).click();
  await expect(list(page).getByText('Benim')).toHaveCount(0);
  const rows = await list(page).locator('[data-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-row')));
  // Stok hareketi Kayıt aç başlığının sonuna döner (Teklif hazırla'dan önce).
  expect(rows.indexOf('i:stock')).toBe(rows.indexOf('s:quotes') - 1);
});
