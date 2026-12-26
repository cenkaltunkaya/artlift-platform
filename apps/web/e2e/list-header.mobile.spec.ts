import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginOwner } from './helpers';

/**
 * Cenk 22.12: telefonda liste sayfalarının üst bloğu (başlık, düğmeler, sayaçlar) taşıyor ve ekranı kaplıyordu.
 * Ortak çözüm (PageHeader): başlık + birincil işlem + "Diğer işlemler" tek satır, sayılar kaydırmasız tek parça şerit (26.12.2026).
 * Bu test: 390 px'te yatay taşma yok, üst bant ince, ilk liste satırı (ya da boş liste yazısı) ilk ekranda.
 */

/** Süzgeç çubuğundan sonraki ilk görünür içerik (liste satırı ya da boş liste yazısı) ekranın içinde başlamalı. */
async function firstContentTop(page: Page) {
  return page.evaluate(() => {
    // Bakım listesinde süzgeç satırı, planlama süzgeçleriyle birlikte sabit alanın (data-list-bar) içindedir.
    const bar = [...document.querySelectorAll<HTMLElement>('[data-testid="mobile-filter-bar"]')].find((e) => e.offsetParent)?.closest<HTMLElement>('[data-list-bar]');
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

/** Şerit hiçbir yöne kaymaz; bütün sayılar şeridin içinde tam görünür, yazılar kesilmez. */
async function noScroll(strip: Locator) {
  const r = await strip.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const css = getComputedStyle(el);
    const cells = [...el.children] as HTMLElement[];
    return {
      count: cells.length,
      scrolls: /auto|scroll/.test(css.overflowX + css.overflowY),
      outside: cells.filter((c) => { const b = c.getBoundingClientRect(); return b.left < box.left - 1 || b.right > box.right + 1 || b.bottom > box.bottom + 1; }).length,
      cut: cells.filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.innerText),
    };
  });
  expect(r.count).toBeGreaterThan(0);
  expect(r).toMatchObject({ scrolls: false, outside: 0, cut: [] });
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
    const more = page.getByRole('button', { name: 'Diğer işlemler', exact: true });
    await expect(add).toBeVisible();
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    const [h1b, addb] = [await header.getByRole('heading', { level: 1 }).boundingBox(), await add.boundingBox()];
    expect(Math.abs(h1b!.y + h1b!.height / 2 - (addb!.y + addb!.height / 2))).toBeLessThan(12);
    await expect(header.getByRole('link', { name: 'En çok arıza' })).toBeHidden();

    // Sayılar bandın altında tek parça şeritte, en çok iki satır (Cenk 26.12.2026: "kaydırmalı yapmayalım").
    expect((await header.boundingBox())!.height).toBeLessThan(190);
    const stats = header.getByTestId('page-header-stats');
    await noScroll(stats);

    // İlk satır ilk ekranda.
    const top = await firstContentTop(page);
    expect(top).not.toBeNull();
    expect(top!).toBeLessThan(844 - 120);

    // Çipe dokununca süzgeç olur (eski davranış).
    const urgent = stats.getByRole('button', { name: /Acil/ });
    await urgent.click();
    await expect(urgent).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/urgent=true/);

    // "Diğer işlemler" küçük menü açar, bant ve liste yerinden oynamaz (Cenk 26.12.2026); Esc kapatır.
    const before = (await header.boundingBox())!.height;
    await more.click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: /Excel/ })).toBeVisible();
    const box = (await menu.boundingBox())!;
    expect(box.width).toBeLessThan(300);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect((await page.locator('main section').first().boundingBox())!.height).toBe(before);
    await noHorizontalOverflow(page);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    // Menü satırı, gizli duran düğmeyle aynı işi yapar: bağlantı sayfayı, Excel kendi penceresini açar.
    await more.click();
    await menu.getByRole('menuitem', { name: /Excel/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await more.click();
    await menu.getByRole('menuitem', { name: 'En çok arıza' }).click();
    await expect(page).toHaveURL(/\/faults\/stats/);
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
    expect(hb.height).toBeLessThan(190);

    const excel = header.getByRole('button', { name: /Excel/ });
    await expect(excel).toBeHidden();
    await header.getByRole('button', { name: 'Diğer işlemler' }).click();
    await expect(page.getByRole('menuitem', { name: /Excel/ })).toBeVisible();
    await noHorizontalOverflow(page);
    await page.keyboard.press('Escape');

    const top = await firstContentTop(page);
    expect(top).not.toBeNull();
    expect(top!).toBeLessThan(844 - 120);
  });

  test('üst banttaki sayılar hiçbir sayfada kaydırılmaz, hepsi tek ekranda ve kesilmeden görünür (Cenk 26.12.2026)', async ({ page }) => {
    test.setTimeout(120_000);
    await loginOwner(page);
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      for (const url of ['/quotes', '/faults', '/maintenance', '/contracts', '/account/payments', '/customer-messages', '/calendar', '/dispatch', '/tasks', '/calls']) {
        await page.goto(url);
        const strip = page.getByTestId('page-header-stats');
        await expect(strip, url).toBeVisible();
        await noScroll(strip);
        await noHorizontalOverflow(page);
      }
    }
    for (const url of ['/staff', '/inspections']) {
      await page.goto(url);
      const tiles = page.getByTestId('stat-tile-row').first();
      await expect(tiles, url).toBeVisible();
      await noScroll(tiles);
      await noHorizontalOverflow(page);
    }
  });
});
