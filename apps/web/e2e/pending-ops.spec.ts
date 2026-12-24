import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginOwner } from './helpers';
import { mk, portalPage, portalUser, tagOf } from './portal-kit';

/**
 * Bekleyen işlemler (24.12.2026, Cenk isteği): çekim yokken kaydedilen saha işlemleri tek listede görünür, internet
 * gelince kendiliğinden gider; sunucunun reddettiği kayıt silinmez, "Gönderilemedi" olarak sebebiyle kalır.
 */
const H = { 'x-requested-with': 'artlift' };
const ATTENDANCE = '**/api/v1/attendance/events';
const PAYMENTS = '**/api/v1/payments';

/** Önceki denemelerden kalan kuyrukları temizler (testler aynı tarayıcı deposunu kullanmaz ama yeniden çalıştırma güvenli olsun). */
async function clearQueues(page: Page) {
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (/outbox|payment-queue/.test(k)) localStorage.removeItem(k);
    window.dispatchEvent(new Event('artlift-pending'));
  });
}

/** Telefonda bekleyen bir tahsilat (geçersiz cariyle: sunucu reddeder). */
const seedPayment = (page: Page, clientId: string, customerName: string, ownerId?: string) =>
  page.evaluate(
    ([id, name, owner]) =>
      localStorage.setItem(
        'artlift.payment-queue',
        JSON.stringify([{ clientId: id, customerName: name, ...(owner ? { ownerId: owner } : {}), createdAt: new Date().toISOString(), body: { customerId: '00000000-0000-7000-8000-000000000000', amount: '1500.00', method: 'CASH', payerName: 'Deneme' } }]),
      ),
    [clientId, customerName, ownerId] as const,
  );

/** Benim işlerim'deki "Günü başlat / Günü bitir" düğmesi (bugünkü durum sunucudan gelince adı kesinleşir). */
async function attendanceButton(page: Page) {
  const today = page.waitForResponse((r) => r.url().includes('/attendance/today') && r.ok());
  await page.goto('/me');
  const checkedIn = ((await (await today).json()) as { checkedIn: boolean }).checkedIn;
  const label = checkedIn ? 'Günü bitir' : 'Günü başlat';
  const button = page.getByRole('button', { name: label, exact: true }).first();
  await expect(button).toBeVisible();
  return { button, label };
}
/** "Günü bitir" kısa onay ister. */
async function tapAttendance(page: Page, button: Locator, label: string) {
  await button.click();
  if (label === 'Günü bitir') await page.getByRole('dialog').getByRole('button', { name: 'Günü bitir' }).click();
}

