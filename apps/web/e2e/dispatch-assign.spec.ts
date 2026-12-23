import { expect, test, type Page } from '@playwright/test';
import { loginOwner, randomPhone, withOpenHours } from './helpers';

const H = { 'x-requested-with': 'artlift' };

type BoardRow = { id: string; assignee?: { id: string } | null; technician?: { id: string } | null };

async function boardOf(page: Page) {
  const r = await page.request.get('/api/v1/dispatch/board', { headers: H });
  expect(r.status()).toBe(200);
  return (await r.json()) as { today: string; faults: BoardRow[]; maintenances: BoardRow[] | null };
}

/**
 * Ar-Ge tur 10 ikinci adım: masaüstünde arıza kartı teknisyen satırına sürüklenip bırakılır. "Geri al" 5 sn içinde
 * basılırsa hiçbir şey kaydedilmez (arıza havuzda kalır); basılmazsa var olan atama ucuyla kaydedilir.
 */
test('dağıtım panosu: sürükle-bırak ile arıza atama, Geri al hiç kaydetmez', async ({ page }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  await withOpenHours(page, async () => {
    const stamp = Date.now().toString(36).slice(-5);
    const post = async (url: string, data: object) => {
      const r = await page.request.post(`/api/v1${url}`, { headers: H, data });
      expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
      return r.json();
    };
    const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
    const techRole = roles.find((r) => r.name === 'Teknisyen')!.id;
    const a = await post('/users', { firstName: `Sürük${stamp}`, lastName: 'Ali', phone: randomPhone(), roleAssignments: [{ roleId: techRole }] });
    const bUser = await post('/users', { firstName: `Sürük${stamp}`, lastName: 'Burak', phone: randomPhone(), roleAssignments: [{ roleId: techRole }] });
    const c = await post('/customers', { name: `Sürük Cari ${stamp}` });
    const bld = await post('/buildings', { customerId: c.id, name: `Sürük Blok ${stamp}`, latitude: 40.2, longitude: 29.05 });
    const e = await post('/elevators', { buildingId: bld.id, name: 'Sürük Asansör' });
    const f = await post('/faults', { elevatorId: e.id, description: 'Panodan atanacak' });

    await page.goto('/dispatch');
    const card = page.getByTestId('dispatch-fault').filter({ hasText: f.number });
    await expect(card).toHaveAttribute('data-draggable', 'true');
    await expect(card).toContainText('Kimseye verilmedi');
    await expect(page.getByText('Kartı bir teknisyenin üstüne sürükleyip bırakın')).toBeVisible();
    const rowA = page.getByTestId('dispatch-tech').filter({ hasText: `Sürük${stamp} Ali` });
    const rowB = page.getByTestId('dispatch-tech').filter({ hasText: `Sürük${stamp} Burak` });

    // 1) Burak'a bırak → Geri al: kaydedilmez, arıza havuzda kalır.
    await card.dragTo(rowB);
    const toast1 = page.locator('[data-sonner-toast]').filter({ hasText: `${f.number} → Sürük${stamp} Burak atandı` });
    await expect(toast1).toBeVisible();
    await expect(card).toContainText(`Sürük${stamp} Burak`);
    await expect(card).toContainText('atanıyor…');
    await expect(rowB.getByRole('button', { name: new RegExp(f.number) })).toBeVisible();
    await toast1.getByRole('button', { name: 'Geri al' }).click();
    await expect(page.getByText(`${f.number}: atama geri alındı`)).toBeVisible();
    await expect(card).toContainText('Kimseye verilmedi');
    await page.waitForTimeout(6_000);
    expect((await boardOf(page)).faults.find((x) => x.id === f.id)?.assignee ?? null).toBeNull();
    await page.screenshot({ path: '/tmp/pano2-desktop-undo.png' });

    // 2) Ali'ye bırak, beklemeden bırak: 5 sn sonra var olan uçla kaydedilir.
    await card.dragTo(rowA);
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: `${f.number} → Sürük${stamp} Ali atandı` })).toBeVisible();
    await expect.poll(async () => (await boardOf(page)).faults.find((x) => x.id === f.id)?.assignee?.id ?? null, { timeout: 15_000 }).toBe(a.user.id);
    await expect(card).toContainText(`Sürük${stamp} Ali`);
    await expect(card).not.toContainText('atanıyor…');
    await expect(card.getByRole('button', { name: `Devret: ${f.number}` })).toBeVisible();

    // 3) Ali'den Burak'a devret, toast ✕ ile kapatılınca hemen kaydedilir.
    await card.dragTo(rowB);
    const toast3 = page.locator('[data-sonner-toast]').filter({ hasText: `${f.number} → Sürük${stamp} Burak atandı` });
    await expect(toast3).toBeVisible();
    await toast3.hover();
    await toast3.locator('[data-close-button]').click();
    await expect.poll(async () => (await boardOf(page)).faults.find((x) => x.id === f.id)?.assignee?.id ?? null, { timeout: 4_000 }).toBe(bUser.user.id);
  });
});

