import { expect, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

const H = { 'x-requested-with': 'artlift' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const iso = (offset: number) => new Date(Date.now() + 3 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(`/api/v1${url}`, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
  return r.json();
}

/**
 * Kırmızı etiket takibi (docs/01 "Kırmızı etiket 60 gün takibi"): sekmede son tarihe göre sıra ve aşama; "Teklif hazırla"
 * asansörü dolu açar; onaylanınca Aktif şantiyeler'de rozet; İşi planla'da geç bitişe uyarı.
 */
export async function kirmiziEtiketFlow(page: Page, phone: boolean, shot?: (name: string) => Promise<void>) {
  await loginOwner(page);
  const tag = Date.now().toString(36).slice(-5);
  const c = await mk(page, '/customers', { name: `Kırmızı ${tag} Sitesi` });
  const b = await mk(page, '/buildings', { customerId: c.id, name: 'A Blok' });
  const [e1, e2] = [await mk(page, '/elevators', { buildingId: b.id, name: 'Sol' }), await mk(page, '/elevators', { buildingId: b.id, name: 'Sağ' })];
  for (const [e, day] of [[e1, -48], [e2, -63]] as const) {
    const r = await page.request.post('/api/v1/inspections', {
      headers: H,
      multipart: { data: JSON.stringify({ elevatorId: e.id, inspectedOn: iso(day), labelColor: 'RED' }), files: { name: 'f.png', mimeType: 'image/png', buffer: PNG } },
    });
    expect(r.status(), await r.text()).toBe(201);
  }
  const quote = await mk(page, '/quotes', { type: 'REVISION', customerId: c.id, buildingId: b.id, elevatorIds: [e1.id], lines: [{ name: 'Revizyon', unit: 'LUMP', quantity: '1', unitPrice: '1000', vatRate: '20' }] });

  await page.goto(`/quotes/tracking?q=${tag}`);
  const quoteRow = page.getByTestId(phone ? 'tracking-card' : 'tracking-row').filter({ hasText: quote.displayNumber });
  await expect(quoteRow).toContainText('Kırmızı etiket · 12 gün kaldı');

  await page.goto(`/quotes/tracking?tab=red&q=${tag}`);
  const rows = page.getByTestId('red-label-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('süresi 3 gün geçti');
  await expect(rows.nth(0)).toContainText('Teklif hazırlanmadı');
  await expect(rows.nth(1)).toContainText('Teklif beklemede');
  await expect(rows.nth(1).getByRole('link', { name: 'Teklif hazırla', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (phone) {
    const name = page.getByTestId('mobile-tab-select').locator('span').first();
    expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  }
  await shot?.('sekme');
  await rows.nth(0).getByRole('link', { name: 'Teklif hazırla', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/new\\?type=REVISION.*elevator=${e2.id}`));
  await expect(page.getByText(`Kırmızı ${tag} Sitesi`).first()).toBeVisible();

  await mk(page, `/quotes/${quote.id}/send`, {});
  await mk(page, `/quotes/${quote.id}/decision`, { decision: 'APPROVED', channel: 'WRITTEN' });
  // Genel bakışta sekme sayıları gelir (eskiden "status=board" gidip reddediliyordu).
  const listed = page.waitForResponse((r) => /\/work-orders\?limit=50/.test(r.url()));
  await page.goto(`/work-orders?q=${tag}`);
  expect((await listed).status()).toBe(200);
  await expect(page.getByTestId('red-label').filter({ visible: true }).first()).toContainText('12 gün kaldı');
  await shot?.('santiye');
  const items = (await (await page.request.get(`/api/v1/work-orders?q=${tag}`, { headers: H })).json()).items as { id: string }[];
  await page.goto(`/work-orders/${items[0]!.id}?open=plan`);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('plan-red-label')).not.toContainText('süre geçmiş olacak');
  await dialog.locator('input[type=date]').nth(1).fill(iso(20));
  await expect(dialog.getByTestId('plan-red-label')).toContainText('süre geçmiş olacak');
  await shot?.('planla');
}
