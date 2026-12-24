import { expect, test, type Locator } from '@playwright/test';
import { loginOwner } from './helpers';

/** Denetim 24.12.2026 — hız/erişilebilirlik maddelerinin telefon testleri (madde kimliği test adında). */

/** Öğenin görünen kutusunun `dy` piksel üstüne/altına dokununca yine o öğeye mi denk geliyor? */
async function hitsSelf(el: Locator, dy: number): Promise<boolean> {
  return el.evaluate((node, d) => {
    const r = node.getBoundingClientRect();
    const y = d < 0 ? r.top + d : r.bottom + d;
    const hit = document.elementFromPoint(r.left + r.width / 2, y);
    return !!hit && (hit === node || node.contains(hit));
  }, dy);
}

test('hiz-erisilebilirlik-08: telefonda üst çubuk düğmeleri 44 piksel; kısa düğme ve yazı bağlantısının dokunma alanı 44 piksele büyür', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/login');
  const forgot = page.getByRole('link', { name: 'Şifremi unuttum' });
  await expect(forgot).toBeVisible();
  // Yazı bağlantısı 20 piksel yüksekliğinde görünür; üstünden ve altından 8 piksel dışarı dokunmak da onu açar.
  expect((await forgot.boundingBox())!.height).toBeLessThan(30);
  expect(await hitsSelf(forgot, -8)).toBe(true);
  expect(await hitsSelf(forgot, 8)).toBe(true);

  await loginOwner(page);
  for (const name of [/^Bildirimler/, /^Ara/, 'Menüyü aç']) {
    const box = (await page.getByRole('button', { name }).first().boundingBox())!;
    expect(box.width, String(name)).toBeGreaterThanOrEqual(44);
    expect(box.height, String(name)).toBeGreaterThanOrEqual(44);
  }
  const userMenu = (await page.getByTestId('user-menu').boundingBox())!;
  expect(userMenu.height).toBeGreaterThanOrEqual(44);
});

test('hiz-erisilebilirlik-09: telefonda 12 pikselden küçük yazı kalmaz (alt menü, rozetler, takvim)', async ({ page }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  for (const url of ['/', '/calendar']) {
    await page.goto(url);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
    await page.waitForLoadState('networkidle');
    const small = await page.evaluate(() => {
      const out: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement;
        if (!el || !n.textContent?.trim()) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < 12) out.push(`${size}px: ${n.textContent.trim().slice(0, 30)}`);
      }
      return out;
    });
    expect(small, url).toEqual([]);
  }
});
