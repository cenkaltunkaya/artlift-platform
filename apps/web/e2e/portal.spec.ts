import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { loginOwner, randomPhone, withOpenHours } from './helpers';

const H = { 'x-requested-with': 'artlift' };
const PASS = 'Sakin2026x';

/** QR'dan kayıt → ofis onayı → sakin girişi → portalda asansör → arıza bildirimi → ofiste görünür. */
test('sakin QR kodu ile kayıt olur, onaylanınca portaldan arıza bildirir', async ({ page, browser }) => {
  // Her koşuda tekil, harf içeren etiket: arıza araması kelimeleri numara/kod/bina alanlarında "içerir" diye arar;
  // kısa, yalnızca rakamlı etiket önceki koşuların kayıtlarıyla çakışabilir.
  const tag = `p${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  await loginOwner(page);
  // Gece/mesai dışında arıza nöbetçiye gider; bu akış havuzu bekler.
  await withOpenHours(page, async () => {
  const mk = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), await r.text()).toBe(201);
    return r.json();
  };
  const c = await mk('/api/v1/customers', { name: `E2E Portal Sitesi ${tag}` });
  const b = await mk('/api/v1/buildings', { customerId: c.id, name: `E2E Portal Blok ${tag}` });
  const e = await mk('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu' });
  const phone = randomPhone();

  // Kayıt (oturumsuz ayrı tarayıcı)
  const ctx = await browser.newContext({ locale: 'tr-TR' });
  const r = await ctx.newPage();
  await r.goto(`/q/${e.code}`);
  await r.getByRole('link', { name: /Bu binada oturuyor veya çalışıyor musunuz/ }).click();
  // Denetim guvenlik-20: oturumsuz kod sorgusunda bina adı gösterilmez; kayıt gönderilince görünür.
  await expect(r.getByText(/Kod geçerli/)).toBeVisible();
  await expect(r.getByText(`E2E Portal Blok ${tag}`)).toHaveCount(0);
  await r.getByRole('radio', { name: /Sakin/ }).click();
  await r.getByLabel('Ad', { exact: true }).fill('Ayşe');
  await r.getByLabel('Soyad').fill(`Sakin${tag}`);
  await r.getByLabel('Cep telefonu').fill(phone);
  await r.getByLabel('Şifre', { exact: true }).fill(PASS);
  await r.getByRole('checkbox').check();
  await r.getByRole('button', { name: 'Kayıt ol' }).click();
  await expect(r.getByRole('heading', { name: 'Kaydınız alındı' })).toBeVisible();
  await expect(r.getByTestId('register-place')).toContainText(`E2E Portal Blok ${tag}`);

  // Onay gelmeden giriş yapılamaz.
  await r.goto('/login');
  await r.getByLabel('Telefon numarası').fill(phone);
  await r.getByLabel('Şifre', { exact: true }).fill(PASS);
  await r.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(r.getByText(/henüz onaylanmadı/)).toBeVisible();

  // Ofis onayı (binanın yöneticisi yok)
  await page.goto('/portal-users');
  const row = page.locator('li', { hasText: `Ayşe Sakin${tag}` });
  await row.getByRole('button', { name: 'Onayla' }).click();
  await expect(page.getByText(/Kayıt onaylandı/)).toBeVisible();

  // Sakin girişi → portal
  await r.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(r).toHaveURL(/\/portal$/, { timeout: 15_000 });
  await expect(r.getByRole('heading', { name: 'Merhaba Ayşe' })).toBeVisible();
  await expect(r.getByRole('link', { name: 'Roller ve yetkiler' })).toHaveCount(0);
  // Bantta asansör sayısı ve büyük "Arıza bildir" (tek asansörde doğrudan forma gider).
  await expect(r.getByText('asansör', { exact: true })).toBeVisible();
  await r.getByRole('link', { name: 'Arıza bildir' }).first().click();
  // Hazır seçenek kutuya yazılır.
  await r.getByRole('button', { name: 'Kapı kapanmıyor' }).click();
  await expect(r.getByLabel('Ne oldu?')).toHaveValue('Kapı kapanmıyor');
  // "Asansör şu an çalışıyor mu?" cevaplanmadan gönderilemez (saha 19.12, hata 13).
  // ekran-portal-11: düğme hep basılır; eksik soru kırmızı uyarıyla gösterilir.
  await expect(r.getByRole('button', { name: 'Bildirimi gönder' })).toBeEnabled();
  await r.getByRole('radio', { name: 'Hayır, çalışmıyor' }).click();
  await r.getByRole('button', { name: 'Bildirimi gönder' }).click();
  await expect(r.getByText(/Bildiriminiz alındı \(AR-\d{4}-\d{4}\)/)).toBeVisible();
  // Mahsur kalmada yazı yazmadan tek dokunuşla gönderilir.
  await r.goto(r.url().split('?')[0]!);
  await r.getByRole('button', { name: 'Arıza bildir' }).click();
  await r.getByRole('switch', { name: /mahsur/ }).click();
  // Mahsurda çalışıyor mu sorusu sorulmaz.
  await expect(r.getByRole('radio', { name: 'Evet, çalışıyor' })).toHaveCount(0);
  await expect(r.getByRole('button', { name: 'Acil bildirimi gönder' })).toBeEnabled();
  await r.getByRole('button', { name: 'Acil bildirimi gönder' }).click();
  await expect(r.getByText(/Bildiriminiz alındı/)).toBeVisible();
  // Ana sayfada arıza numarası yerine ne olduğu ve hangi adımda olduğu yazar; mahsur bantta kırmızı sayı olur.
  await r.goto('/portal');
  await expect(r.getByText('Kapı kapanmıyor')).toBeVisible();
  await expect(r.getByText('Bildirildi, teknisyen bekleniyor').first()).toBeVisible();
  await expect(r.getByText('mahsur kalma', { exact: true })).toBeVisible();
  // Asansör sayfasında arızaya dokununca zaman çizelgesi açılır.
  await r.getByRole('link', { name: /ayrıntıları|Yolcu/ }).first().click();
  await r.getByRole('button', { name: /Kapı kapanmıyor/ }).click();
  await expect(r.getByText('Teknisyen görevlendirildi')).toBeVisible();
  await ctx.close();

  // Ofiste arıza listesinde
  await page.goto('/faults');
  await page.getByLabel('Arıza no, asansör, bina veya cari ara').fill(`E2E Portal Blok ${tag}`);
  // Liste önce süzülmeden gelir (önceki koşuların arızalarıyla); arama uygulanınca tek sonuç kalmalı.
  // toHaveCount yeniden dener; doğrudan getByText çoklu eşleşmede beklemeden düşüyordu.
  await expect(page.getByText('Kapı kapanmıyor')).toHaveCount(1);
  // Geniş ekranda liste tablodur (ekran-masaustu-saha-17): bağlantı asansör sütununda, açıklama ayrı sütunda.
  const portalFault = page.locator('main tbody tr', { hasText: 'Kapı kapanmıyor' }).getByRole('link', { name: new RegExp(`E2E Portal Blok ${tag}`) });
  await expect(portalFault).toHaveCount(1);

  // Detayda arızanın portaldan geldiği okunur bir metinle yazar (çeviri anahtarı görünmez).
  await portalFault.click();
  await expect(page.getByText('müşteri portalından bildirildi')).toBeVisible();
  await expect(page.getByText('faults.source.PORTAL')).toHaveCount(0);
  });
});
