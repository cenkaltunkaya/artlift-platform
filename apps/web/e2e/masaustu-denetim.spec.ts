import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * 24.12.2026 denetim raporu — bilgisayar ekranı bulguları (ekran-masaustu-saha-* / ekran-masaustu-para-*).
 * Her test bir maddeyi doğrular; veriyi kendisi açar.
 */
const H = { 'x-requested-with': 'artlift' };
const tag = () => String(Date.now()).slice(-7);
const mk = async (page: Page, url: string, data: object) => {
  const res = await page.request.post(`/api/v1${url}`, { headers: H, data });
  expect(res.ok(), `${url} -> ${res.status()}`).toBeTruthy();
  return res.json();
};
async function registry(page: Page, name: string, extra: { customer?: object; building?: object; elevator?: object } = {}) {
  const c = await mk(page, '/customers', { name, ...extra.customer });
  const b = await mk(page, '/buildings', { customerId: c.id, name: `${name} Blok`, ...extra.building });
  const e = await mk(page, '/elevators', { buildingId: b.id, name: 'Yolcu', ...extra.elevator });
  return { c, b, e } as { c: { id: string; name: string }; b: { id: string; name: string }; e: { id: string; code: string; name: string } };
}

test('saha-09: asansör kartı bilgisayarda önce özet ve geçmişi gösterir; "Düzenle" forma götürür', async ({ page }) => {
  await loginOwner(page);
  const { e } = await registry(page, `E2E Kart Düzeni ${tag()}`);
  await page.goto(`/elevators/${e.id}`);
  const jump = page.getByTestId('elevator-edit-jump');
  await expect(jump).toBeVisible();
  const history = page.getByRole('heading', { name: 'Arıza geçmişi' });
  const form = page.locator('#duzenle');
  await expect(history).toBeVisible();
  const top = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!.y;
  expect(await top(history)).toBeLessThan(await top(form));
  // Form hâlâ sayfada ve kaydedilebilir (Düzenle yalnız oraya kaydırır).
  await jump.click();
  await expect(page.getByLabel('Asansör adı')).toBeInViewport();
  await page.getByLabel('Asansör adı').fill('Yolcu 2');
  await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Yolcu 2/ })).toBeVisible();
});
