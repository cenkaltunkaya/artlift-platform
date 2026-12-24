import { test } from '@playwright/test';
import { customerHistoryFlow, SHOTS } from './cari-gecmis-flow';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: SHOTS ? 2 : 1, actionTimeout: 15_000 });

test('cari kartı iş geçmişi (telefon 390 px): onaylı revizyon Aktif şantiyelerde, arızada takılan parça Parça değişimlerinde', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await customerHistoryFlow(page, browser, { mobile: true, shot: async (n) => void (SHOTS && (await page.screenshot({ path: `${SHOTS}/${n}-telefon.png` }))) });
});
