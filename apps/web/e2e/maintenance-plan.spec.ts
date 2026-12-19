import { expect, test } from '@playwright/test';
import { loginOwner, pickTechnician, randomPhone } from './helpers';

const H = { 'x-requested-with': 'artlift' };

/**
 * Bakım planlama (18.12.2026): ofis listeden bekleyen bakımı seçer, "Gün ver" ile bugüne planlar; satırda "Bugün"
 * görünür, "Bugün" süzgecinde çıkar; "Teknisyene ver" ile o ay başka teknisyene geçer; süzgeçler adreste kalır.
 */
test('bakım listesinden toplu gün ve teknisyen verilir, teknisyen yükü görünür', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const create = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
    return r.json();
  };
  const c = await create('/api/v1/customers', { name: `E2E Plan Sitesi ${tag}` });
  const b = await create('/api/v1/buildings', { customerId: c.id, name: `E2E Plan Blok ${tag}` });
  await create('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu A' });
  await create('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu B' });
  // Ortak seçici yalnız saha personelini listeler: bir teknisyen açılır.
  const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  await create('/api/v1/users', { firstName: 'Plan', lastName: `Usta${tag}`, phone: randomPhone(), roleAssignments: [{ roleId: roles.find((r) => r.name === 'Teknisyen')!.id }] });

  await page.goto(`/maintenance?q=${tag}`);
  await expect(page.getByTestId('workload')).toBeVisible();
  const table = page.locator('table');
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table.getByText('Gün verilmemiş').first()).toBeVisible();

  // Tümünü seç → Gün ver → ilk kısa yol günü (bugün veya ayın ilk iş günü).
  await page.getByLabel('Bekleyenlerin hepsini seç').check();
  const bar = page.getByTestId('plan-bar');
  await expect(bar).toContainText('2 bakım seçili');
  await bar.getByRole('button', { name: 'Gün ver' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('button').filter({ hasText: /Ara|Oca|\d/ }).first().click();
  await dialog.getByRole('button', { name: 'Günü kaydet' }).click();
  await expect(page.getByText('2 bakıma gün verildi.')).toBeVisible();
  await expect(bar).toBeHidden();
  await expect(table.getByText('Gün verilmemiş')).toHaveCount(0);

  // Teknisyene ver: ilk satırı seç, listedeki ilk personele ver.
  await table.locator('tbody tr').first().locator('input[type=checkbox]').check();
  await bar.getByRole('button', { name: 'Teknisyene ver' }).click();
  // 19.12.2026: ortak teknisyen seçici (yalnız saha personeli, açık iş sayısı, izin uyarısı).
  const planDlg = page.getByRole('dialog', { name: /teknisyene ver/i });
  await pickTechnician(page, planDlg.getByLabel('Teknisyen'), `Plan Usta${tag}`);
  await planDlg.getByRole('button', { name: 'Teknisyene ver' }).click();
  await expect(page.getByText('1 bakım teknisyene verildi.')).toBeVisible();
  await expect(table.getByText('Teknisyen atanmamış')).toHaveCount(1);

  // Süzgeç adreste: "Gün verilmemiş" çipi seçilince adres değişir ve bu iki bakım listede yoktur.
  await page.getByRole('button', { name: /^Gün verilmemiş/ }).click();
  await expect(page).toHaveURL(/when=UNPLANNED/);
  await expect(page.getByText('Bu süzgece uyan bakım yok.')).toBeVisible();
});

/** Saha taraması 19.12 (hata 11): sonraki ay açılır (daha ilerisi kapalı); telefonda ay seçici ekranda görünür. */
test('bakım listesinde sonraki aya geçilir; telefonda ay seçici görünür', async ({ page }) => {
  await loginOwner(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/maintenance');
  const picker = page.getByTestId('month-picker');
  await expect(picker).toBeInViewport();
  const next = picker.getByRole('button', { name: 'Sonraki ay' });
  await expect(next).toBeEnabled();
  await next.click();
  await expect(page).toHaveURL(/period=\d{4}-\d{2}/);
  await expect(next).toBeDisabled();
  await picker.getByRole('button', { name: 'Önceki ay' }).click();
  await expect(next).toBeEnabled();
});
