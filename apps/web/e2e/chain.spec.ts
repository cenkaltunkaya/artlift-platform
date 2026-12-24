import { expect, test, type Page } from '@playwright/test';
import { loginOwner, STRONG } from './helpers';

/**
 * Cenk 20.12: "Teklif oraya bağlı, buraya bağlı; iptal edemiyorum." Bağlı kayıtlar bandı ve tek akışta zincirle iptal;
 * Veri temizliğinde test kayıtlarının toplu temizliği (önizleme + onay).
 */
const H = { 'x-requested-with': 'artlift' };

async function api(page: Page, method: 'get' | 'post', url: string, data?: object) {
  const r = await page.request[method](url, { headers: H, ...(data ? { data } : {}) });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

async function approvedQuote(page: Page, body: object) {
  const q = await api(page, 'post', '/api/v1/quotes', body);
  await api(page, 'post', `/api/v1/quotes/${q.id}/send`, {});
  await api(page, 'post', `/api/v1/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
  return q as { id: string; number: string };
}

test('teklif → iş emri: bantta bağlı iş emri görünür, zincirle iptal tek onayla ikisini de iptal edip gizler', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await api(page, 'post', '/api/v1/customers', { name: `E2E Zincir ${tag}` });
  const b = await api(page, 'post', '/api/v1/buildings', { customerId: c.id, name: `E2E Zincir Blok ${tag}`, managerName: 'Ceren', managerPhone: '0532 999 88 77' });
  const e = await api(page, 'post', '/api/v1/elevators', { buildingId: b.id, name: 'A Asansör' });
  const q = await approvedQuote(page, { type: 'REVISION', customerId: c.id, buildingId: b.id, elevatorIds: [e.id], title: `E2E revizyon ${tag}`, lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '2', unitPrice: '1000' }] });
  // 24.12.2026: onaylanan revizyon teklifi kendiliğinden iş emri açar.
  const src = (await (await page.request.get(`/api/v1/quotes/${q.id}`, { headers: { 'x-requested-with': 'artlift' } })).json()).sourceOfWorkOrder as { id: string };
  const w = (await (await page.request.get(`/api/v1/work-orders/${src.id}`, { headers: { 'x-requested-with': 'artlift' } })).json()) as { id: string; number: string };

  await page.goto(`/quotes/${q.id}`);
  const band = page.getByTestId('linked-records');
  await expect(band).toBeVisible();
  await expect(band.getByRole('link', { name: w.number })).toBeVisible();
  await expect(band.getByText('Bu kaydı iptal etmeden önce 1 bağlı kayıt geri alınır.')).toBeVisible();
  await band.getByRole('button', { name: 'Hangi sırayla geri alınır?' }).click();
  await expect(band.getByTestId('chain-steps').getByRole('listitem').first()).toContainText(w.number);

  await band.getByTestId('chain-open').click();
  const dialog = page.getByRole('dialog');
  const steps = dialog.getByTestId('chain-steps').locator(':scope > li');
  await expect(steps).toHaveCount(2);
  await expect(steps.nth(0)).toContainText(w.number);
  await expect(steps.nth(0)).toContainText('İptal edilir, sonra listelerden kalkar');
  await expect(steps.nth(1)).toContainText(q.number);
  await dialog.getByRole('textbox').fill('Deneme kaydı');
  await dialog.getByTestId('chain-confirm').click();
  await page.waitForURL(/\/quotes(\?|$)/);

  const quote = await api(page, 'get', `/api/v1/quotes/${q.id}`);
  expect(quote.status).toBe('CANCELLED');
  expect(quote.deletedAt).toBeTruthy();
  const wo = await api(page, 'get', `/api/v1/work-orders/${w.id}`);
  expect(wo.status).toBe('CANCELLED');
  expect(wo.deletedAt).toBeTruthy();

  // İş emri sayfasında bant kaynağı (teklifi) gösterir; silinmiş kayıtta zincir düğmesi yok.
  await page.goto(`/work-orders/${w.id}`);
  await expect(page.getByTestId('linked-records').getByRole('link', { name: q.number })).toBeVisible();
  await expect(page.getByTestId('chain-open')).toHaveCount(0);
});

test('Veri temizliği: test carisi seçilir, önizleme bağlı her şeyi listeler, onaylayınca temizlenir', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const name = `E2E Temizlik ${tag}`;
  const c = await api(page, 'post', '/api/v1/customers', { name });
  const b = await api(page, 'post', '/api/v1/buildings', { customerId: c.id, name: `${name} Blok`, managerName: 'Ceren', managerPhone: '0532 999 88 77' });
  const q = await api(page, 'post', '/api/v1/quotes', { type: 'REPAIR', customerId: c.id, buildingId: b.id, title: `E2E temizlik ${tag}`, lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '1', unitPrice: '400' }] });
  await api(page, 'post', `/api/v1/quotes/${q.id}/send`, {});

  await page.goto('/system/data-cleanup');
  const row = page.getByRole('listitem').filter({ has: page.getByRole('link', { name }) });
  await row.getByTestId('cleanup-select').check();
  await expect(page.getByTestId('cleanup-bar')).toContainText('1 kayıt seçildi');
  await page.getByTestId('cleanup-preview').click();
  const dialog = page.getByRole('dialog');
  const plan = dialog.getByTestId('cleanup-plan');
  await expect(plan).toBeVisible();
  await expect(plan.getByTestId('chain-steps')).toContainText(q.number);
  await expect(plan.getByTestId('chain-steps')).toContainText('Cari, binaları ve asansörleriyle arşive alınır');
  // Önizleme bir şey değiştirmez.
  expect((await api(page, 'get', `/api/v1/quotes/${q.id}`)).deletedAt).toBeNull();

  // guvenlik-24: toplu temizlik şifre ister; şifre girilmeden onay düğmesi kapalıdır.
  await expect(dialog.getByTestId('cleanup-confirm')).toBeDisabled();
  await dialog.getByTestId('cleanup-password').fill(STRONG);
  await dialog.getByTestId('cleanup-confirm').click();
  await expect(page.getByText(/Temizlendi: \d+ adım yapıldı\./)).toBeVisible();
  const quote = await api(page, 'get', `/api/v1/quotes/${q.id}`);
  expect(quote.status).toBe('CANCELLED');
  expect(quote.deletedAt).toBeTruthy();
  expect((await api(page, 'get', `/api/v1/customers/${c.id}`)).archivedAt).toBeTruthy();
});