test('çekim yokken kaydedilen işlem listede görünür, menüde rozet çıkar, internet gelince kendiliğinden gider', async ({ page }) => {
  await loginOwner(page);
  await clearQueues(page);
  // Sunucuya ulaşılamıyor (kuyu dibi): giriş-çıkış isteği ağ hatası alır.
  await page.route(ATTENDANCE, (r) => r.abort('internetdisconnected'));
  const { button, label } = await attendanceButton(page);
  await tapAttendance(page, button, label);
  await expect(page.getByText('Çekim yok; kayıt telefonda saklandı')).toBeVisible();

  // Her sayfada ince uyarı + menüde sayı rozeti.
  const notice = page.getByTestId('pending-notice');
  await expect(notice).toContainText('1 işlem gönderilmeyi bekliyor');
  const nav = page.getByRole('navigation', { name: 'Ana menü' });
  await expect(nav.getByRole('link', { name: /Bekleyen işlemler/ })).toContainText('1');

  // Uyarıya dokununca liste açılır.
  await notice.click();
  await expect(page).toHaveURL(/\/pending$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Bekleyen işlemler' })).toBeVisible();
  await expect(page.getByText('İnternet gelince kendiliğinden gönderilir').first()).toBeVisible();
  const rows = page.getByTestId('pending-list').getByRole('listitem');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(label);
  await expect(rows.first()).toContainText('Bekliyor');
  await expect(rows.first().getByRole('button', { name: 'Yeniden gönder' })).toBeVisible();
  // Sayfa yenilense de kayıt kaybolmaz.
  await page.reload();
  await expect(rows).toHaveCount(1);

  // İnternet geldi: kimse düğmeye basmadan gider.
  const sent = page.waitForResponse((r) => r.url().includes('/attendance/events') && r.request().method() === 'POST' && r.status() === 201);
  await page.unroute(ATTENDANCE);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await sent;
  await expect(page.getByText('Bekleyen 1 işlem gönderildi.')).toBeVisible();
  await expect(page.getByText('Bekleyen işlem yok')).toBeVisible();
  await expect(nav.getByRole('link', { name: /Bekleyen işlemler/ })).toHaveText('Bekleyen işlemler');
  // Sunucuya tek kayıt gitti (aynı kimlikle ikinci kez yazılmadı).
  const today = await (await page.request.get('/api/v1/attendance/today', { headers: H })).json();
  expect(today.checkedIn).toBe(label === 'Günü başlat');
});

test('sunucunun reddettiği kayıt silinmez: "Gönderilemedi" olarak sebebiyle kalır; Yeniden gönder ve onaylı Kaldır', async ({ page }) => {
  await loginOwner(page);
  await clearQueues(page);
  const clientId = crypto.randomUUID();
  await seedPayment(page, clientId, 'Kuyu Apartmanı');
  let posts = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/v1/payments')) posts++;
  });
  await page.goto('/pending');
  const row = page.getByTestId('pending-list').getByRole('listitem').first();
  // Açılışta kendiliğinden denendi, sunucu reddetti: kayıt duruyor.
  await expect(row).toHaveAttribute('data-status', 'failed');
  await expect(row).toContainText('Tahsilat');
  await expect(row).toContainText('1.500');
  await expect(row).toContainText('Kuyu Apartmanı');
  await expect(row).toContainText('Gönderilemedi');
  await expect(row).toContainText('Sebep:');
  await expect(row).toContainText('1 kez denendi');
  expect(posts).toBe(1);
  // Reddedilen kayıt kendiliğinden tekrar tekrar denenmez (internet "gelse" de); kullanıcı karar verir.
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(800);
  expect(posts).toBe(1);
  // Başka sayfada kırmızı uyarı + menü rozeti; yenilemede de durur.
  await page.goto('/');
  await expect(page.getByTestId('pending-notice')).toContainText('1 işlem gönderilemedi');
  await expect(page.getByRole('navigation', { name: 'Ana menü' }).getByRole('link', { name: /Bekleyen işlemler/ })).toContainText('1');
  await page.getByTestId('pending-notice').click();
  await expect(row).toHaveAttribute('data-status', 'failed');

  // Yeniden gönder: hâlâ reddediliyorsa deneme sayısı artar, kayıt yine durur.
  await row.getByRole('button', { name: 'Yeniden gönder' }).click();
  await expect(row).toContainText('2 kez denendi');
  expect(posts).toBe(2);
  // Sorun giderildi (bu testte sunucu yanıtı taklit edilir): Yeniden gönder işi bitirir, aynı kimlikle gider.
  let sentBody: { clientId?: string } = {};
  await page.route(PAYMENTS, async (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    sentBody = r.request().postDataJSON();
    await r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'x', number: 'TH-TEST' }) });
  });
  await row.getByRole('button', { name: 'Yeniden gönder' }).click();
  await expect(page.getByText('Bekleyen 1 işlem gönderildi.')).toBeVisible();
  await expect(page.getByText('Bekleyen işlem yok')).toBeVisible();
  expect(sentBody.clientId).toBe(clientId);
  await page.unroute(PAYMENTS);

  // Kaldır: onay ister; vazgeçince kayıt durur, onaylayınca telefondan silinir.
  await seedPayment(page, crypto.randomUUID(), 'Silinecek Cari');
  await page.reload();
  await expect(row).toHaveAttribute('data-status', 'failed');
  await row.getByRole('button', { name: 'Kaldır' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText('Bu kayıt telefondan kaldırılsın mı?');
  await dlg.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(row).toContainText('Silinecek Cari');
  await row.getByRole('button', { name: 'Kaldır' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Kaldır' }).click();
  await expect(page.getByText('Bekleyen işlem yok')).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('artlift.payment-queue') ?? '[]').length)).toBe(0);
});

