import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

/** 26.12.2026 (Cenk): ana sayfada Mesai takip; başlatmayan personel en üstte. Saat testten bağımsız olsun diye yanıt sabittir. */
const person = (id: number, firstName: string, lastName: string, x: object) => ({
  user: { id: `00000000-0000-7000-8000-00000000000${id}`, firstName, lastName }, phone: '+905330000001', state: 'WORKING', startedAt: null, endedAt: null, late: false, ...x,
});

test('mesai takip: nokta, saat, başlatmayan en üstteki uyarıda; herkes başlatınca uyarı kalkar', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await loginOwner(page);
  let items = [
    person(1, 'Vedat', 'Örnek', { state: 'NOT_STARTED', late: true }),
    person(2, 'Nihat', 'Örnek', { startedAt: '2026-12-25T05:52:00Z' }),
    person(3, 'Onur', 'Örnek', { state: 'DONE', startedAt: '2026-12-25T06:00:00Z', endedAt: '2026-12-25T16:04:00Z' }),
    person(4, 'Ayşe', 'Örnek', { state: 'LEAVE' }),
  ];
  await page.route('**/api/v1/attendance/board', (r) => r.fulfill({ json: { date: '2026-12-25', items } }));
  await page.goto('/');
  const card = page.getByTestId('home-attendance');
  const rows = card.getByRole('listitem');
  await expect(rows).toHaveCount(4);
  await expect(card).toContainText('1 / 4 mesaide');
  await expect(rows.nth(0)).toContainText('Başlatmadı');
  await expect(rows.nth(1)).toContainText('08:52');
  await expect(rows.nth(2)).toContainText('09:00 – 19:04');
  await expect(rows.nth(3)).toContainText('İzinli');
  const colors = await rows.evaluateAll((els) => els.map((e) => getComputedStyle(e.querySelector('span[aria-hidden]')!).backgroundColor));
  expect(new Set(colors).size).toBe(3);
  await expect(card.getByRole('link', { name: 'Vedat Örnek ara' })).toHaveAttribute('href', 'tel:+905330000001');
  await expect(card.getByRole('link', { name: / ara$/ })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  // Uyarı Önemli işler kartının içinde; dokununca kişinin satırı görünür.
  const late = page.getByTestId('attention-card').getByTestId('late-staff');
  await expect(late).toContainText('Mesaisini başlatmadı: Vedat Örnek');
  await late.click();
  await expect(rows.nth(0)).toBeInViewport();

  // Başlığa dokununca kapanır, seçim hatırlanır; uyarıya dokununca kart kendiliğinden açılır (Cenk 26.12).
  const head = card.getByRole('button', { name: /Mesai takip/ });
  await head.click();
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  await expect(rows.nth(0)).toBeHidden();
  await expect(card).toContainText('1 / 4 mesaide');
  await page.reload();
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  await expect(rows.nth(0)).toBeHidden();
  await late.click();
  await expect(head).toHaveAttribute('aria-expanded', 'true');
  await expect(rows.nth(0)).toBeInViewport();

  items = items.map((i) => ({ ...i, state: 'WORKING', startedAt: '2026-12-25T06:20:00Z', endedAt: null, late: false }));
  await page.reload();
  await expect(card).toContainText('4 / 4 mesaide');
  await expect(page.getByTestId('late-staff')).toHaveCount(0);
});

test('mesai takip: sunucunun gerçek yanıtı kartta listelenir', async ({ page }) => {
  await loginOwner(page);
  const board = (await (await page.request.get('/api/v1/attendance/board')).json()) as { items: unknown[] };
  await page.goto('/');
  await expect(page.getByTestId('home-attendance').getByRole('listitem')).toHaveCount(board.items.length);
});
