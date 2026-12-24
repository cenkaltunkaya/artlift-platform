import { expect, test } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';
import { PAGES } from './sayfa-listesi';

/**
 * Denetim test-25: İngilizce metinler Türkçeden uzun olabilir; telefonda sayfa yana taşıyor mu?
 * Ortak yetkili hesabının dili DEĞİŞTİRİLMEZ (test-23): test, dili İngilizce olan kendi deneme kullanıcısını açar.
 */
const H = { 'x-requested-with': 'artlift' };

test('test-25: telefonda İngilizce dilinde sayfalar yana taşmaz', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await loginOwner(page);
  // Dili İngilizce olan, yetkiliyle aynı rolde ayrı bir deneme kullanıcısı (dil hesapta durur; çerez tek başına yetmez).
  const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const role = roles.find((r) => r.name === 'Yetkili')!;
  const phone = randomPhone();
  const res = await page.request.post('/api/v1/users', {
    headers: H,
    data: { firstName: 'English', lastName: 'E2E', phone, locale: 'en', roleAssignments: [{ roleId: role.id }] },
  });
  expect(res.status(), await res.text()).toBe(201);
  const created = (await res.json()) as { tempPassword: string };

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    // Giriş ve ilk şifre değişimi API ile (ekran dili bu adımda değişir; metne bağlı kalmamak için).
    const login = await ctx.request.post('/api/v1/auth/login', { headers: H, data: { phone, password: created.tempPassword } });
    expect(login.status(), await login.text()).toBe(200);
    expect((await ctx.request.post('/api/v1/me/password', { headers: H, data: { currentPassword: created.tempPassword, newPassword: 'English2026' } })).status()).toBe(204);
    const p = await ctx.newPage();
    await p.goto('/');
    await expect(p.locator('html')).toHaveAttribute('lang', 'en');
    const tasan: string[] = [];
    for (const path of PAGES) {
      await p.goto(path);
      await expect(p.getByRole('heading', { level: 1 }), path).toBeVisible();
      // Sayfa gerçekten İngilizce çizildi mi (yoksa tarama Türkçe ekranı ölçmüş olur).
      await expect(p.locator('html'), path).toHaveAttribute('lang', 'en');
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 0) tasan.push(`${path} (+${overflow}px)`);
    }
    expect(tasan, 'İngilizce dilinde yana taşan sayfalar').toEqual([]);
  } finally {
    await ctx.close();
  }
});