/**
 * Yetki: arıza atama izni olup bakım planlama izni olmayan rol arızayı sürükler ve "Ata"yı görür; bakım kartı salt
 * okunurdur (sürüklenmez, düğme yok) ve bakım ucu 403 döner.
 */
test('dağıtım panosu yetki: bakım planlama izni yoksa bakım kartı salt okunur, uç 403', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  await withOpenHours(page, async () => {
    const stamp = Date.now().toString(36).slice(-5);
    const post = async (url: string, data: object) => {
      const r = await page.request.post(`/api/v1${url}`, { headers: H, data });
      expect([200, 201], `${url}: ${await r.text()}`).toContain(r.status());
      return r.json();
    };
    const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
    const tech = await post('/users', { firstName: `Yetki${stamp}`, lastName: 'Usta', phone: randomPhone(), roleAssignments: [{ roleId: roles.find((r) => r.name === 'Teknisyen')!.id }] });
    const role = await post('/roles', {
      name: `Pano gözcü ${stamp}`,
      side: 'COMPANY',
      permissions: ['customer.read', 'building.read', 'elevator.read', 'fault.read', 'fault.assign', 'maintenance.read'],
    });
    const phone = randomPhone();
    const viewer = await post('/users', { firstName: `Gözcü${stamp}`, lastName: 'Ofis', phone, roleAssignments: [{ roleId: role.id }] });
    const c = await post('/customers', { name: `Yetki Cari ${stamp}` });
    const bld = await post('/buildings', { customerId: c.id, name: `Yetki Blok ${stamp}` });
    const e = await post('/elevators', { buildingId: bld.id, name: 'Yetki Asansör' });
    const f = await post('/faults', { elevatorId: e.id, description: 'Yetki arızası' });
    // Bakımı bugüne planla (bakım listesi ayı açar).
    const list = await (await page.request.get(`/api/v1/maintenance?q=${encodeURIComponent(`Yetki Blok ${stamp}`)}`, { headers: H })).json();
    const items = (Array.isArray(list) ? list : list.items) as { id: string }[];
    expect(items.length).toBeGreaterThan(0);
    const today = (await boardOf(page)).today;
    await post('/maintenance/plan', { ids: [items[0]!.id], plannedDate: today });

    const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage();
    await p.goto('/login');
    await p.getByLabel('Telefon numarası').fill(phone);
    await p.getByLabel('Şifre', { exact: true }).fill(viewer.tempPassword);
    await p.getByRole('button', { name: 'Giriş yap' }).click();
    await p.waitForURL(/change-password/);
    await p.getByLabel('Mevcut şifre').fill(viewer.tempPassword);
    await p.getByLabel('Yeni şifre', { exact: true }).fill('Personel2026');
    await p.getByLabel('Yeni şifre (tekrar)').fill('Personel2026');
    await p.getByRole('button', { name: /Şifreyi kaydet/ }).click();
    await p.waitForURL((u) => !u.pathname.startsWith('/change-password'));

    await p.goto('/dispatch');
    const fcard = p.getByTestId('dispatch-fault').filter({ hasText: f.number });
    await expect(fcard).toHaveAttribute('data-draggable', 'true');
    await expect(fcard.getByRole('button', { name: `Ata: ${f.number}` })).toBeVisible();
    const mcard = p.getByTestId('dispatch-maintenance').filter({ hasText: `Yetki Blok ${stamp}` });
    await expect(mcard).toBeVisible();
    await expect(mcard).not.toHaveAttribute('data-draggable', /.*/);
    await expect(mcard.getByRole('button', { name: /^(Ata|Devret):/ })).toHaveCount(0);
    await expect(mcard.getByRole('link', { name: 'Bakımı aç' })).toBeVisible();
    const r = await p.request.post('/api/v1/maintenance/plan', { headers: H, data: { ids: [items[0]!.id], technicianId: tech.user.id } });
    expect(r.status()).toBe(403);
    await ctx.close();
  });
});
