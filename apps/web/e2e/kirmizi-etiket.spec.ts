import { test } from '@playwright/test';
import { kirmiziEtiketFlow } from './kirmizi-etiket-flow';

test('kırmızı etiket takibi (masaüstü): sekme, sıra, aşama, Teklif hazırla, şantiye rozeti, geç bitiş uyarısı', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await kirmiziEtiketFlow(page, false);
});
