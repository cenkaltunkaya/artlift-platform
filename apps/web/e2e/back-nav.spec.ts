import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/** Bilgisayarda da sayfanın üstündeki geri düğmesi gelinen yere döner (Cenk 22.12). */
const H = { 'x-requested-with': 'artlift' };

test('bilgisayarda geri düğmesi gelinen sayfaya döner; doğrudan açılan sayfada üst listeye', async ({ page }) => {
  await loginOwner(page);
  const mk = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), await r.text()).toBe(201);
    return r.json();
  };
  const tag = String(Date.now()).slice(-6);
  const c = await mk('/api/v1/customers', { name: `E2E Geri Masaüstü ${tag}` });
  const quote = await mk('/api/v1/quotes', { type: 'REPAIR', customerId: c.id, title: 'Kapı tamiri', lines: [{ name: 'Kontak', quantity: 1, unitPrice: '100' }] });
  const back = page.getByTestId('back-link');

  await page.goto(`/quotes/${quote.id}`);
  await expect(back).toBeVisible();
  await page.locator(`main a[href="/customers/${c.id}"]:visible`).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`E2E Geri Masaüstü ${tag}`);
  // Sabit üst sayfa "Cariler" değil, gelinen teklif.
  await expect(back).not.toHaveText(/Cariler/);
  await back.click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quote.id}$`));

  // Doğrudan adres: uygulama içi geçmiş yok → sayfanın sabit üst sayfası.
  await page.goto(`/customers/${c.id}`);
  await expect(back).toHaveText(/Cariler/);
  await back.click();
  await expect(page).toHaveURL(/\/customers$/);
});
