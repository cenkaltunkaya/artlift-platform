import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';
import { PAGES } from './sayfa-listesi';

/**
 * Denetim test-06: tablet boyutunda "sayfa yana taşıyor mu" taraması. Program 1024 pikselin altında telefon düzenine,
 * üstünde bilgisayar düzenine geçer; tablet tam bu sınırdadır (dik 820x1180, yatay 1180x820).
 */
for (const vp of [
  { ad: 'dik tablet', width: 820, height: 1180 },
  { ad: 'yatay tablet', width: 1180, height: 820 },
]) {
  test(`test-06: ${vp.ad} (${vp.width}x${vp.height}) boyutunda sayfalar yana taşmaz`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await loginOwner(page);
    const tasan: string[] = [];
    for (const path of PAGES) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }), path).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 0) tasan.push(`${path} (+${overflow}px)`);
    }
    expect(tasan, `${vp.ad}: yana taşan sayfalar`).toEqual([]);
  });
}
