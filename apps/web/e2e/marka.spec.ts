import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/** Denetim 24.12.2026, marka grubu: kurumsal kimlik (logo, renk, başlık/düğme hiyerarşisi) kuralları. */

/** /me yanıtındaki firma logosunu değiştirir (ayar değiştirmeden iki durumu da denemek için). */
async function withTenantLogo(page: Page, logoUrl: string | null) {
  await page.route('**/api/v1/me', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, tenant: { ...body.tenant, logoUrl } } });
  });
}

test.describe('marka-03: yan menüdeki logo firma ayarından gelir', () => {
  test('logo yüklüyse koyu zemin hali gösterilir (arkasında kutu yok), yoksa hazır logo', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginOwner(page);
    await withTenantLogo(page, '/logo.svg?firma=1');
    await page.goto('/');
    const logo = page.locator('aside img[data-brand-logo]').first();
    await expect(logo).toHaveAttribute('data-brand-logo', 'tenant');
    await expect(logo).toHaveAttribute('src', '/logo.svg?firma=1&surface=dark');
    await expect(logo).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    expect((await logo.boundingBox())!.height).toBeGreaterThanOrEqual(40);

    await page.unroute('**/api/v1/me');
    await withTenantLogo(page, null);
    await page.goto('/');
    await expect(page.locator('aside img[data-brand-logo]').first()).toHaveAttribute('src', '/logo-white.svg');
  });
});

test.describe('marka-02: tablette sol şeritte firma logosu', () => {
  test('"LI" simgesi yerine logo; yüklü logo kutusuz', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await loginOwner(page);
    await withTenantLogo(page, '/logo.svg?firma=1');
    await page.goto('/faults');
    const logo = page.getByTestId('tablet-rail').locator('img[data-brand-logo]').first();
    await expect(logo).toBeVisible();
    await expect(logo).toHaveAttribute('src', '/logo.svg?firma=1&surface=dark');
    const box = (await logo.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(40);
    expect(box.width).toBeLessThanOrEqual(56);
  });
});

test.describe('telefon üst çubuğu: logo temaya uyar, arkasında kutu yok (Cenk 25.12.2026)', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(scheme === 'dark' ? 'koyu temada kırık beyaz hali' : 'açık temada özgün renkler', async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: 390, height: 844 });
      await loginOwner(page);
      await withTenantLogo(page, '/logo.svg?firma=1');
      await page.goto('/');
      const logo = page.getByTestId('topbar-logo').locator('img:visible');
      await expect(logo).toHaveCount(1);
      await expect(logo).toHaveAttribute('src', scheme === 'dark' ? '/logo.svg?firma=1&surface=dark' : '/logo.svg?firma=1');
      await expect(logo).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    });
  }
});

test.describe('marka-13: açık marka renginde renkli yazı ve bağlantılar okunur', () => {
  const lum = (rgb: string) => {
    const [r, g, b] = rgb.match(/[\d.]+/g)!.slice(0, 3).map((v) => {
      const c = Number(v) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  test('sarı marka renginde bağlantı yazısı beyaz zeminde en az 4,5:1; düğme sarı kalır', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginOwner(page);
    await page.route('**/api/v1/me', async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      await route.fulfill({ response: res, json: { ...body, tenant: { ...body.tenant, primaryColor: '#F2B600' } } });
    });
    await page.goto('/stock/materials');
    // Malzeme yokken boş liste de aynı düğmeyi gösterir: başlıktaki ilkidir.
    const primary = page.getByRole('link', { name: 'Yeni malzeme' }).first();
    await expect(primary).toHaveCSS('background-color', 'rgb(242, 182, 0)');
    const probe = await page.evaluate(() => {
      const el = document.createElement('span');
      el.className = 'text-brand';
      document.body.append(el);
      const strong = document.createElement('span');
      strong.className = 'text-brand-strong';
      document.body.append(strong);
      const out = [getComputedStyle(el).color, getComputedStyle(strong).color];
      el.remove();
      strong.remove();
      return out;
    });
    // Tailwind renkleri oklab/srgb olarak dönebilir; tarayıcıda tuvale boyayıp ölçmek yerine rgb beklenir.
    expect(probe[0]).toBe('rgb(145, 109, 0)');
    expect((1 + 0.05) / (lum(probe[0]!) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
  test('Ayarlar: açık renkte "koyu tonu kullanılır" bilgisi ve örnek bağlantı', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginOwner(page);
    await page.goto('/settings#appearance');
    await page.locator('input[name="primaryColor"]').fill('#F2B600');
    await expect(page.getByText('bağlantı ve renkli yazılarda kendiliğinden koyu tonu kullanılır', { exact: false })).toBeVisible();
    await expect(page.getByTestId('brand-text-preview')).toHaveCSS('color', 'rgb(145, 109, 0)');
  });
});

test.describe('marka-14: koyu temada dolu zeminler ve marka yazısı okunur', () => {
  test.use({ colorScheme: 'dark' });
  test('kırmızı/yeşil/turuncu dolu zeminde beyaz yazı ve marka bağlantı rengi en az 4,5:1', async ({ page }) => {
    await loginOwner(page);
    await page.goto('/faults');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const colors = await page.evaluate(() => {
      const read = (cls: string, prop: 'backgroundColor' | 'color') => {
        const el = document.createElement('span');
        el.className = cls;
        document.body.append(el);
        const c = document.createElement('canvas').getContext('2d')!;
        c.fillStyle = getComputedStyle(el)[prop];
        c.fillRect(0, 0, 1, 1);
        el.remove();
        return Array.from(c.getImageData(0, 0, 1, 1).data.slice(0, 3));
      };
      return { danger: read('bg-danger', 'backgroundColor'), success: read('bg-success', 'backgroundColor'), warning: read('bg-warning', 'backgroundColor'), brandText: read('text-brand', 'color'), surface: read('bg-surface', 'backgroundColor') };
    });
    const lum = (rgb: number[]) => {
      const [r, g, b] = rgb.map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (a: number[], b: number[]) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    for (const fill of [colors.danger, colors.success, colors.warning]) expect(ratio(fill, [255, 255, 255])).toBeGreaterThanOrEqual(4.5);
    expect(ratio(colors.brandText, colors.surface)).toBeGreaterThanOrEqual(4.5);
  });
});

test.describe('marka-11: belge numaraları firma yazı tipiyle', () => {
  test('numara daktilo yazısıyla değil IBM Plex Sans ile, rakamlar eşit genişlikte; kopyalanacak kod eş aralıklı', async ({ page }) => {
    await loginOwner(page);
    await page.goto('/quotes');
    const probe = await page.evaluate(() => {
      const read = (tag: string, cls: string) => {
        const el = document.createElement(tag);
        el.className = cls;
        document.body.append(el);
        const cs = getComputedStyle(el);
        const out = { family: cs.fontFamily, numeric: cs.fontVariantNumeric };
        el.remove();
        return out;
      };
      return { number: read('span', 'font-mono'), code: read('span', 'font-code'), secret: read('code', 'font-mono') };
    });
    expect(probe.number.family).toContain('IBM Plex Sans');
    expect(probe.number.numeric).toContain('tabular-nums');
    expect(probe.code.family).toContain('monospace');
    expect(probe.secret.family).toContain('monospace');
  });
});
