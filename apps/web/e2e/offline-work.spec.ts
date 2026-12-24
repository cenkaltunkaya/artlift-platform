import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';
import { createTech, goOffline, goOnline, H, loginTech, mk, offlineReady, phoneContext } from './offline-kit';

/**
 * Web çevrimdışı çalışma, saha işlemleri (24.12.2026): internet yokken bakım başlatılır, form doldurulup tamamlanır,
 * yeni arıza açılır; kayıtlar "Bekleyen işlemler"de sırayla bekler ve internet gelince sunucuya BİR kez yazılır.
 * Ekran görüntüleri (isteğe bağlı): OFFLINE_SHOTS=<klasör>.
 */
const SHOTS = process.env.OFFLINE_SHOTS;
const shot = async (p: Page, name: string) => {
  if (SHOTS) await p.screenshot({ path: `${SHOTS.replace(/\/$/, '')}/web-cevrimdisi-${name}.png` });
};

async function site(owner: Page, tag: string, techId: string) {
  const c = await mk(owner, '/api/v1/customers', { name: `E2E Kuyu Sitesi ${tag}` });
  const b = await mk(owner, '/api/v1/buildings', { customerId: c.id, name: `E2E Kuyu Blok ${tag}`, latitude: 41.0082, longitude: 28.9784, managerName: 'Gül Yönetici', managerPhone: '05321234567' });
  const e = await mk(owner, '/api/v1/elevators', { buildingId: b.id, name: 'Sol', maintenanceTechnicianId: techId, faultTechnicianId: techId });
  return { c, b, e };
}

test('internet yokken bakım başlatılır, form tamamlanır; Bekleyen işlemler\'de iki kayıt sırayla bekler, internet gelince tek bakım tamamlanır', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const tech = await createTech(page, `Bak${tag}`);
  const { e } = await site(page, tag, tech.id);
  const label = `E2E Kuyu Blok ${tag} – Sol`;

  const ctx = await phoneContext(browser);
  const t = await ctx.newPage();
  await loginTech(t, tech);
  await expect(t.getByTestId('today-work').getByText(label)).toBeVisible();
  await offlineReady(t);
  const starts: { clientId?: string; at?: string }[] = [];
  // Yalnız sunucuya ulaşan istekler sayılır.
  t.on('response', (res) => {
    const r = res.request();
    if (r.method() === 'POST' && r.url().endsWith('/api/v1/maintenance/start')) starts.push(r.postDataJSON());
  });

  await goOffline(ctx);
  await t.reload();
  await expect(t.getByTestId('pending-notice')).toContainText('İnternet yok, kayıtlar telefonda saklanıyor');
  await expect(t.getByTestId('today-work').getByText(label)).toBeVisible();
  await shot(t, 'ana-sayfa');

  // QR etiketi okutuldu (adres satırındaki kod): sunucuya ulaşılamaz, bakım telefonda başlar.
  const before = Date.now();
  await t.goto(`/field/scan?code=${e.code}`);
  await t.waitForURL(/\/field\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(t.getByText('işlem telefonda başlatıldı').first()).toBeVisible();
  await expect(t.getByRole('heading', { level: 1, name: label })).toBeVisible();
  // Form telefondaki kontrol listesiyle açılır; sayfa yenilense de durur.
  await t.reload();
  await expect(t.getByRole('heading', { level: 1, name: label })).toBeVisible();
  await t.getByRole('button', { name: /^Kalan \d+ madde uygun$/ }).click();
  await expect(t.getByText(/^(\d+)\/\1 işaretlendi$/)).toBeVisible();
  await t.getByLabel('Not', { exact: false }).first().fill('Kuyu dibinde yapıldı').catch(() => undefined);
  await t.getByRole('switch', { name: 'Yönetici / sorumlu bilgilendirildi' }).click();
  // Fotoğraf eklenir: taslağın fotoğrafı büyük depoda (IndexedDB) durur, küçük depoyu (localStorage) doldurmaz.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await t.locator('input[type=file]').first().setInputFiles({ name: 'kuyu.png', mimeType: 'image/png', buffer: png });
  const photo = t.getByRole('img', { name: /Fotoğraf 1/ });
  await expect(photo).toBeVisible();
  await shot(t, 'bakim-formu');
  // Taslak yenilemede kaybolmaz (işaretler ve fotoğraf telefonda).
  await expect.poll(() => t.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('artlift.mdraft.')).map((k) => (JSON.parse(localStorage.getItem(k)!) as { photos: string[]; managerInformed: boolean })))).toEqual([expect.objectContaining({ photos: [], managerInformed: true })]);
  await t.reload();
  await expect(t.getByText(/^(\d+)\/\1 işaretlendi$/)).toBeVisible();
  await expect(photo).toBeVisible();
  await t.getByRole('button', { name: 'Bakımı tamamla' }).click();
  await t.getByRole('dialog').getByRole('button', { name: 'Bakımı tamamla' }).click();
  await t.waitForURL(/\/field$/);
  // Liste telefondaki duruma göre: bakım "gönderilmeyi bekliyor", sayaçta yapıldı.
  await t.getByRole('tab', { name: 'Tümü' }).click();
  await expect(t.locator('li', { hasText: label }).getByTestId('waiting-to-send')).toBeVisible();

  // Bekleyen işlemler: önce başlatma, sonra form.
  await t.goto('/pending');
  const rows = t.getByTestId('pending-list').getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(`Bakım başlatma: ${label}`);
  await expect(rows.nth(1)).toContainText(`${label} bakım formu`);
  await expect(rows.nth(1)).toContainText('1 fotoğraf/imza');
  await expect(rows.nth(0)).toContainText('Bekliyor');
  await expect(t.getByRole('button', { name: 'Hepsini şimdi gönder' })).toBeDisabled();
  await expect(t.getByTestId('storage-status')).toContainText('Telefonda yer:');
  await shot(t, 'bekleyen-islemler');
  // Sunucu henüz hiçbir şey görmedi.
  const list = async () => ((await (await page.request.get(`/api/v1/maintenance?elevatorId=${e.id}&limit=20`, { headers: H })).json()) as { items: { id: string; status: string; startedAt: string | null; completedAt: string | null }[] }).items;
  expect((await list()).every((m) => m.status === 'PLANNED')).toBe(true);

  // İnternet geldi: kimse düğmeye basmadan ikisi sırayla gider.
  await goOnline(ctx);
  await expect(t.getByText('Bekleyen 2 işlem gönderildi.')).toBeVisible({ timeout: 30_000 });
  await expect(t.getByText('Bekleyen işlem yok')).toBeVisible();
  const after = await list();
  expect(after.filter((m) => m.status === 'COMPLETED')).toHaveLength(1);
  expect(after.filter((m) => m.status === 'IN_PROGRESS')).toHaveLength(0);
  // Başlatma isteği tekil kimlik ve telefondaki başlama anıyla gitti (sözleşme: clientId + at).
  expect(starts).toHaveLength(1);
  expect(starts[0]!.clientId).toMatch(/^[0-9a-f-]{36}$/);
  const at = new Date(starts[0]!.at!).getTime();
  expect(at).toBeGreaterThanOrEqual(before - 1000);
  expect(at).toBeLessThanOrEqual(Date.now());
  await ctx.close();
});

