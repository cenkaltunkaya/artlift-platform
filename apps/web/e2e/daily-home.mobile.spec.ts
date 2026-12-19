import { expect, test } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * 19.12.2026 (ofisin günlük hızı): patronun telefondaki ilk ekranı sayılarla açılır. Firma sahibinde "Günü başlat"
 * kartı çıkmaz (puantajı tutulmaz), "Yönetim paneli" sayı kutularının altında tek satırdır, alt çubuktaki "Menü"
 * bekleyen onay sayısını rozetle gösterir. Dosya adı `.mobile.spec.ts`: yalnız "mobil" projesinde koşar.
 */
const H = { 'x-requested-with': 'artlift' };

test.describe('telefon (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('yetkilinin ilk ekranında sayılar var, Günü başlat yok; Menü onay rozeti taşır', async ({ page }) => {
    await loginOwner(page);
    // Bekleyen bir onay olsun: portal kaydı.
    const tag = String(Date.now()).slice(-6);
    const mk = async (url: string, data: object) => {
      const r = await page.request.post(url, { headers: H, data });
      expect(r.status(), await r.text()).toBe(201);
      return r.json();
    };
    const c = await mk('/api/v1/customers', { name: `E2E Telefon Sitesi ${tag}` });
    const b = await mk('/api/v1/buildings', { customerId: c.id, name: `E2E Telefon Blok ${tag}` });
    const inv = await mk('/api/v1/invite-codes', { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'building_staff' });
    const reg = await page.request.post('/api/v1/public/portal/register', {
      headers: H,
      data: { code: inv.code, firstName: 'Tel', lastName: `Kapici${tag}`, phone: randomPhone(), password: 'Kapici2026', kvkk: true },
    });
    expect(reg.status(), await reg.text()).toBe(201);

    await page.goto('/');
    const main = page.getByRole('main');
    await expect(main.getByRole('link', { name: /\d+\s*Açık arıza$/ })).toBeInViewport();
    await expect(main.getByRole('link', { name: /\d+\s*Geciken bakım$/ })).toBeInViewport();
    await expect(main.getByRole('button', { name: 'Günü başlat' })).toHaveCount(0);
    // Karşılama kutusundaki "Arıza aç / Yeni cari" telefonda yok (alttaki "+" düğmesinde).
    await expect(main.getByRole('link', { name: 'Yeni cari' })).toBeHidden();
    // Dikkat isteyenlerde onay bekleyen satırı Onaylar'a gider.
    await expect(main.getByRole('link', { name: /Onay bekleyen iş/ })).toHaveAttribute('href', '/staff/approvals');
    // Menü sekmesinde bekleyen onay rozeti.
    const tabs = page.getByRole('navigation', { name: 'Hızlı geçiş' });
    await expect(tabs.getByRole('button', { name: /Menü\s*,\s*\d+ bekleyen onay/ })).toBeVisible();
  });
});
