import { test } from '@playwright/test';
import { activeSiteFlow, SHOTS } from './aktif-santiye-flow';

test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, actionTimeout: 15_000 });

test('aktif şantiyeler (masaüstü): onay → Planlanacak → Planla (Acil) → bitişi yaklaşanlar ve ana sayfa kartı → Ertele', async ({ page }) => {
  test.setTimeout(180_000);
  await activeSiteFlow(page, { mobile: false, shot: async (n) => void (SHOTS && (await page.screenshot({ path: `${SHOTS}/masaustu-${n}.png` }))) });
});
