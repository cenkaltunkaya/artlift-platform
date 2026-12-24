import { expect, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * Cari kartı "İş geçmişi" (24.12.2026, Cenk): onaylanan revizyon teklifi carinin kartında "Aktif şantiyeler"de
 * Planlanacak olarak durur; teknisyenin arıza kapanışında taktığı parça "Parça değişimleri" grubunda, giderilen arıza
 * "Arızalar" grubunda (eski ayrı "Geçmiş arızalar" kartının yerine) görünür.
 * Telefon (390 px) ve masaüstü aynı akışı kullanır.
 */
const H = { 'x-requested-with': 'artlift' };
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
export const SHOTS = process.env.E2E_SHOT_DIR;

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

/** Teknisyen: geçici şifreyle girip yeni şifre belirler (konum izni verilmiş telefon). */
async function techPage(owner: Page, browser: Browser, firstName: string) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName, lastName: 'E2E', phone, roleAssignments: [{ roleId: roles.find((r) => r.name === 'Teknisyen')!.id }] });
  const ctx = await browser.newContext({ locale: 'tr-TR', viewport: { width: 390, height: 844 }, geolocation: HERE });
  await ctx.grantPermissions(['geolocation'], { origin: new URL(owner.url()).origin });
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
  return { page: p, ctx, id: (created.user?.id ?? created.id) as string };
}

export async function customerHistoryFlow(page: Page, browser: Browser, { mobile, shot }: { mobile: boolean; shot: (name: string) => Promise<void> }) {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Geçmiş ${tag}`, phone: randomPhone() });
  const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Geçmiş Blok ${tag}`, latitude: HERE.latitude, longitude: HERE.longitude });
  const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Yolcu ${tag}` });

  // Onaylı revizyon teklifi → kendiliğinden "Planlanacak" şantiye.
  const q = await mk(page, '/api/v1/quotes', {
    type: 'REVISION',
    customerId: c.id,
    buildingId: b.id,
    elevatorIds: [e.id],
    title: `Kabin revizyonu ${tag}`,
    lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '10', unitPrice: '1000' }],
  });
  await mk(page, `/api/v1/quotes/${q.id}/send`, {});
  await mk(page, `/api/v1/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });

  // Teknisyen arızayı kapatırken parça takar.
  const tech = await techPage(page, browser, `Usta${tag}`);
  try {
    const fault = await mk(page, '/api/v1/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor', assigneeId: tech.id });
    await mk(tech.page, '/api/v1/faults/arrive', { code: e.code, method: 'QR', qrSkipReason: '', location: HERE, faultId: fault.id });
    const r = await tech.page.request.post(`/api/v1/faults/${fault.id}/complete`, {
      headers: H,
      multipart: {
        data: JSON.stringify({
          runState: 'WORKING',
          cause: 'ORDINARY',
          parts: [{ name: 'Kapı kontağı', quantity: 2, unit: 'PIECE' }],
          note: '',
          managerInformed: true,
          completedAt: new Date().toISOString(),
        }),
      },
    });
    expect(r.status(), await r.text()).toBeLessThan(300);

    await page.goto(`/customers/${c.id}`);
    const hist = page.getByTestId('customer-history');
    // Telefonda bölümler akordeon: İş geçmişi başlığına dokunulunca açılır.
    if (mobile) await hist.getByRole('button', { name: 'İş geçmişi', exact: true }).click();
    const active = hist.getByTestId('history-active');
    await expect(active.getByText('Planlanacak')).toBeVisible();
    await expect(active.getByRole('link', { name: 'İşi planla' })).toBeVisible();
    // Dolu olmayan gruplar gizli; parça değişimleri sayı rozetiyle kapalı gelir.
    await expect(hist.getByTestId('history-revisions')).toHaveCount(0);
    const parts = hist.getByTestId('history-parts');
    const head = parts.getByRole('button', { name: /Parça değişimleri/ });
    await expect(head).toHaveAttribute('aria-expanded', 'false');
    await expect(head).toContainText('1');
    await head.click();
    await expect(head).toHaveAttribute('aria-expanded', 'true');
    const row = parts.getByRole('link').filter({ hasText: 'Kapı kontağı × 2 adet' });
    await expect(row).toBeVisible();
    await expect(row).toContainText(`Arıza ${fault.number}`);
    await expect(row).toContainText(`Usta${tag} E2E`);
    // Fiyat yok.
    await expect(parts).not.toContainText('₺');
    if (mobile) expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await hist.scrollIntoViewIfNeeded();
    await shot('cari-gecmis');

    // Arızalar: giderilen arıza; numara, açıklama, asansör ve son durumu, kim giderdi. Ayrı "Geçmiş arızalar" kartı yok.
    await expect(page.getByRole('button', { name: 'Geçmiş arızalar' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Geçmiş arızalar' })).toHaveCount(0);
    const faults = hist.getByTestId('history-faults');
    const fHead = faults.getByRole('button', { name: /^Arızalar/ });
    await expect(fHead).toHaveAttribute('aria-expanded', 'false');
    await fHead.click();
    const fRow = faults.getByRole('link').filter({ hasText: fault.number });
    await expect(fRow).toContainText('Kapı kapanmıyor');
    await expect(fRow).toContainText(`${b.name} – ${e.name}`);
    await expect(fRow).toContainText('Çalışıyor');
    await expect(fRow).toContainText(`Gideren: Usta${tag} E2E`);
    if (mobile) expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await faults.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400); // ok dönüşü bitsin
    await shot('cari-gecmis-arizalar');
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/faults/${fault.id}$`));
  } finally {
    await tech.ctx.close();
  }
}
