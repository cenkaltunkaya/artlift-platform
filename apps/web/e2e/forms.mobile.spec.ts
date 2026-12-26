import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * Cenk 20.12 "Formlar benim hassas noktam": telefonda (390 px) formlar ve açılır bölümler, uzun ad/e-posta/adresle
 * bile sayfayı sağa taşırmaz. Dosya adı `.mobile.spec.ts`: yalnız "mobil" projesinde koşar.
 */
const H = { 'x-requested-with': 'artlift' };
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
test.use({ viewport: { width: 390, height: 844 }, actionTimeout: 15_000 });

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

/** Uzun ad, e-posta ve adresli kayıtlar: taşma ancak bunlarla ortaya çıkar. */
async function seedLong(page: Page) {
  const tag = String(Date.now()).slice(-6);
  const c = await mk(page, '/api/v1/customers', {
    name: `E2E Uzunadlı Yeşilvadi Konutları Site Yönetimi Kooperatifi ${tag}`,
    contactName: `Ceren Altunkaya Yılmazoğulları ${tag}`,
    phone: '05325442494',
    email: 'ceren.altunkaya.yonetim@yesilvadikonutlari-siteyonetimi.com.tr',
    address: 'Atatürk Mahallesi Cumhuriyet Caddesi Yeşilvadi Konutları B Blok No:123/45 Daire 67 Kat 8',
  });
  const b = await mk(page, '/api/v1/buildings', {
    customerId: c.id,
    name: `E2E Yeşilvadi Konutları B Blok Yüksek Katlı Rezidans ${tag}`,
    managerName: `Mehmet Ali Karaosmanoğlu Büyükyılmaz ${tag}`,
    managerPhone: '05321112233',
    managerEmail: 'mehmetali.karaosmanoglu.buyukyilmaz@yesilvadikonutlari.com.tr',
    latitude: HERE.latitude,
    longitude: HERE.longitude,
  });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: 'B Blok Sağ Taraf Yolcu Asansörü Uzun Ad Örneği' });
  const f = await mk(page, '/api/v1/faults', {
    elevatorId: e.id,
    description: 'Kabin kapısı kapanmıyor. ÇokUzunBirKelimeÖrneğiAyrılmadanDevamEdenMetinBozukVeriTaşmaDenemesiİçin',
  });
  return { c, b, e, f, tag };
}

/** Sayfadaki kapalı bölümleri tek tek açar; her adımda yatay taşma olmamalı. */
async function expectNoOverflow(page: Page, url: string) {
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  const measure = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await measure(), `${url} açılışta yatay taşıyor`).toBeLessThanOrEqual(0);
  const closed = page.locator('main [aria-expanded="false"]:not([aria-haspopup]):not([role="combobox"])');
  for (let i = 0; i < 12; i++) {
    const n = await closed.count();
    let opened = false;
    for (let j = 0; j < n; j++) {
      const b = closed.nth(j);
      if (!(await b.isVisible())) continue;
      const label = (await b.innerText()).split('\n')[0];
      await b.click();
      await page.waitForTimeout(250);
      expect(await measure(), `${url} · "${label}" açılınca yatay taşıyor`).toBeLessThanOrEqual(0);
      opened = true;
      break;
    }
    if (!opened) break;
  }
}

test('telefonda formlar ve açılır bölümler sayfayı sağa taşırmaz', async ({ page }) => {
  test.setTimeout(180_000);
  await loginOwner(page);
  const { c, b, e, f } = await seedLong(page);
  for (const url of [
    `/customers/${c.id}`,
    `/buildings/${b.id}`,
    `/elevators/${e.id}`,
    `/faults/${f.id}`,
    '/customers/new',
    `/elevators/new?building=${b.id}`,
    '/faults/new',
    '/stock/materials/new',
    '/account/payments/new',
  ]) {
    await expectNoOverflow(page, url);
  }
  // Rehberden seçilmiş yetkili kartında ad, telefon · e-posta ve "Değiştir" ekrana sığar.
  await page.goto(`/customers/${c.id}`);
  // 26.12.2026: cari formu telefonda da "⋯ > Düzenle" penceresinde.
  await page.getByTestId('record-menu-button').first().click();
  await page.getByRole('menuitem', { name: 'Düzenle' }).click();
  const picked = page.getByTestId('contact-picked');
  await picked.scrollIntoViewIfNeeded();
  await expect(picked).toBeVisible();
  const box = (await picked.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await expect(picked.getByRole('button', { name: 'Değiştir' })).toBeInViewport();
});