test('internet yokken "Yeniden gönder" sönük ve sebebi yazılı; sunucunun geçici hatasında kayıt bekler ve yeniden denenir', async ({ page, context }) => {
  await loginOwner(page);
  await clearQueues(page);
  // Sunucu geçici hata veriyor (503): kayıt "Bekliyor" kalır, silinmez.
  await page.route(PAYMENTS, (r) => (r.request().method() === 'POST' ? r.fulfill({ status: 503, contentType: 'application/json', body: '{}' }) : r.continue()));
  await seedPayment(page, crypto.randomUUID(), 'Geçici Hata Cari');
  await page.goto('/pending');
  const row = page.getByTestId('pending-list').getByRole('listitem').first();
  await expect(row).toContainText('kendiliğinden yeniden denenecek');
  await expect(row).toHaveAttribute('data-status', 'waiting');
  await expect(row).toContainText('Bekliyor');

  await context.setOffline(true);
  await expect(page.getByText('İnternet bağlantısı yok.')).toBeVisible();
  await expect(row.getByRole('button', { name: 'Yeniden gönder' })).toBeDisabled();
  await expect(row.getByRole('button', { name: 'Yeniden gönder' })).toHaveAttribute('title', 'İnternet yokken gönderilemez');
  await expect(page.getByRole('button', { name: 'Hepsini şimdi gönder' })).toBeDisabled();
  await context.setOffline(false);
  await expect(row.getByRole('button', { name: 'Yeniden gönder' })).toBeEnabled();
  await clearQueues(page);
  await page.unroute(PAYMENTS);

  // Ortak telefon: başka personelin bıraktığı kayıt bu kişiye gösterilmez ve onun adına gönderilmez; telefonda durur.
  let posts = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/v1/payments')) posts++;
  });
  await seedPayment(page, crypto.randomUUID(), 'Başka Personelin Kaydı', '01900000-0000-7000-8000-00000000abcd');
  await page.reload();
  await expect(page.getByText('Bekleyen işlem yok')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(500);
  expect(posts).toBe(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('artlift.payment-queue') ?? '[]').length)).toBe(1);
  await clearQueues(page);
});

test('müşteri tarafı kişi (bina yöneticisi) Bekleyen işlemler\'i görmez: menüde yok, adresle açılmaz, telefondaki kayıt onun adına gönderilmez', async ({ page, browser }) => {
  await loginOwner(page);
  const tag = tagOf();
  const c = await mk(page, '/api/v1/customers', { name: `Bekleyen Cari ${tag}` });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `Bekleyen Blok ${tag}` });
  const manager = await portalUser(page, 'BUILDING', b.id, 'building_manager', 'Bekir', `Y${tag}`);
  const m = await portalPage(browser, manager.phone);
  try {
    let posts = 0;
    m.page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/api/v1/payments')) posts++;
    });
    // Aynı telefonda daha önce bir personelin bıraktığı kayıt olsa bile müşteri oturumu onu göndermez, göstermez.
    await seedPayment(m.page, crypto.randomUUID(), 'Başkasının Kaydı');
    await m.page.goto('/portal');
    await expect(m.page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(m.page.getByRole('navigation', { name: 'Ana menü' }).getByRole('link', { name: /Bekleyen işlemler/ })).toHaveCount(0);
    await expect(m.page.getByTestId('pending-notice')).toHaveCount(0);
    await m.page.goto('/pending');
    await expect(m.page.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
    await expect(m.page.getByTestId('pending-list')).toHaveCount(0);
    expect(posts).toBe(0);
  } finally {
    await m.ctx.close();
  }
});

test('telefonun deposu doluyken kaydedilen işlem kaybolmaz: büyük depoya (IndexedDB) taşar, sayfa yenilense de listede durur ve gider', async ({ page }) => {
  await loginOwner(page);
  await clearQueues(page);
  await page.route(ATTENDANCE, (r) => r.abort('internetdisconnected'));
  const { button, label } = await attendanceButton(page);
  // Depoyu ağzına kadar doldur (çok fotoğraflı taslaklar gibi): yeni kayıt localStorage'a sığmaz.
  await page.evaluate(() => {
    const chunk = 'x'.repeat(100_000);
    try {
      for (let i = 0; i < 2000; i++) localStorage.setItem(`dolgu.${i}`, chunk);
    } catch {
      /* doldu */
    }
    try {
      for (let i = 0; i < 2000; i++) localStorage.setItem(`dolgu.k${i}`, 'x'.repeat(50));
    } catch {
      /* son boşluk da doldu */
    }
  });
  await tapAttendance(page, button, label);
  await expect(page.getByTestId('pending-notice')).toContainText('1 işlem gönderilmeyi bekliyor');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('artlift.att-outbox') ?? '[]').length)).toBe(0);
  // Sayfa yenilendi (bellek silindi): kayıt IndexedDB'den geri gelir.
  await page.goto('/pending');
  const rows = page.getByTestId('pending-list').getByRole('listitem');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(label);
  // İnternet geldi: gider, depodan da silinir.
  const sent = page.waitForResponse((r) => r.url().includes('/attendance/events') && r.request().method() === 'POST' && r.status() === 201);
  await page.unroute(ATTENDANCE);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await sent;
  await expect(page.getByText('Bekleyen işlem yok')).toBeVisible();
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('dolgu.')) localStorage.removeItem(k);
  });
  await page.reload();
  await expect(page.getByText('Bekleyen işlem yok')).toBeVisible();
});
