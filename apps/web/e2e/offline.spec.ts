import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';
import { PORTAL_PASS, portalUser, tagOf } from './portal-kit';
import { cachedUrls, cacheNames, createTech, goOffline, goOnline, loginTech, mk, offlineReady, phoneContext } from './offline-kit';

/**
 * Web çevrimdışı çalışma (24.12.2026, Cenk isteği): saha personeli kuyuda internet yokken sayfaları açar, yeniler,
 * işini sürdürür. Service worker yalnız canlı derlemede (next start) etkindir; CI da böyle çalışır.
 */

test('çevrimiçi giriş → internet gider → sayfa yenilenir: ana sayfa ve bakım listesi telefondan açılır', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const tech = await createTech(page, `Cd${tag}`);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Kuyu Sitesi ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Kuyu Blok ${tag}`, latitude: 41.0082, longitude: 28.9784, managerName: 'Gül Yönetici', managerPhone: '05321234567' });
  await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Sol', maintenanceTechnicianId: tech.id });

  const ctx = await phoneContext(browser);
  const t = await ctx.newPage();
  await loginTech(t, tech);
  await expect(t.getByTestId('today-work').getByText(`E2E Kuyu Blok ${tag} – Sol`)).toBeVisible();
  await offlineReady(t);
  // Saklanan sayfanın güvenlik politikası kendi gövdesindeki tek kullanımlık anahtarla aynı yanıtta durur.
  const consistent = await t.evaluate(async () => {
    const pages = (await caches.keys()).find((n) => n.includes('pages'))!;
    const res = (await (await caches.open(pages)).match('/field'))!;
    const nonce = /'nonce-([^']+)'/.exec(res.headers.get('content-security-policy') ?? '')?.[1];
    return !!nonce && (await res.text()).includes(`nonce="${nonce}"`);
  });
  expect(consistent).toBe(true);

  await goOffline(ctx);
  // Yenileme (F5 / uygulamayı kapatıp açma): ana sayfa son bilinen veriyle gelir, giriş ekranına atılmaz.
  await t.reload();
  await expect(t).toHaveURL(/\/$/);
  await expect(t.getByTestId('today-work').getByText(`E2E Kuyu Blok ${tag} – Sol`)).toBeVisible();
  const notice = t.getByTestId('pending-notice');
  await expect(notice).toContainText('İnternet yok, kayıtlar telefonda saklanıyor');
  await expect(notice).toHaveCount(1);

  // Bakım listesi: hem doğrudan adresle hem menüden.
  await t.goto('/field');
  await expect(t.getByRole('heading', { level: 1, name: 'Bakımlarım' })).toBeVisible();
  await expect(t.getByText(`E2E Kuyu Blok ${tag} – Sol`).first()).toBeVisible();
  await t.reload();
  await expect(t.getByText(`E2E Kuyu Blok ${tag} – Sol`).first()).toBeVisible();
  // Diğer saha sayfaları da açılır.
  for (const [path, heading] of [
    ['/pending', 'Bekleyen işlemler'],
    ['/field/faults', 'Arızalarım'],
    ['/me', 'Benim işlerim'],
  ] as const) {
    await t.goto(path);
    await expect(t.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  }
  // İstemci gezinmesi (menü bağlantısı) internetsiz de çalışır.
  await t.goto('/');
  await t.getByTestId('pending-notice').click();
  await expect(t).toHaveURL(/\/pending$/);
  await expect(t.getByRole('heading', { level: 1, name: 'Bekleyen işlemler' })).toBeVisible();
  // Ofis sayfası internet ister: telefonda saklanmaz, sade bir "internet yok" sayfası çıkar.
  await t.goto('/customers');
  await expect(t.getByRole('heading', { level: 1, name: 'İnternet yok' })).toBeVisible();
  await t.getByRole('button', { name: 'Ana sayfaya git' }).click();
  await expect(t.getByTestId('today-work')).toBeVisible();

  await goOnline(ctx);
  await t.reload();
  await expect(t.getByTestId('pending-notice')).toHaveCount(0);
  expect((await cachedUrls(t, 'pages')).some((u) => u.startsWith('/customers'))).toBe(false);
  expect((await cacheNames(t)).some((n) => n.includes('data'))).toBe(true);
  await ctx.close();
});

test('çıkış yapınca çevrimdışı veri silinir; ortak telefonda sonraki kişi öncekinin verisini göremez', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const a = await createTech(page, `Bir${tag}`);
  const bTech = await createTech(page, `Iki${tag}`);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Ortak Site ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Ortak Blok ${tag}`, latitude: 41.0082, longitude: 28.9784 });
  await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Birinci', maintenanceTechnicianId: a.id });

  const ctx = await phoneContext(browser);
  const t = await ctx.newPage();
  await loginTech(t, a);
  await expect(t.getByTestId('today-work').getByText(`E2E Ortak Blok ${tag} – Birinci`)).toBeVisible();
  await offlineReady(t);
  expect((await cachedUrls(t, 'data')).some((u) => u.startsWith('/api/v1/maintenance/mine'))).toBe(true);
  expect((await cacheNames(t)).filter((n) => n.includes('data'))).toEqual([expect.stringContaining(a.id)]);

  // Çıkış: kişiye bağlı bütün çevrimdışı veri silinir.
  await t.getByRole('button', { name: 'Menü', exact: true }).click();
  await t.getByRole('dialog').getByRole('button', { name: 'Çıkış' }).click();
  await t.waitForURL(/\/login/);
  expect((await cacheNames(t)).filter((n) => n.includes('data'))).toEqual([]);
  // İnternet yokken ana sayfa açılsa da kimsenin verisi görünmez (oturum bilgisi telefonda yok).
  await goOffline(ctx);
  await t.goto('/');
  await expect(t.getByText('Bilgiler yüklenemedi')).toBeVisible();
  await expect(t.getByText(`E2E Ortak Blok ${tag}`)).toHaveCount(0);
  await goOnline(ctx);

  // İkinci kişi aynı telefonda: internet gidince kendi (boş) listesini görür, öncekinin asansörünü değil.
  await loginTech(t, bTech);
  await expect(t.getByTestId('today-work')).toBeVisible();
  await offlineReady(t);
  expect((await cacheNames(t)).filter((n) => n.includes('data'))).toEqual([expect.stringContaining(bTech.id)]);
  await goOffline(ctx);
  await t.reload();
  await expect(t.getByTestId('pending-notice')).toContainText('İnternet yok');
  await t.goto('/field');
  await expect(t.getByRole('heading', { level: 1, name: 'Bakımlarım' })).toBeVisible();
  await expect(t.getByText(`E2E Ortak Blok ${tag}`)).toHaveCount(0);
  const all = await t.evaluate(async () => {
    let text = '';
    for (const name of await caches.keys()) if (name.includes('data')) for (const req of await (await caches.open(name)).keys()) text += await (await caches.match(req))!.text();
    return text;
  });
  expect(all).not.toContain(`E2E Ortak Blok ${tag}`);
  await ctx.close();
});

