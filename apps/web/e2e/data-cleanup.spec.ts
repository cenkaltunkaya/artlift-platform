import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Aşama 15 — test verisi tarama listesi (mimari 15.9). Sayfa yalnız gösterir; test bir TEST carisi açar ve listede
 * görür. Hiçbir şey silinmez.
 */
const H = { 'x-requested-with': 'artlift' };
const SHOTS = process.env.E2E_SCREENSHOT_DIR;

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, name), fullPage: true });
}

test.use({ actionTimeout: 15_000 });

test('sahip Veri temizliği sayfasını görür; TEST carisi listede çıkar', async ({ page }) => {
  await loginOwner(page);
  const tag = Date.now().toString(36);
  const name = `TEST Tarama Carisi ${tag}`;
  const res = await page.request.post('/api/v1/customers', { headers: H, data: { name } });
  expect(res.status()).toBe(201);

  const nav = page.getByRole('navigation').first();
  const group = nav.getByRole('button', { name: 'Yönetim' });
  if ((await group.count()) && (await group.getAttribute('aria-expanded')) !== 'true') await group.click();
  const link = nav.getByRole('link', { name: 'Veri temizliği' });
  if (await link.isVisible()) await link.click();
  else await page.goto('/system/data-cleanup');

  await expect(page.getByRole('heading', { level: 1, name: 'Veri temizliği' })).toBeVisible();
  await expect(page.getByText('Bu liste yalnız gösterir, hiçbir şey silinmez.')).toBeVisible();
  await expect(page.getByText('Gerçek görünen iş kayıtları')).toBeVisible();

  // Telefonda gruplar kapalı gelebilir: Cariler grubu açılır.
  const customers = page.getByRole('list', { name: 'Cariler' });
  if (!(await customers.isVisible())) await page.getByRole('button', { name: 'Cariler', exact: true }).click();
  const row = customers.getByRole('listitem').filter({ hasText: name });
  await expect(row).toBeVisible();
  await expect(row.getByText('Ad “TEST” ile başlıyor')).toBeVisible();
  await expect(row.getByRole('link', { name })).toHaveAttribute('href', /\/customers\//);
  await shot(page, 'veri-temizligi.png');
});
