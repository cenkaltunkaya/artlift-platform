import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';
import { H, mk, portalPage, portalUser, tagOf } from './portal-kit';

/**
 * Denetim test-20: hiçbir ekran testinde açılmayan dört ekran — memnuniyet anketi (oturumsuz), müşteri "Belgelerim",
 * müşteri "Karne" ve iki adımlı doğrulama kurulumu. Her biri: açılıyor, ana işlem yapılıyor, telefonda yana taşmıyor.
 * Sunucu kuralları API testlerinde (t11-anket-garanti, t11-belgelerim, t9-karne, auth); burada ekranın kendisi sınanır.
 * Ekran metinleri çeviri dosyasından okunur (metin değişirse test kırılmasın).
 */
const PHONE = { width: 390, height: 844 };
const overflow = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const tr = () =>
  JSON.parse(readFileSync(path.resolve(test.info().config.rootDir, '../../../packages/i18n/messages/tr.json'), 'utf8')) as {
    survey: { invalidTitle: string; thanksTitle: string; pickRating: string; send: string };
  };

/** RFC 6238 doğrulama kodu (SHA-1, 30 sn, 6 hane): kimlik doğrulama uygulamasının ürettiği kod. */
function totp(secret: string, at = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const o = mac[mac.length - 1]! & 0xf;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test('test-20 anket: geçersiz bağlantı bilgi verir, form göstermez (oturumsuz, telefonda)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  const res = p.waitForResponse((r) => r.url().includes('/api/v1/public/surveys/'));
  await p.goto('/anket/boyle-bir-anket-yok');
  expect((await res).status()).toBe(404);
  await expect(p.getByRole('heading', { level: 1, name: tr().survey.invalidTitle })).toBeVisible();
  await expect(p.getByTestId('survey-star-5')).toHaveCount(0);
  await expect(p).toHaveURL(/\/anket\//); // giriş ekranına atmaz
  expect(await overflow(p)).toBeLessThanOrEqual(0);
  await ctx.close();
});

test('test-20 anket: yıldız seçmeden gönderilmez; seçilen puan ve yorum gönderilir, teşekkür görünür (telefonda)', async ({ browser }) => {
  // Geçerli bağlantı yalnız SMS ile üretilir; ekran testi sunucu yanıtını taklit eder (gerçek uç: t11-anket-garanti.test.ts).
  const ctx = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  let sent: { rating?: number; comment?: string } | null = null;
  await p.route('**/api/v1/public/surveys/gecerli-anket', async (route) => {
    if (route.request().method() === 'POST') {
      sent = route.request().postDataJSON() as { rating: number; comment: string };
      return route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ company: 'Artlift', building: 'Uzun Adlı Deneme Sitesi A Blok', elevator: 'Yolcu asansörü', number: 'AR-2026-0001', resolvedOn: '2026-12-20', answered: false, rating: null, expired: false }),
    });
  });
  await p.goto('/anket/gecerli-anket');
  await expect(p.getByTestId('survey-star-1')).toBeVisible();
  expect(await overflow(p)).toBeLessThanOrEqual(0);
  const send = p.getByRole('button', { name: tr().survey.send, exact: true });
  await send.click();
  await expect(p.getByText(tr().survey.pickRating)).toBeVisible();
  expect(sent).toBeNull();
  await p.getByTestId('survey-star-4').click();
  await expect(p.getByTestId('survey-star-4')).toHaveAttribute('aria-checked', 'true');
  await p.getByRole('textbox').fill('Hızlı geldiler');
  await send.click();
  await expect(p.getByRole('heading', { level: 1, name: tr().survey.thanksTitle })).toBeVisible();
  expect(sent).toEqual({ rating: 4, comment: 'Hızlı geldiler' });
  await expect(p.getByTestId('survey-star-4')).toHaveCount(0);
  expect(await overflow(p)).toBeLessThanOrEqual(0);
  await ctx.close();
});

