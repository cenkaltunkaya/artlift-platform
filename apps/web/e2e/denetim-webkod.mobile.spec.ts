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
