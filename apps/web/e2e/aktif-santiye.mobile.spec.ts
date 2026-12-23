import { test } from '@playwright/test';
import { activeSiteFlow, SHOTS } from './aktif-santiye-flow';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: SHOTS ? 2 : 1, actionTimeout: 15_000 });

test('aktif şantiyeler (telefon 390 px): onay → Planlanacak → Planla (Acil) → bitişi yaklaşanlar ve ana sayfa kartı → Ertele', async ({ page }) => {
  test.setTimeout(180_000);
  await activeSiteFlow(page, { mobile: true, shot: async (n) => void (SHOTS && (await page.screenshot({ path: `${SHOTS}/telefon-${n}.png` }))) });
});
