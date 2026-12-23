import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginOwner, randomPhone, withOpenHours } from './helpers';

/**
 * Basılı tutma menüsü (Cenk 22.12, iPhone ana ekran uygulaması): kayda basılı tutunca telefonun "Aç / Paylaş" menüsü
 * yerine o kayda ait hızlı işlemler alttan açılır. Kısa dokunma kaydı açmaya devam eder; parmak kayarsa menü açılmaz.
 */
const H = { 'x-requested-with': 'artlift' };
const SHOTS = process.env.E2E_SHOT_DIR;
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

/** Gerçek parmak gibi: dokun, `ms` bekle, (isteğe bağlı kaydır) bırak. */
async function press(page: Page, target: Locator, ms = 700, moveY = 0) {
  await target.scrollIntoViewIfNeeded();
  // En kötü durum: satır ekranın altında, menü parmağın altında açılır (parmak kalkınca işlem seçilmemeli).
  await target.evaluate((el) => {
    const bar = document.querySelector('nav[aria-label] a[href="/"]')?.closest('nav')?.getBoundingClientRect().height ?? 0;
    const tab = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tabbar-h')) || bar || 72;
    window.scrollBy(0, el.getBoundingClientRect().bottom - (window.innerHeight - tab) + 8);
  });
  const box = (await target.boundingBox())!;
  const x = box.x + Math.min(60, box.width / 2);
  const y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  if (moveY) {
    await page.waitForTimeout(80);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + moveY }] });
  }
  await page.waitForTimeout(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

test('arıza satırına basılı tutunca menü açılır, "Acil yap" çalışır; kaydırınca açılmaz', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Basılı Cari ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Basılı Blok ${tag}` });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Basılı ${tag}` });
  // Mesai dışında (CI akşam da çalışır) arıza nöbetçiye atanır; menü havuzdaki arızanın işlemlerini bekler.
  const f = await withOpenHours(page, () => mk(page, '/api/v1/faults', { elevatorId: e.id, description: `E2E basılı kapı ${tag}` }));

  await page.goto(`/faults?q=${tag}`);
  const row = page.locator('li', { hasText: `E2E basılı kapı ${tag}` });
  await expect(row).toBeVisible();
  // Satır, iPhone'un kendi bağlantı menüsünü açmasın diye işaretli.
  await expect(row).toHaveAttribute('data-record-menu', '');
  expect(await row.evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-user-select') || getComputedStyle(el).userSelect)).toBe('none');

  // Parmak kayarsa (liste kaydırma) menü açılmaz.
  await press(page, row, 700, 40);
  await expect(page.getByRole('menu')).toHaveCount(0);

  await press(page, row);
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading')).toContainText(`Basılı ${tag}`);
  await expect(sheet).toContainText(f.number);
  await expect(menu.getByRole('menuitem', { name: 'Teknisyene ata' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Arızayı iptal et' })).toBeVisible();
  // Uzun basma kaydı açmadı.
  expect(new URL(page.url()).pathname).toBe('/faults');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/1-ariza-menusu.png` });
  await menu.getByRole('menuitem', { name: 'Acil yap' }).click();
  await expect(page.getByText('Arıza acil olarak işaretlendi.')).toBeVisible();
  await expect(menu).toHaveCount(0);
  const saved = await (await page.request.get(`/api/v1/faults/${f.id}`, { headers: H })).json();
  expect(saved.urgent).toBe(true);

  // Menü yeniden açılınca karşıt işlem görünür; Esc kapatır.
  await press(page, row);
  await expect(page.getByRole('menuitem', { name: 'Normale al' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);

  // "⋯" düğmesi aynı menüyü açar; kısa dokunma kaydı açar.
  await row.getByTestId('record-menu-button').tap();
  await expect(page.getByRole('menuitem', { name: 'Normale al' })).toBeVisible();
  await page.keyboard.press('Escape');
  await row.getByRole('link').tap();
  await page.waitForURL(new RegExp(`/faults/${f.id}$`));
});

test('menü parmağın altında açılınca parmağı kaldırmak işlem seçmez (cari listesi)', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Hayalet Cari ${tag}`, phone: randomPhone() });
  await page.goto('/customers');
  await page.getByPlaceholder('Ad, cari kodu, yetkili, telefon…').filter({ visible: true }).first().fill(`E2E Hayalet Cari ${tag}`);
  const row = page.locator('li[data-record-menu]', { hasText: `E2E Hayalet Cari ${tag}` });
  await expect(row).toBeVisible();
  // Kısa listede satır ekranın üstünde kalır; parmağı alttaki işlemlerin üstüne denk getirmek için satırı aşağı it.
  await page.evaluate(() => { (document.querySelector('main') as HTMLElement).style.paddingTop = '560px'; });
  await press(page, row);
  await expect(page.getByRole('menu')).toBeVisible();
  await page.waitForTimeout(400);
  expect(new URL(page.url()).pathname).toBe('/customers');
  await expect(page.getByRole('menu').getByRole('menuitem', { name: 'Ekstre' })).toBeVisible();
  await page.getByRole('menu').getByRole('menuitem', { name: 'Ekstre' }).tap();
  await page.waitForURL(new RegExp(`/account/customers/${c.id}`));
});

test('rehberde basılı tutunca Ara bağlantısı telefonu arar, Düzenle penceresi açılır', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const phone = randomPhone();
  await mk(page, '/api/v1/contacts', { name: `Basılı Kişi ${tag}`, phone, email: `basili${tag}@example.com`, kind: 'BUILDING_MANAGER' });

  await page.goto('/contacts');
  await page.getByPlaceholder('Ad, telefon, e-posta veya kurum ara').fill(`Basılı Kişi ${tag}`);
  const row = page.getByTestId('contact-list').locator('li', { hasText: `Basılı Kişi ${tag}` });
  await expect(row).toBeVisible();
  await press(page, row);
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const call = menu.getByRole('menuitem', { name: 'Ara' });
  await expect(call).toHaveAttribute('href', `tel:+90${phone.slice(1)}`);
  await expect(menu.getByRole('menuitem', { name: 'WhatsApp' })).toHaveAttribute('href', /wa\.me/);
  await expect(menu.getByRole('menuitem', { name: 'E-posta' })).toHaveAttribute('href', `mailto:basili${tag}@example.com`);
  await expect(menu.getByRole('menuitem', { name: 'Arşivle' })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/2-rehber-menusu.png` });
  await menu.getByRole('menuitem', { name: 'Düzenle' }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Kişiyi düzenle' })).toBeVisible();
});
