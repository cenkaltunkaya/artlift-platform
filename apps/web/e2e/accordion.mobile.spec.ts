import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Cenk 19.12: cari ve asansör detayı telefonda çok uzuyordu. Telefonda bölümler tek açık akordeon olur;
 * geniş ekranda her şey açık kalır. Dosya adı `.mobile.spec.ts`: yalnız "mobil" projesinde koşar.
 */
const H = { 'x-requested-with': 'artlift' };
const SHOTS = process.env.SHOT_DIR;

async function seed(page: Page) {
  const mk = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), await r.text()).toBe(201);
    return r.json() as Promise<{ id: string }>;
  };
  const tag = String(Date.now()).slice(-6);
  const c = await mk('/api/v1/customers', { name: `E2E Akordeon Sitesi ${tag}` });
  const b = await mk('/api/v1/buildings', { customerId: c.id, name: `E2E Akordeon Blok ${tag}` });
  const e = await mk('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu asansörü', brand: 'Akordeon Marka' });
  return { c, b, e, tag };
}

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(400); // ok dönüşü ve kaydırma bitsin
  await page.screenshot({ path: `${SHOTS}${name}.png`, fullPage: true });
};

test.describe('telefon (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('cari ayrıntısında bölümler tek açık akordeon', async ({ page }) => {
    await loginOwner(page);
    const { c, b } = await seed(page);
    await page.goto(`/customers/${c.id}`);

    const account = page.getByRole('button', { name: 'Cari hesap', exact: true });
    const buildings = page.getByRole('button', { name: 'Binalar', exact: true });
    // 24.12.2026: giderilmiş arızalar "İş geçmişi"ne taşındı; ayrı kart olarak "Açık arızalar" kaldı.
    const faults = page.getByRole('button', { name: 'Açık arızalar', exact: true });
    const buildingLink = page.getByRole('link', { name: new RegExp(`E2E Akordeon Blok`) });

    // Açılışta yalnız cari hesap açık; binalar kapalı ama özetinde bina sayısı görünür.
    await expect(account).toHaveAttribute('aria-expanded', 'true');
    await expect(account).toHaveAttribute('aria-controls', /.+/);
    await expect(buildings).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByText('1 bina', { exact: true })).toBeVisible();
    await expect(buildingLink).toBeHidden();
    await expect(page.getByText('Açık borç')).toBeVisible();
    await shot(page, 'cari-acilis');

    // Başlığın ortasında "Bina ekle" düğmesi var; kullanıcı gibi başlık yazısına dokun.
    const tapTitle = { position: { x: 60, y: 24 } };
    await buildings.click(tapTitle);
    await expect(buildings).toHaveAttribute('aria-expanded', 'true');
    await expect(account).toHaveAttribute('aria-expanded', 'false');
    await expect(buildingLink).toBeVisible();
    await expect(page.getByText('Açık borç')).toBeHidden();
    await shot(page, 'cari-binalar-acik');

    await faults.click(tapTitle);
    await expect(faults).toHaveAttribute('aria-expanded', 'true');
    await expect(buildings).toHaveAttribute('aria-expanded', 'false');
    await expect(buildingLink).toBeHidden();

    // Başlıktaki düğmeler kapalıyken de çalışır (başlığı açıp kapatmaz, sayfaya gider).
    await page.getByRole('link', { name: 'Bina ekle' }).click();
    await expect(page).toHaveURL(new RegExp(`/buildings/new\\?customer=${c.id}`));

    // Klavye: başlık düğmesi Enter ile açılır.
    await page.goto(`/customers/${c.id}`);
    await buildings.focus();
    await page.keyboard.press('Enter');
    await expect(buildings).toHaveAttribute('aria-expanded', 'true');
    void b;
  });

  test('asansör formunda bölümler değişir, hatalı alanın bölümü kaydette açılır', async ({ page }) => {
    await loginOwner(page);
    const { e } = await seed(page);
    await page.goto(`/elevators/${e.id}`);

    const identity = page.getByRole('button', { name: /^Asansör bilgileri/ });
    const technical = page.getByRole('button', { name: /^Teknik özellikler/ });
    const notes = page.getByRole('button', { name: /^Ek bilgiler/ });
    const brand = page.getByLabel('Marka');
    const name = page.getByLabel('Asansör adı', { exact: false }).first();

    await expect(identity).toHaveAttribute('aria-expanded', 'true');
    await expect(technical).toHaveAttribute('aria-expanded', 'false');
    await expect(name).toBeVisible();
    await expect(brand).toBeHidden();
    await shot(page, 'asansor-acilis');

    await technical.click();
    await expect(technical).toHaveAttribute('aria-expanded', 'true');
    await expect(identity).toHaveAttribute('aria-expanded', 'false');
    await expect(brand).toBeVisible();
    await expect(brand).toHaveValue('Akordeon Marka');
    await shot(page, 'asansor-teknik-acik');

    // Geçersiz kuruluş yılı yazıp başka bölüme geç: alan kapalı bölümde kalır ama değeri kaybolmaz.
    const year = page.getByLabel('Montaj yılı');
    await year.fill('1700');
    await notes.click();
    await expect(technical).toHaveAttribute('aria-expanded', 'false');
    await expect(year).toBeHidden();

    // Kaydet: hata teknik bölümde; bölüm açılır ve alan odaklanır.
    await page.getByRole('button', { name: 'Kaydet' }).click();
    await expect(technical).toHaveAttribute('aria-expanded', 'true');
    await expect(notes).toHaveAttribute('aria-expanded', 'false');
    await expect(year).toBeVisible();
    await expect(year).toHaveValue('1700');
    await expect(year).toHaveAttribute('aria-invalid', 'true');
    await expect(year).toBeFocused();

    // Düzeltilince kaydedilir.
    await year.fill('2015');
    await page.getByRole('button', { name: 'Kaydet' }).click();
    await expect(page.getByText('Kaydedildi').first()).toBeVisible();
  });
});

test.describe('geniş ekran', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('cari ve asansör ayrıntısında her şey açık, başlıklar düğme değil', async ({ page }) => {
    await loginOwner(page);
    const { c, e } = await seed(page);
    await page.goto(`/customers/${c.id}`);
    await expect(page.getByRole('heading', { name: 'Binalar' })).toBeVisible();
    await expect(page.getByRole('link', { name: /E2E Akordeon Blok/ })).toBeVisible();
    await expect(page.getByText('Açık borç')).toBeVisible();
    await expect(page.locator('[aria-expanded]').filter({ hasText: 'Binalar' })).toHaveCount(0);

    await page.goto(`/elevators/${e.id}`);
    // 24.12.2026 (ekran-masaustu-saha-09): geniş ekranda bilgi okunur, form "Düzenle" penceresinde.
    await expect(page.getByTestId('record-info')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Teknik özellikler/ })).toHaveCount(0);
    await page.getByTestId('elevator-edit').click();
    await expect(page.getByRole('dialog').getByLabel('Marka')).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('button', { name: /^Teknik özellikler/ })).toHaveCount(0);
  });
});
