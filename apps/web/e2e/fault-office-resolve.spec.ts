import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * 18.12.2026 (Cenk): arıza ayrıntısında "Arızayı gider" (çalışıyor / servis dışı / yedek parça bekleniyor); parça
 * bekleyen asansör ana sayfada kartta, cari kartında "İş geçmişi > Arızalar" (24.12.2026'dan beri; eski ayrı kart kalktı).
 */
const H = { 'x-requested-with': 'artlift' };

test('ofisten arızayı gider: parça bekleniyor → ana sayfa kartı ve cari geçmişi', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const post = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
    return r.json();
  };
  const c = await post('/api/v1/customers', { name: `E2E Giderme Sitesi ${tag}` });
  const b = await post('/api/v1/buildings', { customerId: c.id, name: `E2E Giderme Blok ${tag}` });
  const e = await post('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const f = await post('/api/v1/faults', { elevatorId: e.id, description: `E2E buton ışığı ${tag}` });

  await page.goto(`/faults/${f.id}`);
  await page.getByRole('button', { name: 'Arızayı gider' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.locator('label').filter({ hasText: /^Yedek parça bekleniyor/ }).click();
  await dlg.getByLabel('Arıza sebebi').selectOption('ORDINARY');
  await dlg.getByLabel('Ne yapıldı?').fill('Buton kartı sipariş edildi');
  await dlg.getByRole('button', { name: 'Arızayı gider' }).click();
  await expect(page.getByText('Arıza kapatıldı, asansör parça bekliyor.')).toBeVisible();
  await expect(page.getByText(/Ofisten kapatan:/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Arızayı gider' })).toHaveCount(0);

  await page.goto('/');
  const card = page.getByTestId('waiting-parts');
  await expect(card.getByRole('link', { name: new RegExp(`E2E Giderme Blok ${tag}`) })).toHaveAttribute('href', `/elevators/${e.id}`);

  await page.goto(`/customers/${c.id}`);
  await expect(page.getByRole('heading', { name: 'Geçmiş arızalar' })).toHaveCount(0);
  const faults = page.getByTestId('customer-history').getByTestId('history-faults');
  // Tek dolu grup olduğu için açık gelir; satırda asansörün son durumu ve ofisten kapatan.
  const row = faults.getByRole('link', { name: new RegExp(`E2E buton ışığı ${tag}`) });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Parça bekliyor');
  await expect(row).toContainText(`E2E Giderme Blok ${tag} – Yolcu`);

  // Asansör yeniden çalışınca karttan düşer.
  const f2 = await post('/api/v1/faults', { elevatorId: e.id, description: `E2E parça takıldı ${tag}` });
  await post(`/api/v1/faults/${f2.id}/office-resolve`, { runState: 'WORKING', cause: 'ORDINARY', note: 'Parça takıldı' });
  await page.goto('/elevators?runState=WAITING_PARTS');
  await expect(page.getByText(`E2E Giderme Blok ${tag}`)).toHaveCount(0);
});