test('internet yokken yeni arıza açılır: listede "numara internet gelince verilecek" bekler, internet gelince tek arıza oluşur', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const tech = await createTech(page, `Arz${tag}`);
  const { e } = await site(page, tag, tech.id);

  const ctx = await phoneContext(browser);
  const t = await ctx.newPage();
  await loginTech(t, tech);
  await offlineReady(t);
  const posts: { clientId?: string }[] = [];
  t.on('response', (res) => {
    const r = res.request();
    if (r.method() === 'POST' && r.url().endsWith('/api/v1/faults')) posts.push(r.postDataJSON());
  });

  await goOffline(ctx);
  await t.goto('/faults/new');
  // Asansör telefondaki saha paketinden bulunur.
  await t.getByPlaceholder('Asansör, bina, cari veya kod ara').fill(`Kuyu Blok ${tag}`);
  await t.getByRole('button', { name: new RegExp(`E2E Kuyu Blok ${tag}`) }).click();
  // Telefonda form adım adımdır: asansör seçilince "İleri" ile arıza adımına geçilir.
  await t.getByRole('button', { name: /^İleri/ }).click();
  await t.getByLabel('Arıza açıklaması').fill(`Kuyuda kapı sıkıştı ${tag}`);
  await shot(t, 'yeni-ariza');
  const save = t.getByRole('button', { name: 'Arızayı kaydet' });
  if (!(await save.isVisible())) await t.getByRole('button', { name: /^İleri/ }).click();
  await save.click();
  await expect(t.getByText('arıza telefonda saklandı').first()).toBeVisible();
  await t.waitForURL(/\/field\/faults$/);
  const waiting = t.getByTestId('pending-actions').getByRole('listitem');
  await expect(waiting).toHaveCount(1);
  await expect(waiting.first()).toContainText(`Kuyuda kapı sıkıştı ${tag}`);
  await expect(waiting.first()).toContainText('numara internet gelince verilecek');
  await shot(t, 'yeni-ariza-bekliyor');
  // Havuzdan üstlenme internet ister: düğme sönük, sebebi yazılı (bu kişinin havuzunda kayıt varsa).
  await t.goto('/pending');
  await expect(t.getByTestId('pending-list').getByRole('listitem')).toHaveCount(1);
  await expect(t.getByTestId('pending-list')).toContainText('Yeni arıza:');
  const faults = async () => ((await (await page.request.get(`/api/v1/faults?elevatorId=${e.id}&limit=20`, { headers: H })).json()) as { items: { number: string; description: string }[] }).items;
  expect(await faults()).toHaveLength(0);

  await goOnline(ctx);
  await expect(t.getByText('Bekleyen 1 işlem gönderildi.')).toBeVisible({ timeout: 30_000 });
  await expect(t.getByText('Bekleyen işlem yok')).toBeVisible();
  // Yeniden deneme turları (internet olayı, sekme öne geldi) ikinci kayıt açmaz: kayıt kuyruktan çıkmıştır.
  await t.evaluate(() => window.dispatchEvent(new Event('online')));
  await t.goto('/field/faults');
  await expect(t.getByTestId('pending-actions')).toHaveCount(0);
  const created = await faults();
  expect(created).toHaveLength(1);
  expect(created[0]!.description).toBe(`Kuyuda kapı sıkıştı ${tag}`);
  expect(created[0]!.number).toMatch(/\d/);
  // Sözleşme: POST /faults gövdesinde tekil kimlik (clientId) gider; aynı kimlikle tekrar gelen isteği sunucu ilk kayıtla karşılar.
  expect(posts).toHaveLength(1);
  expect(posts[0]!.clientId).toMatch(/^[0-9a-f-]{36}$/);
  await ctx.close();
});
