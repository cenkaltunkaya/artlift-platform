import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/** Cenk 26.12.2026: telefonda menü üst ve alt çubuk arasını doldurur; en altında programdaki her şeyi arayan kutu. */
const H = { 'x-requested-with': 'artlift' };
const tabbar = (page: Page) => page.locator('[data-tabbar]');
const menuButton = (page: Page) => tabbar(page).locator('button', { hasText: 'Menü' });
const menu = (page: Page) => page.getByTestId('phone-menu');

async function mkTask(page: Page, title: string) {
  const me = await (await page.request.get('/api/v1/me', { headers: H })).json();
  const r = await page.request.post('/api/v1/tasks', { headers: H, data: { title, assigneeId: me.user.id, dueAt: null } });
  expect(r.status()).toBe(201);
  return (await r.json()) as { id: string };
}

test('menü üst çubuk ile alt çubuk arasını kenardan kenara doldurur; Menü düğmesi ve geri tuşu kapatır', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/');
  await menuButton(page).tap();
  await expect(menu(page)).toBeVisible();
  const width = page.viewportSize()!.width;
  const header = (await page.locator('[data-shell-header]').boundingBox())!;
  const bar = (await tabbar(page).boundingBox())!;
  await expect
    .poll(async () => {
      const b = (await menu(page).boundingBox())!;
      return [b.x, b.width, Math.abs(b.y - header.height) <= 1, Math.abs(b.y + b.height - bar.y) <= 1];
    })
    .toEqual([0, width, true, true]);
  // Maddelerin dokunma alanı en az 44 px.
  for (const l of await menu(page).getByRole('link').all()) if (await l.isVisible()) expect((await l.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');
  await menuButton(page).tap();
  await expect(menu(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);

  // Telefonun geri tuşu yalnız menüyü kapatır.
  await page.waitForTimeout(400);
  await menuButton(page).tap();
  await expect(menu(page)).toBeVisible();
  await page.goBack();
  await expect(menu(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);

  // Menü açıkken alttaki sekme doğrudan gider.
  await menuButton(page).tap();
  await expect(menu(page)).toBeVisible();
  await tabbar(page).locator('a[href="/quotes"]').tap();
  await expect(page).toHaveURL(/\/quotes/);
  await expect(menu(page)).toHaveCount(0);
});

test('menünün altındaki arama: ekran kararır, kayıt kategorisiyle gelir, tek sonuç Ara tuşuyla açılır, Vazgeç menüye döner', async ({ page }) => {
  await loginOwner(page);
  const tag = `zq${Date.now().toString(36)}`;
  const task = await mkTask(page, `E2E Işıklı ${tag}`);
  await page.goto('/');
  await menuButton(page).tap();
  const box = menu(page).getByRole('combobox', { name: 'Genel arama' });
  // Kutu alt çubuğun hemen üstünde, büyüteç sağ köşede.
  const bar = (await tabbar(page).boundingBox())!;
  const start = menu(page).getByRole('button', { name: 'Aramaya başla' });
  await expect.poll(async () => bar.y - ((await start.boundingBox())!.y + (await start.boundingBox())!.height)).toBeLessThan(24);
  expect((await start.boundingBox())!.x).toBeGreaterThan(page.viewportSize()!.width * 0.75);
  await start.tap();
  await expect(box).toBeFocused();
  await expect(menu(page)).toHaveAttribute('data-searching', 'true');

  // Harf farkı gözetilmez; tek kayıt bulunduysa yalnız o gösterilir.
  await box.fill(`isikli ${tag}`);
  const tasks = page.getByRole('group', { name: 'Görevler' });
  await expect(tasks.getByRole('option')).toHaveCount(1);
  await expect(page.getByRole('option')).toHaveCount(1);
  // Sonuçlar kutunun üstünde.
  expect((await tasks.boundingBox())!.y).toBeLessThan((await box.boundingBox())!.y);

  await menu(page).getByRole('button', { name: 'Vazgeç' }).tap();
  await expect(menu(page).getByRole('link', { name: 'Ana sayfa' })).toBeVisible();

  await box.tap();
  await box.fill(`görev ${tag}`);
  await expect(page.getByRole('option')).toHaveCount(1);
  await box.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/tasks\\?.*task=${task.id}`));
  await expect(menu(page)).toHaveCount(0);
  await expect(page.getByRole('dialog').getByText(`E2E Işıklı ${tag}`).first()).toBeVisible();
});

test('klavye açılınca arama kutusu klavyenin hemen üstünde kalır; üst çubuktaki büyüteç de aynı ekranı açar', async ({ page }) => {
  // Ekran klavyesi tarayıcı denemesinde açılmaz: görünür alan elle küçültülür (iPhone'daki gibi yalnız visualViewport değişir).
  await page.addInitScript(() => {
    const v = Object.assign(new EventTarget(), { offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, width: window.innerWidth, height: window.innerHeight, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { value: v, configurable: true });
  });
  await loginOwner(page);
  await page.goto('/');
  await page.locator('[data-shell-header]').getByRole('button', { name: 'Ara', exact: false }).first().tap();
  const box = page.getByRole('combobox', { name: 'Genel arama' });
  await expect(box).toBeFocused();
  await page.evaluate(() => {
    const v = window.visualViewport as unknown as { height: number; offsetTop: number } & EventTarget;
    v.height = 420;
    v.offsetTop = 60;
    v.dispatchEvent(new Event('resize'));
  });
  await expect.poll(async () => { const b = (await box.boundingBox())!; return Math.round(480 - (b.y + b.height)); }).toBeLessThanOrEqual(12);
  await expect.poll(async () => { const b = (await box.boundingBox())!; return Math.round(480 - (b.y + b.height)); }).toBeGreaterThanOrEqual(0);
  await box.fill('arıza');
  // Tür adı: o türün kayıtları ve sayfası.
  await expect(page.getByRole('group', { name: 'Sayfalar' }).getByRole('option', { name: /^Arızalar/ }).first()).toBeVisible();
});
