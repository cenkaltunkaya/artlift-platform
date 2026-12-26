import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Cenk 26.12.2026: Teklifler'de "tık tık dokunacağım, alta listelenecek". Durum üst bantta, tür aynı bandın ikinci satırında tek dokunuş;
 * pencere açılmaz, hiçbir satır kaymaz, banttaki sayı açılan listeyle aynıdır.
 */
const H = { 'x-requested-with': 'artlift' };

async function noSideScroll(page: Page) {
  const r = await page.evaluate(() => {
    const g = document.querySelector<HTMLElement>('[data-testid="quote-types"]')!;
    return {
      page: document.documentElement.scrollWidth - window.innerWidth,
      group: g.scrollWidth - g.clientWidth,
      cut: ([...g.children] as HTMLElement[]).filter((b) => b.scrollWidth > b.clientWidth + 1 || b.offsetHeight < 40).map((b) => b.innerText),
    };
  });
  expect(r.page).toBeLessThanOrEqual(0);
  expect(r).toMatchObject({ group: 0, cut: [] });
}

test('Teklifler: durum ve tür tek dokunuşla süzülür, ikinci dokunuş kaldırır, sayı listeyle aynıdır', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await loginOwner(page);
  const c = await (await page.request.post('/api/v1/customers', { headers: H, data: { name: `E2E Süzgeç ${Date.now()}` } })).json();
  const ids: string[] = [];
  for (const type of ['REPAIR', 'PARTS']) {
    const r = await page.request.post('/api/v1/quotes', {
      headers: H,
      data: { type, customerId: c.id, title: 'Süzgeç denemesi', lines: [{ kind: 'LABOR', name: 'İşçilik', quantity: 1, unit: 'PIECE', unitPrice: '100', discountRate: 0, vatRate: 20 }] },
    });
    expect(r.ok(), await r.text()).toBe(true);
    ids.push((await r.json()).id);
  }
  const send = await page.request.post(`/api/v1/quotes/${ids[1]}/send`, { headers: H, data: {} });
  expect(send.ok(), await send.text()).toBe(true);

  await page.goto('/quotes');
  await expect(page.getByTestId('quote-types')).toBeVisible();
  await noSideScroll(page);
  const strip = page.getByTestId('page-header-stats');
  const types = page.getByTestId('quote-types');
  const draft = strip.getByRole('button', { name: /Bekleyen/ });
  const sent = strip.getByRole('button', { name: /Gönderilen/ });
  const parts = types.getByRole('button', { name: 'Yedek parça' });
  const row = (id: string) => page.locator(`main li a[href="/quotes/${id}"]`);
  await expect(row(ids[0]!)).toBeVisible();
  await expect(row(ids[1]!)).toBeVisible();

  await draft.click();
  await expect(draft).toHaveAttribute('aria-pressed', 'true');
  await expect(row(ids[1]!)).toHaveCount(0);
  await expect(row(ids[0]!)).toBeVisible();

  // Durum + tür birlikte; düğmeler yerinden oynamaz.
  const y = (await parts.boundingBox())!.y;
  await parts.click();
  await expect(row(ids[0]!)).toHaveCount(0);
  expect((await parts.boundingBox())!.y).toBe(y);
  await sent.click();
  await expect(page).toHaveURL(/view=awaiting/);
  await expect(page).toHaveURL(/type=PARTS/);
  const total = (await (await page.request.get('/api/v1/quotes?view=awaiting&type=PARTS&limit=200')).json()).items.length;
  await expect(sent).toContainText(new RegExp(`^${total}\\D`));
  await noSideScroll(page);

  // Kayda girip geri dönünce seçim durur.
  await page.goto(`/quotes?view=awaiting&type=PARTS`);
  await expect(parts).toHaveAttribute('aria-pressed', 'true');

  // İkinci dokunuş kaldırır.
  await parts.click();
  await sent.click();
  await expect(page).toHaveURL(/\/quotes$/);
  await expect(row(ids[0]!)).toBeVisible();

  // Seyrek süzgeçler tek listede; etiketine dokununca kalkar.
  await page.getByRole('button', { name: /Diğer süzgeçler/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Süresi yaklaşan' }).click();
  await expect(page).toHaveURL(/view=expiring/);
  await page.getByRole('button', { name: 'Süzgeci kaldır: Süresi yaklaşan' }).click();
  await expect(page).toHaveURL(/\/quotes$/);
});
