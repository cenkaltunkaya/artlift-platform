import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Cenk 22.12: telefonda liste sayfalarının üst bloğu (başlık, düğmeler, sayaçlar) taşıyor ve ekranı kaplıyordu.
 * Ortak çözüm (PageHeader): başlık + birincil işlem + "Diğer işlemler" tek satır, sayaçlar tek satır kayan çipler.
 * Bu test: 390 px'te yatay taşma yok, üst bant ince, ilk liste satırı (ya da boş liste yazısı) ilk ekranda.
 */

/** Süzgeç çubuğundan sonraki ilk görünür içerik (liste satırı ya da boş liste yazısı) ekranın içinde başlamalı. */
async function firstContentTop(page: Page) {
  return page.evaluate(() => {
    const bar = [...document.querySelectorAll<HTMLElement>('[data-testid="mobile-filter-bar"]')].find((e) => e.offsetParent);
    if (!bar) return null;
    const after = bar.getBoundingClientRect().bottom;
    const card = bar.parentElement!;
    const els = [...card.querySelectorAll<HTMLElement>('li, a[href], tr, p, h3')].filter((e) => {
      const r = e.getBoundingClientRect();
      return e.offsetParent && r.height > 0 && r.top >= after - 1 && !bar.contains(e);
    });
    return els.length ? Math.min(...els.map((e) => e.getBoundingClientRect().top + window.scrollY)) : null;
  });
}

async function noHorizontalOverflow(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(0);
}

test.describe('telefon (390 px) liste üstü', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('arıza listesi: tek satır başlık, diğer işlemler menüde, sayaç çipi süzgeç olur, liste ilk ekranda', async ({ page }) => {
    await loginOwner(page);
    await page.goto('/faults');
    const header = page.locator('main section').first();
    await expect(header.getByRole('heading', { level: 1, name: 'Arıza listesi' })).toBeVisible();
    await noHorizontalOverflow(page);

    // Birincil işlem görünür ve başlıkla aynı satırda; Excel ve "En çok arıza" menüde gizli.
    const add = header.getByRole('link', { name: 'Yeni arıza' });
    const more = header.getByRole('button', { name: 'Diğer işlemler' });
    await expect(add).toBeVisible();
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    const [h1b, addb] = [await header.getByRole('heading', { level: 1 }).boundingBox(), await add.boundingBox()];
    expect(Math.abs(h1b!.y + h1b!.height / 2 - (addb!.y + addb!.height / 2))).toBeLessThan(12);
    await expect(header.getByRole('link', { name: 'En çok arıza' })).toBeHidden();

    // Üst bant en fazla iki ince satır (başlık + sayaçlar).
    expect((await header.boundingBox())!.height).toBeLessThan(125);

    // Sayaçlar tek satırda; sığmayan çipler bandın içinde kayar, sayfa taşmaz.
    const stats = header.getByTestId('page-header-stats');
    const chips = stats.getByRole('button');
    const first = await chips.first().boundingBox();
    const last = await chips.last().boundingBox();
    expect(Math.abs(first!.y - last!.y)).toBeLessThan(2);

    // İlk satır ilk ekranda.
    const top = await firstContentTop(page);
    expect(top).not.toBeNull();
    expect(top!).toBeLessThan(844 - 120);

    // Çipe dokununca süzgeç olur (eski davranış).
    const urgent = stats.getByRole('button', { name: /Acil/ });
    await urgent.click();
    await expect(urgent).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/urgent=true/);

    // "Diğer işlemler" açılınca ikincil düğmeler görünür, taşma yok; tekrar basınca kapanır.
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await expect(header.getByRole('link', { name: 'En çok arıza' })).toBeVisible();
    await noHorizontalOverflow(page);
    await more.click();
    await expect(header.getByRole('link', { name: 'En çok arıza' })).toBeHidden();
  });

  test('bakım listesi: kısa ay seçici başlık satırında, Excel menüde, liste ilk ekranda', async ({ page }) => {
    await loginOwner(page);
    await page.goto('/maintenance');
    const header = page.locator('main section').first();
    await noHorizontalOverflow(page);
    const picker = page.getByTestId('month-picker');
    await expect(picker).toBeInViewport({ ratio: 1 });
    const [h1b, pb] = [await header.getByRole('heading', { level: 1 }).boundingBox(), await picker.boundingBox()];
    expect(Math.abs(h1b!.y + h1b!.height / 2 - (pb!.y + pb!.height / 2))).toBeLessThan(12);
    // Ay seçici bandın içinde kalır (sağa taşmaz).
    const hb = (await header.boundingBox())!;
    expect(pb!.x + pb!.width).toBeLessThanOrEqual(hb.x + hb.width);
    expect(hb.height).toBeLessThan(125);

    const excel = header.getByRole('button', { name: /Excel/ });
    await expect(excel).toBeHidden();
    await header.getByRole('button', { name: 'Diğer işlemler' }).click();
    await expect(excel).toBeVisible();
    await noHorizontalOverflow(page);
    await header.getByRole('button', { name: 'Diğer işlemler' }).click();

    const top = await firstContentTop(page);
    expect(top).not.toBeNull();
    expect(top!).toBeLessThan(844 - 120);
  });
});
