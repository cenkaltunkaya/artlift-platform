import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Cenk 19.12: arızadan açılan yedek parça teklifinin süreci arıza ekranında görünür
 * (Teklif hazırlanıyor → Müşteriye gönderildi → Onaylandı); onaylanınca "değişimini yapabilirsiniz" kutusu.
 */
const H = { 'x-requested-with': 'artlift' };
const SHOTS = process.env.E2E_SHOT_DIR;

test('arızadan açılan parça teklifinin adımları ofis ve saha arıza ekranında görünür', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const call = async (method: 'post' | 'patch', url: string, data: object) => {
    const r = await page.request[method](url, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
    return r.json();
  };
  const c = await call('post', '/api/v1/customers', { name: `E2E Teklif Süreci ${tag}` });
  const b = await call('post', '/api/v1/buildings', { customerId: c.id, name: `E2E Süreç Blok ${tag}` });
  const e = await call('post', '/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const m = await call('post', '/api/v1/materials', { name: `E2E Kapı kontağı ${tag}`, unit: 'PIECE' });
  const f = await call('post', '/api/v1/faults', { elevatorId: e.id, description: `E2E kapı kapanmıyor ${tag}` });
  const q = await call('post', `/api/v1/quotes/from-fault/${f.id}`, { type: 'PARTS' });
  await call('patch', `/api/v1/quotes/${q.id}`, {
    version: q.version,
    lines: [
      { materialId: m.id, name: m.name, unit: 'PIECE', quantity: '1', unitPrice: '950' },
      { name: 'İşçilik', unit: 'HOUR', quantity: '2', unitPrice: '1500' },
    ],
  });

  const shot = async (p: Page, name: string) => {
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  };

  // 1) Taslak: "Teklif hazırlanıyor" sıradaki adım; ofiste teklif numarası teklifi açar.
  await page.goto(`/faults/${f.id}`);
  const card = page.getByTestId('fault-quote');
  await expect(card.getByRole('link', { name: q.number })).toBeVisible();
  await expect(card.getByTestId('parts-steps').locator('[aria-current="step"]')).toContainText('Teklif hazırlanıyor');

  // 2) Gönderildi: müşteri onayı bekleniyor.
  await call('post', `/api/v1/quotes/${q.id}/send`, {});
  await page.reload();
  await expect(card.getByTestId('parts-steps').locator('[aria-current="step"]')).toContainText('Müşteri onayı');

  // 3) Onaylandı: yeşil kutu, parçalar (işçilik değil) yazılı; teknisyen ekranında fiyat yok.
  await call('post', `/api/v1/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
  await page.reload();
  await expect(card.getByRole('status')).toContainText(`${q.number} onaylandı: ${m.name} × 1 değişimini yapabilirsiniz`);
  await shot(page, 'ofis-ariza-teklif-onaylandi');

  await page.goto(`/field/faults/${f.id}`);
  const fc = page.getByTestId('fault-quote');
  await expect(fc.getByRole('status')).toContainText('değişimini yapabilirsiniz');
  await expect(fc.getByRole('link')).toHaveCount(0);
  await expect(fc).not.toContainText('950');
  await expect(fc).not.toContainText('İşçilik');
  await shot(page, 'saha-ariza-teklif-onaylandi');
});
