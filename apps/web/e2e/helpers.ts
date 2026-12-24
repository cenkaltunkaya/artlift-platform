import { expect, type Browser, type Locator, type Page } from '@playwright/test';

export const OWNER_PHONE = process.env.E2E_OWNER_PHONE ?? '0500 000 00 00';
const SEED_PASSWORD = process.env.E2E_OWNER_PASSWORD ?? 'Degistir123';
export const STRONG = 'Artlift2026';

/** Seed edilen yetkiliyle giriş yapar; ilk girişse şifreyi değiştirir. */
export async function loginOwner(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Telefon numarası').fill(OWNER_PHONE);
  await page.getByLabel('Şifre', { exact: true }).fill(STRONG);
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  const failed = page.locator('form [role=alert]');
  const outcome = await Promise.race([
    page.waitForURL((u) => !u.pathname.startsWith('/login')).then(() => 'ok'),
    failed.waitFor().then(() => 'fail'),
  ]);
  if (outcome === 'fail') {
    await page.getByLabel('Şifre', { exact: true }).fill(SEED_PASSWORD);
    await page.getByRole('button', { name: 'Giriş yap' }).click();
    await page.waitForURL(/change-password/);
    await page.getByLabel('Mevcut şifre').fill(SEED_PASSWORD);
    await page.getByLabel('Yeni şifre', { exact: true }).fill(STRONG);
    await page.getByLabel('Yeni şifre (tekrar)').fill(STRONG);
    await page.getByRole('button', { name: /Şifreyi kaydet/ }).click();
    // Şifre değişikliği bitmeden sonraki adımlara geçilmesin (API "önce şifre değiştir" der).
    await page.waitForURL((u) => !u.pathname.startsWith('/change-password'));
  }
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/**
 * Denetim test-23: ortak yetkili hesabının dilini Türkçeye geri alır. Dil değiştiren testler bunu `finally` içinde
 * çağırır; test yarıda düşse de hesap İngilizce kalmaz (yoksa Türkçe yazı arayan sonraki bütün testler de düşer).
 * Arayüz diline bağlı değildir: ayrı bağlamda doğrudan API ile giriş yapar.
 */
export async function resetOwnerLocale(browser: Browser) {
  const ctx = await browser.newContext();
  try {
    const H = { 'x-requested-with': 'artlift' };
    const login = await ctx.request.post('/api/v1/auth/login', { headers: H, data: { phone: OWNER_PHONE, password: STRONG } });
    expect(login.status(), await login.text()).toBe(200);
    const r = await ctx.request.patch('/api/v1/me', { headers: H, data: { locale: 'tr' } });
    expect(r.status(), await r.text()).toBe(200);
  } finally {
    await ctx.close();
  }
}

/*
 * Denetim test-21: testlerde elle yazılmış takvim tarihi yerine bugünden hesaplanan tarih kullanılır (Türkiye saati);
 * yıl değişince test eskimez. Yalnız taklit (route.fulfill) verisindeki tarihler sabit kalabilir.
 */

/** Bugünden n gün sonrası/öncesi: "2026-12-24". */
export const istanbulDay = (n = 0) => new Date(Date.now() + 3 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);

/** Bu aydan n ay sonrası/öncesi: "2026-12". */
export const istanbulMonth = (n = 0) => {
  const [y, m] = istanbulDay().split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1 + n, 1)).toISOString().slice(0, 7);
};

/** Bu yılın ilk ve son günü. */
export const istanbulYear = () => ({ from: `${istanbulDay().slice(0, 4)}-01-01`, to: `${istanbulDay().slice(0, 4)}-12-31` });

/**
 * İzin testleri için ileri tarihli iki iş günü: gelecek haziranın ikinci salı ve çarşambası.
 * Haziranda sabit resmî tatil yok; Ramazan ve Kurban bayramları da 2027'den sonra uzun yıllar hazirana gelmiyor.
 */
export const twoWorkdaysAhead = (): [string, string] => {
  const [y, m] = istanbulDay().split('-').map(Number);
  const year = m! < 6 ? y! : y! + 1;
  const first = new Date(Date.UTC(year, 5, 1)).getUTCDay();
  const tuesday = 1 + ((2 - first + 7) % 7) + 7;
  const iso = (d: number) => new Date(Date.UTC(year, 5, d)).toISOString().slice(0, 10);
  return [iso(tuesday), iso(tuesday + 1)];
};

/** Her çalıştırmada farklı bir test telefonu (05 39X ...). */
export const randomPhone = () => `0539${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;

/**
 * Mesai dışında (CI gece de çalışır) arıza havuza değil nöbetçiye gider; akışı havuza göre bekleyen testler mesaiyi
 * geçici olarak "her gün 00:00-23:59 açık" yapar ve bitince eski haline döndürür.
 */
export async function withOpenHours<T>(page: Page, run: () => Promise<T>): Promise<T> {
  const H = { 'x-requested-with': 'artlift' };
  const hours = await (await page.request.get('/api/v1/settings/work-hours', { headers: H })).json();
  await page.request.put('/api/v1/settings/work-hours', {
    headers: H,
    data: { ...hours, holidays: [], days: hours.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) },
  });
  try {
    return await run();
  } finally {
    await page.request.put('/api/v1/settings/work-hours', { headers: H, data: hours });
  }
}

/**
 * 19.12.2026 tek teknisyen seçici: alan bir düğmedir; basınca seçici penceresi açılır, kişiye basınca seçilir.
 * `field` alanın etiketi veya düğmenin kendisi. En üstteki (son açılan) pencereden seçilir.
 */
export async function pickTechnician(page: Page, field: Locator, name: string | RegExp) {
  await field.click();
  const dlg = page.getByRole('dialog').last();
  await dlg.getByRole('button', { name: typeof name === 'string' ? new RegExp(name) : name }).first().click();
  await expect(field).toContainText(name);
}