test('müşteri portalı sayfaları ve verisi telefonda saklanmaz', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const tag = tagOf();
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Portal Cd ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Portal Cd Blok ${tag}` });
  await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'Sol' });
  const manager = await portalUser(page, 'BUILDING', b.id, 'building_manager', 'Cd', `Yon${tag}`);

  const ctx = await phoneContext(browser);
  const p = await ctx.newPage();
  await p.goto('/login');
  await p.getByLabel('Telefon numarası').fill(manager.phone);
  await p.getByLabel('Şifre', { exact: true }).fill(PORTAL_PASS);
  await p.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(p).toHaveURL(/\/portal$/, { timeout: 15_000 });
  await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
  await p.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration('/'))?.active);
  for (const path of ['/portal/elevators', '/portal', '/']) {
    await p.goto(path);
    await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
    await p.waitForLoadState('networkidle');
  }
  // Portal sayfası da verisi de önbellekte yok; müşteri için kişiye bağlı veri deposu hiç açılmaz.
  expect((await cachedUrls(p, 'pages')).filter((u) => u.startsWith('/portal'))).toEqual([]);
  expect((await cacheNames(p)).filter((n) => n.includes('data'))).toEqual([]);
  expect((await cachedUrls(p, 'artlift')).filter((u) => u.includes('/api/'))).toEqual([]);
  // İnternet gidince portal telefondan açılmaz.
  await goOffline(ctx);
  await p.goto('/portal/elevators').catch(() => undefined);
  await expect(p.getByText(`E2E Portal Cd Blok ${tag}`)).toHaveCount(0);
  await ctx.close();
});

test('service worker sürümü değişince eski önbellek temizlenir; yeni yayında sayfalar yenilenir', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await loginOwner(page);
  const tech = await createTech(page, `Sur${String(Date.now()).slice(-6)}`);
  const ctx = await phoneContext(browser);
  const t = await ctx.newPage();
  await loginTech(t, tech);
  await offlineReady(t);
  // Eski sürümden kalmış önbellekler (ve bizimle ilgisi olmayan bir önbellek).
  await t.evaluate(async () => {
    for (const name of ['artlift-pages-v0', 'artlift-static-v0', 'artlift-data-v0-eski-kisi', 'baska-onbellek']) await (await caches.open(name)).put('/x', new Response('eski'));
    await (await navigator.serviceWorker.getRegistration('/'))!.unregister();
  });
  // Yeni sürüm kurulup etkinleşince (yeniden kayıt) eski sürümün bütün önbellekleri silinir.
  await t.reload();
  await t.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration('/'))?.active && !(await caches.keys()).some((n) => n.includes('-v0')));
  const names = await cacheNames(t);
  expect(names.filter((n) => n.includes('-v0'))).toEqual([]);
  expect(names).toContain('baska-onbellek');
  expect(names.some((n) => /^artlift-pages-v\d+$/.test(n))).toBe(true);

  // Yeni yayın (derleme kimliği değişti): eski sayfalar ve betikler silinir, sonra yeniden indirilir.
  await offlineReady(t);
  await t.evaluate(async () => {
    const pages = (await caches.keys()).find((n) => /^artlift-pages-v\d+$/.test(n))!;
    await (await caches.open(pages)).put('/field/eski-yayin', new Response('eski'));
  });
  const reply = await t.evaluate(
    () =>
      new Promise<{ changed: boolean }>((resolve) => {
        const ch = new MessageChannel();
        ch.port1.onmessage = (e) => resolve(e.data);
        navigator.serviceWorker.controller!.postMessage({ type: 'build', id: 'baska-yayin' }, [ch.port2]);
      }),
  );
  expect(reply.changed).toBe(true);
  expect(await cachedUrls(t, 'pages')).not.toContain('/field/eski-yayin');
  // Sonraki açılışta sayfa kendi yayın kimliğini bildirir ve saha sayfaları yeniden iner.
  await t.reload();
  await offlineReady(t);
  expect(await cachedUrls(t, 'pages')).toContain('/field');
  await t.evaluate(() => caches.delete('baska-onbellek'));
  await ctx.close();
});