test('test-20 müşteri Belgelerim ve Karne: yönetici açar, belge PDF olarak iner, telefonda yana taşmaz', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  const tag = tagOf();
  const c = await mk(page, '/api/v1/customers', { name: `E2E Belgelerim Sitesi ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Belge Blok ${tag}` });
  // İki asansör: üstteki özet kartı asansörleri adıyla listeler.
  await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Asansör ${tag}` });
  await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Yük ${tag}` });
  const m = await portalUser(page, 'BUILDING', b.id, 'building_manager', 'Belge', `Y${tag}`);
  const { page: p, ctx } = await portalPage(browser, m.phone, PHONE);
  try {
    // Belgelerim
    const docs = p.waitForResponse((r) => r.url().includes('/api/v1/portal/documents?'));
    await p.goto('/portal/documents');
    expect((await docs).status()).toBe(200);
    await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(p.getByText(`Asansör ${tag}`).first()).toBeVisible();
    const tabs = p.getByRole('tablist').getByRole('tab');
    expect(await tabs.count()).toBeGreaterThan(1);
    await tabs.nth(1).click();
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    expect(await overflow(p), 'Belgelerim yana taşıyor').toBeLessThanOrEqual(0);

    // Karne
    const card = p.waitForResponse((r) => /\/api\/v1\/portal\/reports\/scorecard\?/.test(r.url()));
    await p.goto('/portal/reports/scorecard');
    expect((await card).status()).toBe(200);
    await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await overflow(p), 'Karne yana taşıyor').toBeLessThanOrEqual(0);
    // Ana işlem: karne PDF'i müşteri oturumuyla iner.
    const pdf = await p.request.get(`/api/v1/portal/reports/scorecard/pdf?customerId=${c.id}`, { headers: H });
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()['content-type']).toContain('application/pdf');
    expect((await pdf.body()).subarray(0, 4).toString()).toBe('%PDF');
  } finally {
    await ctx.close();
  }
});

test('test-20 iki adımlı doğrulama kurulumu: karekod ve anahtar görünür, yanlış kod reddedilir, doğru kodla açılır (telefonda)', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  // Ortak yetkili hesabına dokunulmaz: kendi deneme kullanıcısı.
  const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const phone = randomPhone();
  const created = (await mk(page, '/api/v1/users', { firstName: 'İkiadım', lastName: 'E2E', phone, roleAssignments: [{ roleId: roles.find((r) => r.name === 'Ofis Personeli')!.id }] })) as { tempPassword: string };
  const ctx = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
  try {
    expect((await ctx.request.post('/api/v1/auth/login', { headers: H, data: { phone, password: created.tempPassword } })).status()).toBe(200);
    expect((await ctx.request.post('/api/v1/me/password', { headers: H, data: { currentPassword: created.tempPassword, newPassword: 'Ikiadim2026' } })).status()).toBe(204);
    const p = await ctx.newPage();
    await p.goto('/two-factor-setup');
    const secret = p.locator('code');
    await expect(secret).toBeVisible();
    await expect(p.locator('form svg').first()).toBeVisible();
    expect(await overflow(p)).toBeLessThanOrEqual(0);
    const key = (await secret.innerText()).trim();
    const submit = p.locator('form button[type=submit]');
    await expect(submit).toBeDisabled();
    // Yanlış kod: hata görünür, sayfada kalır, doğrulama açılmaz.
    const good = totp(key);
    await p.getByRole('textbox').fill(good === '000000' ? '111111' : '000000');
    await submit.click();
    await expect(p.locator('form [role=alert], form [aria-invalid=true]').first()).toBeVisible();
    await expect(p).toHaveURL(/two-factor-setup/);
    const me1 = await (await ctx.request.get('/api/v1/me', { headers: H })).json();
    expect(me1.user.totpEnabled).toBe(false);
    // Doğru kod: ana sayfaya geçer, hesapta açık görünür.
    await p.getByRole('textbox').fill(totp(key));
    await submit.click();
    await p.waitForURL((u) => !u.pathname.startsWith('/two-factor-setup'));
    const me2 = await (await ctx.request.get('/api/v1/me', { headers: H })).json();
    expect(me2.user.totpEnabled).toBe(true);
  } finally {
    await ctx.close();
  }
});
