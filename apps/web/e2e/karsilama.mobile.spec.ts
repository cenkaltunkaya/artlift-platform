import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/** Gece yarısından sonra "Günaydın" yerine "İyi geceler"; sınırlar İstanbul saatine göre (26.12.2026). */
for (const [saat, selam] of [
  ['00:30', 'İyi geceler'],
  ['04:59', 'İyi geceler'],
  ['05:00', 'Günaydın'],
  ['19:00', 'İyi akşamlar'],
] as const)
  test(`ana sayfa karşılaması ${saat}: ${selam}`, async ({ page }) => {
    await loginOwner(page);
    await page.clock.setFixedTime(new Date(`2026-12-26T${saat}:00+03:00`));
    await page.goto('/');
    await expect(page.getByTestId('home-hero').getByRole('heading', { level: 1 })).toHaveText(new RegExp(`^${selam}, `));
  });
