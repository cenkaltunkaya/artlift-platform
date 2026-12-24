import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/** Cenk 19.12: arıza iptalinde iki hazır seçenek (Asansör çalıştı / Hatalı ihbar) + isteğe bağlı açıklama. */
const H = { 'x-requested-with': 'artlift' };

test('arıza iptali: hazır seçenekle açıklamasız iptal edilir, gerekçe seçenek + açıklama olarak yazılır', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const post = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
    return r.json();
  };
  const c = await post('/api/v1/customers', { name: `E2E İptal Sitesi ${tag}` });
  const b = await post('/api/v1/buildings', { customerId: c.id, name: `E2E İptal Blok ${tag}` });
  const e = await post('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const f1 = await post('/api/v1/faults', { elevatorId: e.id, description: `E2E iptal bir ${tag}` });
  const f2 = await post('/api/v1/faults', { elevatorId: e.id, description: `E2E iptal iki ${tag}` });

  // 1) Yalnız "Hatalı ihbar": açıklama yazmadan iptal edilebilir.
  await page.goto(`/faults/${f1.id}`);
  // 24.12.2026 (ekran-masaustu-saha-16): bilgisayarda iptal "Diğer işlemler" menüsünün altında.
  await page.getByTestId('fault-more').click();
  await page.getByRole('menuitem', { name: 'Arızayı iptal et' }).click();
  const dlg = page.getByRole('dialog');
  const confirm = dlg.getByRole('button', { name: 'Arızayı iptal et' });
  await expect(confirm).toBeDisabled();
  const group = dlg.getByRole('group', { name: 'İptal sebebi' });
  await group.getByRole('button', { name: 'Hatalı ihbar' }).click();
  await expect(group.getByRole('button', { name: 'Hatalı ihbar' })).toHaveAttribute('aria-pressed', 'true');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByText('İptal gerekçesi: Hatalı ihbar')).toBeVisible();

  // 2) "Asansör çalıştı" + açıklama birlikte yazılır.
  await page.goto(`/faults/${f2.id}`);
  await page.getByTestId('fault-more').click();
  await page.getByRole('menuitem', { name: 'Arızayı iptal et' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Asansör çalıştı' }).click();
  await page.getByRole('dialog').getByLabel('Açıklama (isteğe bağlı)').fill('Yönetici aradı');
  await page.getByRole('dialog').getByRole('button', { name: 'Arızayı iptal et' }).click();
  await expect(page.getByText('İptal gerekçesi: Asansör çalıştı: Yönetici aradı')).toBeVisible();
});
