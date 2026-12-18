import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * Aşama 15 — "Yedekler" sayfası ve tek tuşla geri dönüş (web). Sunucudaki yedek betiklerinin durum dosyaları test
 * başında yazılır (API'nin varsayılan dizini apps/api/backup-state); geri dönüş isteği apps/api/backup-requests'e düşer
 * ve test sonunda silinir. Gerçek geri yükleme yapılmaz (onu sunucudaki görev yapar).
 */
const H = { 'x-requested-with': 'artlift' };
const API_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'api');
const STATE = process.env.E2E_BACKUP_STATE_DIR ?? join(API_DIR, 'backup-state');
const REQ = process.env.E2E_BACKUP_REQUEST_DIR ?? join(API_DIR, 'backup-requests');
const SHOTS = process.env.E2E_SCREENSHOT_DIR;

function istanbulStamp(d: Date) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d).replace(/-/g, '');
  return p;
}

test.use({ actionTimeout: 15_000 });

test.beforeAll(() => {
  rmSync(STATE, { recursive: true, force: true });
  rmSync(REQ, { recursive: true, force: true });
  mkdirSync(join(STATE, 'sonuclar'), { recursive: true });
  const day = (n: number) => new Date(Date.now() - n * 86400_000);
  const yedekler = [0, 1, 2, 3].map((n) => {
    const d = day(n);
    d.setUTCHours(23, 30, 0, 0); // 02:30 Türkiye
    if (d.getTime() > Date.now()) d.setTime(d.getTime() - 86400_000);
    return { ad: `artlift-${istanbulStamp(new Date(d.getTime() + 3 * 3600_000))}-023000-gece`, tur: 'gece', olusturma: d.toISOString(), boyut: 70_000_000 + n * 1_000_000, dogrulandi: true };
  });
  yedekler.push({ ad: `artlift-${istanbulStamp(new Date())}-223000-yayin`, tur: 'yayin', olusturma: new Date(Date.now() - 3600_000).toISOString(), boyut: 72_000_000, dogrulandi: false });
  writeFileSync(join(STATE, 'yedekler.json'), JSON.stringify({ guncelleme: new Date().toISOString(), disk: { yuzde: 38 }, yedekler }));
  writeFileSync(join(STATE, 'son-yedek.json'), JSON.stringify({ sonDeneme: yedekler[0]!.olusturma, sonDenemeBasarili: true, sonBasari: yedekler[0]!.olusturma, disk: 38 }));
});

test.afterAll(() => {
  rmSync(STATE, { recursive: true, force: true });
  rmSync(REQ, { recursive: true, force: true });
});

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, name), fullPage: true });
}

test('sahip Yedekler sayfasını görür; onay penceresi şifre ve "anladım" olmadan çalışmaz; istek sıraya alınır', async ({ page }) => {
  await loginOwner(page);
  // Yan menüde Yönetim grubu kapalı olabilir: önce açılır.
  const nav = page.getByRole('navigation').first();
  const group = nav.getByRole('button', { name: 'Yönetim' });
  if ((await group.count()) && (await group.getAttribute('aria-expanded')) !== 'true') await group.click();
  await nav.getByRole('link', { name: 'Yedekler' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Yedekler' })).toBeVisible();
  await expect(page.getByText('Sağlıklı')).toBeVisible();
  const list = page.getByRole('list', { name: 'Yedekler' });
  await expect(list.getByRole('listitem')).toHaveCount(5);
  await expect(list.getByText('Doğrulandı')).toHaveCount(4);
  await expect(list.getByText('Doğrulanmadı')).toHaveCount(1);
  await expect(list.getByRole('listitem').filter({ hasText: 'Doğrulanmadı' }).getByRole('button', { name: 'Geri yükle' })).toBeDisabled();
  // Ayrı "Dün geceki yedeğe dön" düğmesi yok (sahip kararı 18.12): her doğrulanmış yedeğin yanında "Geri yükle".
  await expect(page.getByRole('button', { name: 'Dün geceki yedeğe dön' })).toHaveCount(0);
  await expect(list.getByRole('button', { name: 'Geri yükle', disabled: false })).toHaveCount(4);
  await shot(page, 'yedekler-sayfasi.png');

  // İkinci gecenin yedeğini seçer (yalnız son yedek değil, herhangi bir gün geri yüklenebilir).
  await list.getByRole('listitem').filter({ hasText: 'Gece yedeği' }).nth(1).getByRole('button', { name: 'Geri yükle' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/anına döndür/)).toBeVisible();
  await expect(dialog.getByText(/sonra girilen her şey/)).toBeVisible();
  await expect(dialog.getByText(/acil yedeği alınır/)).toBeVisible();
  const submit = dialog.getByRole('button', { name: 'Evet, bu yedeğe dön' });
  await expect(submit).toBeDisabled();
  await dialog.getByLabel('Şifreniz').fill('YanlisSifre1');
  await expect(submit).toBeDisabled();
  await dialog.getByText('Okudum, anladım').click();
  await shot(page, 'yedekler-onay-penceresi.png');
  await submit.click();
  await expect(dialog.getByText('Mevcut şifre yanlış.')).toBeVisible();
  expect(readdirSafe(REQ)).toEqual([]);

  await dialog.getByLabel('Şifreniz').fill('Artlift2026');
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Geri dönüş sıraya alındı')).toBeVisible();
  expect(readdirSafe(REQ)).toHaveLength(1);
  await expect(list.getByRole('button', { name: 'Geri yükle', disabled: false })).toHaveCount(0);
  await shot(page, 'yedekler-geri-donus-sirada.png');
  rmSync(REQ, { recursive: true, force: true });
});

test('ofis personeli Yedekler menüsünü görmez, adresle açınca yetki uyarısı; uç 403', async ({ page, browser }) => {
  await loginOwner(page);
  const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const phone = randomPhone();
  const created = await (await page.request.post('/api/v1/users', { headers: H, data: { firstName: 'Yedek', lastName: 'E2E', phone, roleAssignments: [{ roleId: roles.find((r) => r.name === 'Ofis Personeli')!.id }] } })).json();
  const ctx = await browser.newContext({ locale: 'tr-TR' });
  const p = await ctx.newPage();
  await p.goto('/login');
  await p.getByLabel('Telefon numarası').fill(phone);
  await p.getByLabel('Şifre', { exact: true }).fill(created.tempPassword);
  await p.getByRole('button', { name: 'Giriş yap' }).click();
  await p.waitForURL(/change-password/);
  await p.getByLabel('Mevcut şifre').fill(created.tempPassword);
  await p.getByLabel('Yeni şifre', { exact: true }).fill('Personel2026');
  await p.getByLabel('Yeni şifre (tekrar)').fill('Personel2026');
  await p.getByRole('button', { name: /Şifreyi kaydet/ }).click();
  await p.waitForURL((u) => !u.pathname.startsWith('/change-password'));
  const pnav = p.getByRole('navigation').first();
  const pgroup = pnav.getByRole('button', { name: 'Yönetim' });
  if ((await pgroup.count()) && (await pgroup.getAttribute('aria-expanded')) !== 'true') await pgroup.click();
  await expect(p.getByRole('link', { name: 'Yedekler' })).toHaveCount(0);
  await p.goto('/system/backups');
  await expect(p.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
  expect((await p.request.get('/api/v1/system/backups', { headers: H })).status()).toBe(403);
  await ctx.close();
});

function readdirSafe(dir: string) {
  try {
    return readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
}
