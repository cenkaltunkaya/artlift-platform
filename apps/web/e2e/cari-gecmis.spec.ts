import { test } from '@playwright/test';
import { customerHistoryFlow, SHOTS } from './cari-gecmis-flow';

test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, actionTimeout: 15_000 });

test('cari kartı iş geçmişi (masaüstü): onaylı revizyon Aktif şantiyelerde, arızada takılan parça Parça değişimlerinde', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await customerHistoryFlow(page, browser, { mobile: false, shot: async (n) => void (SHOTS && (await page.screenshot({ path: `${SHOTS}/${n}-masaustu.png` }))) });
});
