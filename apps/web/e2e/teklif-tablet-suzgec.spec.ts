import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Cenk 26.12.2026 (iPad): Teklifler ve Teklif takip'te listenin üstünde iki sıra, aynı boyda, tek satır yazılı düğme;
 * bir üstten bir alttan dokununca liste süzülür.
 */
const SIZES = [
  { width: 768, height: 1024 },
  { width: 1180, height: 820 },
  { width: 1376, height: 1032 },
];

/** Düğmeler taşmaz, yazı kesilmez, aynı sıradakiler aynı boydadır. */
async function evenRows(page: Page, id: string) {
  const r = await page.getByTestId(id).evaluate((g) => {
    const bs = [...g.querySelectorAll<HTMLElement>('button')].filter((b) => b.innerText.trim());
    const rows = new Map<number, number[]>();
    for (const b of bs) {
      const q = b.getBoundingClientRect();
      rows.set(Math.round(q.top), [...(rows.get(Math.round(q.top)) ?? []), Math.round(q.width)]);
    }
    return {
      page: document.documentElement.scrollWidth - window.innerWidth,
      cut: bs.filter((b) => b.scrollWidth > b.clientWidth + 1 || b.offsetHeight < 40).map((b) => b.innerText),
      rows: [...rows.values()].map((w) => ({ n: w.length, even: Math.max(...w) - Math.min(...w) <= 1 })),
    };
  });
  expect(r.page).toBeLessThanOrEqual(0);
  expect(r.cut).toEqual([]);
  return r.rows;
}

test('Teklifler tablette: üstte tür, altta durum düğmesi; iki dokunuşta süzülür', async ({ page }) => {
  await page.setViewportSize(SIZES[1]!);
  await loginOwner(page);
  await page.goto('/quotes');
  const grid = page.getByTestId('quote-filter-grid');
  await expect(grid).toBeVisible();
  for (const s of SIZES) {
    await page.setViewportSize(s);
    expect(await evenRows(page, 'quote-filter-grid')).toEqual([
      { n: 5, even: true },
      { n: 6, even: true },
    ]);
  }
  await page.setViewportSize(SIZES[1]!);
  const btn = (name: RegExp) => grid.getByRole('button', { name });
  await btn(/^Revizyon/).click();
  await btn(/^Hazırlanıyor/).click();
  await expect(page).toHaveURL(/type=REVISION/);
  await expect(page).toHaveURL(/status=DRAFT/);
  await expect(btn(/^Revizyon/)).toHaveAttribute('aria-pressed', 'true');
  await expect(btn(/^Hazırlanıyor/)).toHaveAttribute('aria-pressed', 'true');

  // Yeniden dokununca kalkar; kare düğmede İptal ve Yerine yenisi geldi.
  await btn(/^Revizyon/).click();
  await expect(page).not.toHaveURL(/type=/);
  await grid.getByRole('button', { name: 'İptal ve yenilenen teklifler' }).click();
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveCount(2);
  await page.getByRole('menuitem', { name: 'İptal' }).click();
  await expect(page).toHaveURL(/status=CANCELLED/);
  await expect(btn(/^Hazırlanıyor/)).toHaveAttribute('aria-pressed', 'false');
});

test('Teklif takip tablette: sayılı durum düğmeleri, altında türler', async ({ page }) => {
  await page.setViewportSize(SIZES[1]!);
  await loginOwner(page);
  await page.goto('/quotes/tracking');
  const grid = page.getByTestId('tracking-filter-grid');
  await expect(grid.getByRole('tab', { name: /^Beklemede \d+/ })).toBeVisible();
  for (const s of SIZES) {
    await page.setViewportSize(s);
    expect(await evenRows(page, 'tracking-filter-grid')).toEqual([
      { n: 5, even: true },
      { n: 5, even: true },
    ]);
  }
  await grid.getByRole('tab', { name: /^Gönderildi/ }).click();
  await grid.getByRole('button', { name: 'Bakım' }).click();
  await expect(page).toHaveURL(/tab=sent/);
  await expect(page).toHaveURL(/type=MAINTENANCE/);
  const n = (await (await page.request.get('/api/v1/quotes/tracking?tab=sent&type=MAINTENANCE&limit=1')).json()).counts.sent;
  await expect(grid.getByRole('tab', { name: /^Gönderildi/ })).toContainText(String(n));
  await grid.getByRole('tab', { name: /^Kırmızı etiket/ }).click();
  await expect(grid.getByRole('button', { name: 'Bakım' })).toHaveCount(0);
});
