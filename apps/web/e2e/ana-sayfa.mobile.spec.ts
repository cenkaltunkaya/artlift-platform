import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/** 26.12.2026 (Cenk): ana sayfa sırası, ince sayı düğmeleri, yıldızla "Önemli işler", kart içinde süzülen Teklif ve Etiket takibi. */
const H = { 'x-requested-with': 'artlift' };

test('ana sayfa: sıra, ince düğmeler, yıldızlanan teklif en üstte; tür düğmesi kartta süzer', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 360, height: 780 });
  await loginOwner(page);
  const tag = String(Date.now()).slice(-6);
  const c = await (await page.request.post('/api/v1/customers', { headers: H, data: { name: `E2E Yıldız ${tag}` } })).json();
  const r = await page.request.post('/api/v1/quotes', {
    headers: H,
    data: { type: 'REVISION', customerId: c.id, title: 'Kabin revizyonu', lines: [{ kind: 'LABOR', name: 'İşçilik', quantity: 1, unit: 'PIECE', unitPrice: '100', discountRate: 0, vatRate: 20 }] },
  });
  expect(r.ok(), await r.text()).toBe(true);
  const q = await r.json();

  // Kayıt sayfasındaki yıldız.
  await page.goto(`/quotes/${q.id}`);
  const star = page.getByRole('button', { name: 'Önemli', exact: true });
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');

  await page.goto('/');
  const important = page.getByTestId('attention-card');
  await expect(important.getByRole('link', { name: new RegExp(`E2E Yıldız ${tag}`) })).toHaveAttribute('href', `/quotes/${q.id}`);
  const quotes = page.getByTestId('home-quotes');
  await expect(quotes.getByRole('listitem').first()).toBeVisible();
  // Sıra: sayılar, Önemli işler, Arızalar, Bakımlar, Teklif takip, Etiket takibi.
  const tops: number[] = [];
  for (const id of ['home-tiles', 'attention-card', 'home-faults', 'home-maintenance', 'home-quotes', 'home-labels']) tops.push((await page.getByTestId(id).boundingBox())!.y);
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  // Dört sayı iki ince satır (eskiden ~260 px).
  expect((await page.getByTestId('home-tiles').boundingBox())!.height).toBeLessThanOrEqual(125);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  // Düğme yazıları kesilmez.
  expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main [role="group"] *')].filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1).map((e) => e.innerText))).toEqual([]);

  // Tür düğmesi: sayfa değişmeden kartın içi süzülür.
  const res = page.waitForResponse((x) => x.url().includes('view=open') && x.url().includes('type=REVISION'));
  await quotes.getByRole('button', { name: 'Revizyon' }).click();
  await res;
  await expect(page).toHaveURL(/\/$/);
  for (const t of await quotes.getByRole('listitem').allInnerTexts()) expect(t).toContain('Revizyon');
  await expect(quotes.getByRole('link', { name: 'Tümü' })).toHaveAttribute('href', /type=REVISION/);

  // Etiket takibi: "Bu ay" listesi, Tümü aynı süzgeçle açılır.
  const labels = page.getByTestId('home-labels');
  await labels.getByRole('button', { name: /Bu ay/ }).click();
  await labels.getByRole('link', { name: 'Tümü' }).click();
  await expect(page).toHaveURL(/show=dueMonth/);

  // Yıldız ana sayfadan kaldırılır.
  await page.goto('/');
  await important.getByRole('button', { name: `E2E Yıldız ${tag}: önemli işlerden çıkar` }).click();
  await expect(important.getByRole('link', { name: new RegExp(`E2E Yıldız ${tag}`) })).toHaveCount(0);
});
