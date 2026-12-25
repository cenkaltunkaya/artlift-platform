import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { randomPhone } from './helpers';

/** Web çevrimdışı testlerinin ortak yardımcıları (service worker açık bağlam, teknisyen, kayıt kurma). */
export const H = { 'x-requested-with': 'artlift' };
export const TECH_PASS = 'Personel2026';
export const GEO = { latitude: 41.0082, longitude: 28.9784 };

export async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

/** Yeni teknisyen (ofis oluşturur). */
export async function createTech(owner: Page, lastName: string) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName: 'Kuyu', lastName, phone, roleAssignments: [{ roleId: roles.find((r) => r.name === 'Teknisyen')!.id }] });
  return { phone, tempPassword: created.tempPassword as string, id: (created.user?.id ?? created.id) as string };
}

/** Service worker'ı açık telefon bağlamı (çevrimdışı önbellek yalnız bu bağlamlarda çalışır). */
export const phoneContext = (browser: Browser) =>
  browser.newContext({ locale: 'tr-TR', serviceWorkers: 'allow', geolocation: GEO, permissions: ['geolocation'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

/** Teknisyen girişi (ilk girişte şifre değişimi). */
export async function loginTech(p: Page, tech: { phone: string; tempPassword: string }, first = true) {
  await p.goto('/login');
  await p.getByLabel('Telefon numarası').fill(tech.phone);
  await p.getByLabel('Şifre', { exact: true }).fill(first ? tech.tempPassword : TECH_PASS);
  await p.getByRole('button', { name: 'Giriş yap' }).click();
  if (first) {
    await p.waitForURL(/change-password/);
    await p.getByLabel('Mevcut şifre').fill(tech.tempPassword);
    await p.getByLabel('Yeni şifre', { exact: true }).fill(TECH_PASS);
    await p.getByLabel('Yeni şifre (tekrar)').fill(TECH_PASS);
    await p.getByRole('button', { name: /Şifreyi kaydet/ }).click();
  }
  await p.waitForURL((u) => u.pathname === '/');
}

/** Saha sayfaları ve kişinin verisi telefona indi (arka plan ısıtması bitti). */
export async function offlineReady(p: Page) {
  await p.waitForFunction(() => document.documentElement.dataset.offlineReady === '1' && document.documentElement.dataset.offlineData === '1', null, { timeout: 120_000 });
}

export const cacheNames = (p: Page) => p.evaluate(() => caches.keys());
/** Önbellekteki adresler (ad parçasına göre). */
export const cachedUrls = (p: Page, part: string) =>
  p.evaluate(async (needle) => {
    const out: string[] = [];
    for (const name of await caches.keys()) {
      if (!name.includes(needle)) continue;
      for (const req of await (await caches.open(name)).keys()) out.push(new URL(req.url).pathname + new URL(req.url).search);
    }
    return out;
  }, part);

const CUT = 'e2e.offline';
/** Sayfanın kendi kodundan önce çalışır: işaret duruyorsa yazma isteği ağa çıkmadan "bağlantı yok" ile düşer. */
const cutWrites = (key: string) => {
  const w = window as unknown as { __cut?: boolean };
  if (w.__cut) return;
  w.__cut = true;
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    return method !== 'GET' && localStorage.getItem(key) ? Promise.reject(new TypeError('Failed to fetch')) : real(input, init);
  };
};
const prepared = new WeakSet<BrowserContext>();

/**
 * İnternet kesilir. `setOffline` önbellekten yeni açılan belgede bir an geç devreye giriyor; o arada bekleyen kayıt
 * sunucuya gidiyor ve test ara sıra düşüyordu. Bu yüzden yazmalar sayfanın içinde de kesilir.
 */
export async function goOffline(ctx: BrowserContext) {
  if (!prepared.has(ctx)) {
    prepared.add(ctx);
    await ctx.addInitScript(cutWrites, CUT);
  }
  for (const p of ctx.pages()) {
    await p.evaluate(cutWrites, CUT);
    await p.evaluate((k) => localStorage.setItem(k, '1'), CUT);
  }
  await ctx.setOffline(true);
}
export async function goOnline(ctx: BrowserContext) {
  for (const p of ctx.pages()) await p.evaluate((k) => localStorage.removeItem(k), CUT);
  await ctx.setOffline(false);
}
