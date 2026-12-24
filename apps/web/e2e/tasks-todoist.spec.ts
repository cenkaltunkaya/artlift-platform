import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';
import { cleanupTasks, openTasks, seedTasks } from './tasks-todoist-flow';

const SHOTS = process.env.SHOTS_DIR;

test.afterEach(async ({ page }) => {
  await cleanupTasks(page);
});

test('görevler: büyük saat, öncelik sırası, çentik + geri al, ertele, alt görev, sürükle-bırak, sil, arşiv', async ({ page }) => {
  await loginOwner(page);
  const tag = `E2E${Date.now().toString().slice(-5)}`;
  const s = await seedTasks(page, tag);
  await openTasks(page);
  const row = (title: string) => page.getByTestId('task-row').filter({ hasText: title });

  // Gecikenler en üstte; bugün grubunda Çok acil, Önemli'den önce.
  await expect(page.getByTestId('task-group-OVERDUE')).toContainText(`${tag} Yönetici ile görüş`);
  const titles = await page.getByTestId('task-row').allInnerTexts();
  const iA = titles.findIndex((x) => x.includes(`${tag} Buton siparişi`));
  const iB = titles.findIndex((x) => x.includes(`${tag} Kapı kontağı`));
  expect(iA).toBeLessThan(iB);
  await expect(row(`${tag} Buton siparişi`)).toHaveAttribute('data-priority', 'VERY_URGENT');
  await expect(row(`${tag} Buton siparişi`)).toContainText('Çok acil');
  await expect(row(`${tag} Buton siparişi`).getByTestId('task-time')).toContainText(/\d\d:\d\d/);
  await expect(row(`${tag} Buton siparişi`).getByTestId('task-subtask-count')).toHaveText('0/1');
  // Tarihsizde sağda saat yok; saatsiz görevde yalnız gün yazar.
  await expect(row(`${tag} Halat ölçüsü sor`).getByTestId('task-time')).toHaveCount(0);
  await expect(row(`${tag} Muayene evrakını`).getByTestId('task-time')).toHaveText(/^Yarın$/i);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/masaustu-1-liste.png`, fullPage: true });

  // Ayrıntı penceresi + alt görev ekle.
  await row(`${tag} Buton siparişi`).getByTestId('task-open').click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByTestId('task-detail')).toContainText('Ametal Asansör');
  await dlg.getByTestId('subtask-input').fill('Sipariş geç');
  await dlg.getByRole('button', { name: 'Alt görev ekle' }).click();
  await expect(dlg.getByTestId('subtask-row')).toHaveCount(2);
  await dlg.getByRole('checkbox', { name: 'Tamamla: Fiyat al' }).click();
  await expect(dlg.getByRole('checkbox', { name: 'Geri aç: Fiyat al' })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/masaustu-2-ayrinti.png` });
  await page.keyboard.press('Escape');
  await expect(row(`${tag} Buton siparişi`).getByTestId('task-subtask-count')).toHaveText('1/2');

  // Sürükle-bırak: "Kapı kontağı" → "Buton siparişi" altına.
  await row(`${tag} Kapı kontağı`).dragTo(row(`${tag} Buton siparişi`));
  await expect(page.getByText(/alt görevi oldu/)).toBeVisible();
  await expect(row(`${tag} Kapı kontağı`)).toHaveCount(0);
  await expect(row(`${tag} Buton siparişi`).getByTestId('task-subtask-count')).toHaveText('1/3');

  // Çentik + Geri al.
  await row(`${tag} Muayene evrakını`).getByTestId('task-check').click();
  await expect(row(`${tag} Muayene evrakını`)).toHaveCount(0);
  await page.locator('[data-sonner-toast]').filter({ hasText: 'Tamamlandı' }).getByRole('button', { name: 'Geri al' }).click();
  await expect(row(`${tag} Muayene evrakını`)).toHaveCount(1);

  // Üç nokta → Ertele (Yarın 09:00): geciken grubundan çıkar.
  await row(`${tag} Yönetici ile görüş`).getByTestId('task-menu').click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/masaustu-3-menu.png` });
  await page.getByRole('menuitem', { name: 'Yarın 09:00' }).click();
  await expect(page.getByTestId('task-group-TOMORROW')).toContainText(`${tag} Yönetici ile görüş`);

  // Sil → listeden kalkar, Silinenler'de görünür.
  await row(`${tag} Halat ölçüsü sor`).getByTestId('task-menu').click();
  await page.getByRole('menuitem', { name: 'Sil' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sil' }).click();
  await expect(row(`${tag} Halat ölçüsü sor`)).toHaveCount(0);
  const del = await (await page.request.get('/api/v1/deleted-records?type=task', { headers: { 'x-requested-with': 'artlift' } })).json();
  expect(del.items.map((x: { id: string }) => x.id)).toContain(s.e.id);

  // Hızlı ekleme (tarihsiz, bana).
  await page.getByTestId('task-quick-add').fill(`${tag} Hızlı not`);
  await page.getByTestId('task-quick-add').press('Enter');
  await expect(page.getByTestId('task-group-NO_DATE')).toContainText(`${tag} Hızlı not`);

  // Tamamlananlar arşivi: tamamla, arşivde ara, çentikle geri aç.
  await row(`${tag} Hızlı not`).getByTestId('task-check').click();
  await expect(row(`${tag} Hızlı not`)).toHaveCount(0);
  await page.getByRole('button', { name: 'Tamamlanan', exact: true }).click();
  await page.getByLabel('Tamamlananlarda ara').fill(`${tag} Hızlı`);
  await expect(page.getByTestId('task-row')).toHaveCount(1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/masaustu-4-tamamlananlar.png` });
  await page.getByTestId('task-check').click();
  await expect(page.getByTestId('task-row')).toHaveCount(0);
});
