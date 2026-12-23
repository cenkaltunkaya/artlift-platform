import { expect, test } from '@playwright/test';
import { loginOwner, randomPhone, withOpenHours } from './helpers';

const H = { 'x-requested-with': 'artlift' };

/**
 * Ar-Ge tur 10 ikinci adım, telefon: sürükleme yok; kartta "Ata" düğmesi ortak teknisyen seçiciyi açar. Arıza ve
 * günün bakımı seçiciyle verilir; 5 sn sonra var olan uçlarla kaydedilir. Harita sekmesinde seçili işin "Teknisyene ata"sı.
 */
test('telefonda dağıtım panosu: Ata seçici ile arıza ve bakım verilir', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loginOwner(page);
  await withOpenHours(page, async () => {
    const stamp = Date.now().toString(36).slice(-5);
    const post = async (url: string, data: object) => {
      const r = await page.request.post(`/api/v1${url}`, { headers: H, data });
      expect([200, 201], `${url}: ${await r.text()}`).toContain(r.status());
      return r.json();
    };
    const board = async () => (await (await page.request.get('/api/v1/dispatch/board', { headers: H })).json()) as { today: string; faults: { id: string; assignee: { id: string } | null }[]; maintenances: { id: string; technician: { id: string } | null }[] };
    const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
    const tech = await post('/users', { firstName: `Dokun${stamp}`, lastName: 'Usta', phone: randomPhone(), roleAssignments: [{ roleId: roles.find((r) => r.name === 'Teknisyen')!.id }] });
    const c = await post('/customers', { name: `Dokun Cari ${stamp}` });
    const bld = await post('/buildings', { customerId: c.id, name: `Dokun Blok ${stamp}`, latitude: 40.21, longitude: 29.04 });
    const e = await post('/elevators', { buildingId: bld.id, name: 'Dokun Asansör' });
    const f = await post('/faults', { elevatorId: e.id, description: 'Telefondan atanacak' });
    const list = await (await page.request.get(`/api/v1/maintenance?q=${encodeURIComponent(`Dokun Blok ${stamp}`)}`, { headers: H })).json();
    const mid = ((Array.isArray(list) ? list : list.items) as { id: string }[])[0]!.id;
    await post('/maintenance/plan', { ids: [mid], plannedDate: (await board()).today });

    await page.goto('/dispatch');
    const card = page.getByTestId('dispatch-fault').filter({ hasText: f.number });
    await expect(card).toBeVisible();
    await expect(card).not.toHaveAttribute('data-draggable', /.*/);
    await page.screenshot({ path: '/tmp/pano2-phone-list.png' });

    // Arıza: Ata → seçici → kişi.
    await card.getByRole('button', { name: `Ata: ${f.number}` }).click();
    const dlg = page.getByRole('dialog', { name: 'Teknisyene ata' });
    await expect(dlg).toBeVisible();
    await page.screenshot({ path: '/tmp/pano2-phone-picker.png' });
    await dlg.getByRole('button', { name: new RegExp(`Dokun${stamp} Usta`) }).click();
    await expect(dlg).toBeHidden();
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: `${f.number} → Dokun${stamp} Usta atandı` })).toBeVisible();
    await expect(card).toContainText(`Dokun${stamp} Usta`);
    await page.screenshot({ path: '/tmp/pano2-phone-toast.png' });
    await expect.poll(async () => (await board()).faults.find((x) => x.id === f.id)?.assignee?.id ?? null, { timeout: 15_000 }).toBe(tech.user.id);

    // Bakım: harita sekmesinde seçili işin "Teknisyene ata"sı (anahtarsız ortamda da çalışır).
    const mcard = page.getByTestId('dispatch-maintenance').filter({ hasText: `Dokun Blok ${stamp}` });
    await mcard.getByRole('button', { name: /Dokun Blok/ }).first().click();
    await expect(page.getByRole('tab', { name: 'Harita' })).toHaveAttribute('aria-selected', 'true');
    const sel = page.getByTestId('dispatch-selected');
    await expect(sel).toContainText(`Dokun Blok ${stamp}`);
    await sel.getByRole('button', { name: 'Teknisyene ata' }).click();
    const dlg2 = page.getByRole('dialog');
    await dlg2.getByRole('button', { name: new RegExp(`Dokun${stamp} Usta`) }).click();
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: `Bakım · Dokun Blok ${stamp} → Dokun${stamp} Usta atandı` })).toBeVisible();
    await expect.poll(async () => (await board()).maintenances.find((x) => x.id === mid)?.technician?.id ?? null, { timeout: 15_000 }).toBe(tech.user.id);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
