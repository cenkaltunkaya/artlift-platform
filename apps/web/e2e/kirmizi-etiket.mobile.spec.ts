import { test } from '@playwright/test';
import { kirmiziEtiketFlow } from './kirmizi-etiket-flow';

test('kırmızı etiket takibi (telefon 390 px): sekme, sıra, aşama, Teklif hazırla, şantiye rozeti, geç bitiş uyarısı', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await kirmiziEtiketFlow(page, true);
});
