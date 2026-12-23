import { expect, type Page } from '@playwright/test';
import { loginOwner, pickTechnician, randomPhone } from './helpers';

/**
 * Aktif şantiyeler (24.12.2026, Cenk): teklif onayla → "Planlanacak" → İşi planla (öncelik Acil) → bitişe 5 gün kala ana
 * sayfa kartında görünür → satır menüsünden Ertele. Masaüstü ve telefon (390 px) aynı akışı kullanır.
 */
const H = { 'x-requested-with': 'artlift' };
export const SHOTS = process.env.E2E_SHOT_DIR;

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

/** Bugünden `n` gün sonrası (Türkiye günü). */
export const istanbulDay = (n: number) => new Date(Date.now() + 3 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);

export async function activeSiteFlow(page: Page, { mobile, shot }: { mobile: boolean; shot: (name: string) => Promise<void> }) {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const customer = `E2E Şantiye ${tag}`;
  const c = await mk(page, '/api/v1/customers', { name: customer, phone: randomPhone() });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Şantiye Blok ${tag}` });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Yolcu ${tag}` });
  const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  await mk(page, '/api/v1/users', { firstName: `Usta${tag}`, lastName: 'E2E', phone: randomPhone(), roleAssignments: [{ roleId: roles.find((r) => r.name === 'Teknisyen')!.id }] });
  const q = await mk(page, '/api/v1/quotes', {
    type: 'REVISION',
    customerId: c.id,
    buildingId: b.id,
    elevatorIds: [e.id],
    title: `Kabin revizyonu ${tag}`,
    lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '10', unitPrice: '1000' }],
  });
  await mk(page, `/api/v1/quotes/${q.id}/send`, {});

  // Ofis müşteri adına onayı teklif sayfasından girer.
  await page.goto(`/quotes/${q.id}`);
  await page.getByRole('button', { name: 'Müşteri kararını işle' }).first().click();
  const dec = page.getByRole('dialog');
  await dec.getByRole('radio', { name: 'Onayladı' }).click();
  await dec.getByRole('radio', { name: 'Telefon', exact: true }).click();
  await dec.getByLabel('Adı soyadı').fill('Ayşe Demir');
  await dec.getByRole('radio', { name: 'Cari yetkilisi' }).click();
  await dec.getByRole('button', { name: 'Kararı kaydet' }).click();
  await expect.poll(async () => (await (await page.request.get(`/api/v1/quotes/${q.id}`, { headers: H })).json()).status, { timeout: 15_000 }).toBe('CONVERTED');

  // Aktif şantiyeler: Genel bakış > Planlanacaklar.
  await page.goto('/work-orders');
  await expect(page.getByRole('heading', { level: 1, name: 'Aktif şantiyeler' })).toBeVisible();
  await page.getByPlaceholder('Şantiye no, cari, bina…').filter({ visible: true }).first().fill(customer);
  const toPlan = page.getByTestId('wo-section-to_plan');
  const row = toPlan.locator('[data-record-menu]').filter({ hasText: customer });
  await expect(row).toBeVisible();
  await expect(row.getByText('Planlanacak')).toBeVisible();
  await shot('1-planlanacak');

  // Satır menüsü → İşi planla: tarih, sorumlu, öncelik Acil.
  await row.getByTestId('record-menu-button').click();
  await page.getByRole('menuitem', { name: 'Planla' }).click();
  const plan = page.getByRole('dialog', { name: 'İşi planla' });
  await expect(plan).toBeVisible();
  await plan.getByLabel('Planlanan başlangıç').fill(istanbulDay(0));
  await plan.getByLabel('Planlanan bitiş').fill(istanbulDay(5));
  await pickTechnician(page, plan.getByLabel('Sorumlu teknisyen'), `Usta${tag}`);
  await plan.getByRole('radio', { name: 'Acil' }).click();
  await expect(plan.getByRole('radio', { name: 'Acil' })).toHaveAttribute('aria-checked', 'true');
  await shot('2-planla-acil');
  await plan.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByText('Plan kaydedildi')).toBeVisible();

  // Bitişe 5 gün: "Bitişi yaklaşanlar" bölümünde Acil rozeti ve kalan gün.
  const ending = page.getByTestId('wo-section-ending').locator('[data-record-menu]').filter({ hasText: customer });
  await expect(ending).toBeVisible();
  await expect(ending.getByText('Acil', { exact: true })).toBeVisible();
  await expect(ending.getByText('5 gün kaldı')).toBeVisible();
  await expect(page.getByTestId('wo-section-to_plan').getByText(customer)).toHaveCount(0);
  await shot('3-bitisi-yaklasanlar');

  // Ana sayfa kartı.
  await page.goto('/');
  const card = page.getByTestId('ending-sites');
  await expect(card).toBeVisible();
  const cardRow = card.getByRole('link').filter({ hasText: customer });
  await expect(cardRow).toContainText('Revizyon');
  await expect(cardRow).toContainText('5 gün kaldı');
  await cardRow.scrollIntoViewIfNeeded();
  await shot('4-ana-sayfa-karti');
  await card.getByRole('link', { name: /Tümünü göster/ }).click();
  await expect(page).toHaveURL(/\/work-orders\?tab=ending/);

  // Cari kartında "Aktif şantiyeler".
  await page.goto(`/customers/${c.id}`);
  const hist = page.getByTestId('customer-history');
  if (mobile) await hist.getByRole('button', { name: 'İş geçmişi', exact: true }).click();
  const sites = hist.getByTestId('history-active');
  await expect(sites.getByText('Acil', { exact: true })).toBeVisible();
  await sites.scrollIntoViewIfNeeded();
  await shot('5-cari-aktif-santiyeler');

  // Satır menüsünden Ertele: yarına (başlangıç bugün → yarın), bitiş 1 gün kayar.
  await page.goto('/work-orders');
  await page.getByPlaceholder('Şantiye no, cari, bina…').filter({ visible: true }).first().fill(customer);
  const endingRow = page.getByTestId('wo-section-ending').locator('[data-record-menu]').filter({ hasText: customer });
  await endingRow.getByTestId('record-menu-button').click();
  await expect(page.getByRole('menuitem', { name: 'Personele ata' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Tarihi değiştir' })).toBeVisible();
  await shot('6-satir-menusu');
  await page.getByRole('menuitem', { name: 'Ertele' }).click();
  const dlg = page.getByRole('dialog', { name: 'Şantiyeyi ertele' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByTestId('date-calendar').locator(`[data-day="${istanbulDay(0)}"]`)).toBeDisabled();
  await dlg.getByTestId('postpone-quick-tomorrow').click();
  await shot('7-ertele');
  await dlg.getByPlaceholder('Neden (isteğe bağlı)').fill('Malzeme yarın geliyor');
  await dlg.getByTestId('postpone-confirm').click();
  await expect(page.getByText(/Şantiye .* gününe ertelendi/)).toBeVisible();
  const wo = (await (await page.request.get(`/api/v1/quotes/${q.id}`, { headers: H })).json()).sourceOfWorkOrder as { id: string };
  const after = await (await page.request.get(`/api/v1/work-orders/${wo.id}`, { headers: H })).json();
  expect(after).toMatchObject({ priority: 'URGENT', plannedStart: istanbulDay(1), plannedEnd: istanbulDay(6) });
  // Yeni tarihlerle yine "Bitişi yaklaşanlar"da (6 gün kaldı); başka bölümde tekrar edilmez.
  const moved = page.getByTestId('wo-section-ending').locator('[data-record-menu]').filter({ hasText: customer });
  await expect(moved.getByText('6 gün kaldı')).toBeVisible();
  await expect(page.getByTestId('wo-section-started').getByText(customer)).toHaveCount(0);
}
