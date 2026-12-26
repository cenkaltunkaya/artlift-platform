import { expect, test, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';
import { createTech, H, mk } from './offline-kit';

/**
 * Cenk 26.12.2026: Personel listesinde bir kişiye basınca listedeki SON kişi açılıyordu. Safari tablo satırında
 * `position: relative`i yok saydığı için satırı kaplayan bağlantılar bütün tabloya yayılıyordu (globals.css `tr.relative`).
 * Asıl denetim Safari motorundadır ("iphone" projesi, tablo görünsün diye bilgisayar genişliğinde). Chrome satır
 * konumunu desteklediğinden orada hata görünmez; bu yüzden satırdaki koruma ayrıca denetlenir.
 */
test.use({ viewport: { width: 1440, height: 900 } });

/** Satırın farklı noktalarına basılınca başka satıra düşenler + koruması olmayan satırlar. */
const wrongRows = (page: Page) =>
  page.evaluate(() => {
    const wrong: string[] = [];
    let count = 0;
    for (const row of document.querySelectorAll<HTMLElement>('main tbody tr')) {
      const cover = [...row.querySelectorAll('a')].find((a) => getComputedStyle(a, '::after').position === 'absolute' && a.className.includes('after:inset-0'));
      if (!cover || !row.offsetParent) continue;
      count++;
      row.scrollIntoView({ block: 'center' });
      const r = row.getBoundingClientRect();
      const hit = [0.15, 0.3, 0.5, 0.7].every((f) => document.elementFromPoint(r.x + r.width * f, r.y + r.height / 2)?.closest('tr') === row);
      if (!hit || getComputedStyle(row).transform === 'none') wrong.push(row.innerText.slice(0, 60));
    }
    return { count, wrong };
  });

test('tablo satırına basınca o satırın kaydı açılır, listedeki son kayıt değil', async ({ page }) => {
  test.setTimeout(120_000);
  await loginOwner(page);
  const tag = String(Date.now()).slice(-6);
  const depots = (await (await page.request.get('/api/v1/depots', { headers: H })).json()) as { id: string; isDefault: boolean }[];
  const techs: { id: string }[] = [];
  for (const n of ['A', 'B']) {
    techs.push(await createTech(page, `Satır${n}${tag}`));
    await mk(page, '/api/v1/contacts', { name: `E2E Satır ${n}${tag}`, phone: randomPhone(), kind: 'CARETAKER' });
    const c = await mk(page, '/api/v1/customers', { name: `E2E Satır ${n}${tag}` });
    const b = await mk(page, '/api/v1/buildings', { customerId: c.id, name: `E2E Satır Blok ${n}${tag}` });
    const e = await mk(page, '/api/v1/elevators', { buildingId: b.id, name: `Satır ${n}${tag}` });
    await mk(page, '/api/v1/faults', { elevatorId: e.id, description: `Satır ${n}${tag}`, reporterName: 'Ceren' });
    await mk(page, '/api/v1/quotes', { type: 'REPAIR', customerId: c.id, buildingId: b.id, title: `Satır ${n}${tag}`, lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: '1', unitPrice: '400' }] });
    const m = await mk(page, '/api/v1/materials', { name: `E2E Satır ${n}${tag}`, unit: 'PIECE' });
    await mk(page, '/api/v1/stock/purchase-orders', { supplier: `E2E Satır ${n}${tag}`, depotId: depots.find((d) => d.isDefault)!.id, lines: [{ materialId: m.id, quantity: 1 }] });
  }

  for (const url of ['/staff', '/users', '/customers', '/contacts', '/elevators', '/faults', '/quotes', '/quotes/tracking', '/maintenance', '/stock/materials', '/stock/purchase-orders']) {
    await page.goto(url);
    await expect.poll(async () => (await wrongRows(page)).count, { message: `${url}: satırlar gelmedi` }).toBeGreaterThan(1);
    expect((await wrongRows(page)).wrong, url).toEqual([]);
  }

  // Gerçek tıklama: adın üstüne değil, Rol hücresine (telefon hücresi aramayı açar).
  await page.goto('/staff');
  const row = page.getByTestId('staff-table').getByRole('row').filter({ hasText: `SatırA${tag}` });
  const cell = row.getByTestId('staff-last-login');
  await cell.scrollIntoViewIfNeeded();
  const box = (await cell.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page).toHaveURL(new RegExp(`/staff/${techs[0]!.id}`));
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(`SatırA${tag}`) })).toBeVisible();
});
