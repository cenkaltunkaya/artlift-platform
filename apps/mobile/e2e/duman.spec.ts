import { expect, test, type Page } from '@playwright/test';
import { buildWorld, STRONG, type World } from './dunya';

/**
 * test-07 — uygulamanın ana akışları gerçek ekran ve gerçek API ile: giriş, bugünkü işler, kodla asansör, bakım formu,
 * çekimsiz arıza, iş emri (çekimsiz) ve müşteri tarafı. Hangi kabul maddesini sınadığı docs/04'te yazılıdır.
 */
let w: World;
test.beforeAll(async ({ baseURL }) => {
  w = await buildWorld(baseURL!);
});
test.afterAll(async () => {
  await w?.owner.dispose();
  await w?.tech.dispose();
});

const shot = (page: Page, name: string) => (process.env.E2E_SHOTS ? page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png`, fullPage: true }) : null);
const id = (page: Page, testId: string) => page.getByTestId(testId).filter({ visible: true });

async function login(page: Page, phone: string, home: string) {
  await page.goto('/');
  await id(page, 'phone').fill(phone);
  await id(page, 'password').fill(STRONG);
  await id(page, 'login-submit').click();
  await expect(id(page, home)).toBeVisible();
}

test('giriş: yanlış şifre uyarır, doğru şifre bugünkü işleri açar', async ({ page }) => {
  await page.goto('/');
  await id(page, 'phone').fill(w.techPhone);
  await id(page, 'password').fill('YanlisSifre1');
  await id(page, 'login-submit').click();
  await expect(page.getByText(/şifre hatalı|hatalı/i).first()).toBeVisible();
  await id(page, 'password').fill(STRONG);
  await id(page, 'login-submit').click();
  await expect(id(page, 'field-today')).toBeVisible();
  await expect(id(page, `maintenance-${w.elevator.code}`)).toBeVisible();
  // marka-10: web ile aynı yazı tipi gerçekten yüklenmiş.
  expect(await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family).join())).toContain('IBMPlexSans-Regular');
  await shot(page, 'bugun');
});

test('bakım: kodla açılan asansörden bakım formu; asansörde olmayan bölümler "yok" kalır ve sunucuya öyle gider', async ({ page }) => {
  await login(page, w.techPhone, 'field-today');
  await id(page, `maintenance-${w.elevator.code}`).click();
  await id(page, 'start-maintenance-go').click();
  await expect(id(page, 'complete-bar')).toBeVisible();
  await expect(id(page, 'checkgroup-hyd')).toContainText('Bu asansörde yok');
  await id(page, 'rest-ok').click();
  await expect(id(page, 'checkgroup-hyd')).toContainText('Bu asansörde yok');
  // İmza alanı: iki çizgi.
  for (const dy of [40, 90]) {
    // İlk çizgiden sonra sayfa kayabiliyor; kutu her çizgide yeniden ölçülür.
    await id(page, 'signature-pad').scrollIntoViewIfNeeded();
    const box = (await id(page, 'signature-pad').boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + dy);
    await page.mouse.down();
    for (let i = 1; i <= 60; i++) await page.mouse.move(box.x + 20 + i * 4, box.y + dy + 20 * Math.sin(i / 5));
    await page.mouse.up();
  }
  await id(page, 'signer-name').fill('Ceren Yılmaz');
  await id(page, 'manager-informed').click();
  await shot(page, 'bakim');
  await id(page, 'complete-maintenance').click();
  await expect(id(page, 'maintenance-done')).toBeVisible();
  const mine = async () => (await w.owner.get(`/maintenance?period=${new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 7)}`)).items.find((m: { elevator: { id: string } }) => m.elevator.id === w.elevator.id);
  await expect.poll(async () => (await mine()).status).toBe('COMPLETED');
  const m = await w.owner.get(`/maintenance/${(await mine()).id}`);
  const answers = Object.entries(m.answers as Record<string, string>);
  expect(answers.filter(([k]) => k.startsWith('hyd')).map(([, v]) => v)).toEqual(m.checklist.find((g: { id: string }) => g.id === 'hyd').items.map(() => 'NA'));
  expect(answers.filter(([k]) => k.startsWith('pit')).every(([, v]) => v === 'OK')).toBe(true);
});

test('çekim yokken arıza açılır, telefonda bekler; çekim gelince bir kez gönderilir', async ({ page, context }) => {
  await login(page, w.techPhone, 'field-today');
  await id(page, 'today-new-fault').click();
  // Tarayıcı çıktısında ekran dosyası ilk açılışta iner (telefonda uygulamanın içindedir): çekim ekran açılınca kesilir.
  await expect(id(page, 'new-fault-screen')).toBeVisible();
  await context.setOffline(true);
  await id(page, 'new-fault-search').fill(w.elevator.code);
  await id(page, `new-fault-pick-${w.elevator.code}`).click();
  await id(page, 'new-fault-description').fill('Kapı kapanmıyor');
  await id(page, 'new-fault-save').click();
  await expect(id(page, 'new-fault-queued')).toBeVisible();
  await shot(page, 'ariza-cekimsiz');
  await context.setOffline(false);
  const count = async () => (await w.owner.get('/faults?limit=100')).items.filter((f: { elevator: { id: string } }) => f.elevator.id === w.elevator.id).length;
  await expect.poll(count, { timeout: 45_000 }).toBe(1);
  await page.waitForTimeout(1500);
  expect(await count()).toBe(1);
});

test('iş emri: çekimsiz müşteri işi, muayene cevabı, malzeme ve ek iş kaydedilir; çekim gelince birer kez gider', async ({ page, context }) => {
  await login(page, w.techPhone, 'field-today');
  await page.goto(`/field/work-orders/${w.workOrderId}`);
  await expect(id(page, 'work-order-screen')).toBeVisible();
  await expect(id(page, 'wo-inspection')).toBeVisible();
  await context.setOffline(true);
  await id(page, 'wo-task-PENDING').first().click();
  await expect(id(page, 'wo-task-DONE').first()).toBeVisible();
  const first = page.locator('[data-testid^="wo-inspection-"][data-testid$="-NOT_OK"]').filter({ visible: true }).first();
  await first.click();
  await id(page, 'wo-inspection-save').click();
  await expect(id(page, 'wo-inspection')).toContainText('1 uygun değil');
  await id(page, 'wo-parts-search').fill('Kablo');
  await page.getByRole('button', { name: /Kablo/ }).last().click();
  await id(page, 'wo-usage-save').click();
  await id(page, 'wo-extra-text').fill('Kuyu aydınlatması eksik');
  await id(page, 'wo-extra-send').click();
  await expect(id(page, 'wo-extra-text')).toHaveValue('');
  await shot(page, 'is-emri-cekimsiz');
  await context.setOffline(false);
  const kinds = async () => (await w.owner.get(`/work-orders/${w.workOrderId}`)).entries.map((e: { kind: string }) => e.kind).filter((k: string) => ['CUSTOMER_TASK', 'INSPECTION', 'USAGE', 'EXTRA_WORK'].includes(k)).sort();
  await expect.poll(kinds, { timeout: 45_000 }).toEqual(['CUSTOMER_TASK', 'EXTRA_WORK', 'INSPECTION', 'USAGE']);
  await expect(id(page, 'wo-entries')).toContainText('Kuyu aydınlatması eksik');
  await shot(page, 'is-emri');
});

test('müşteri: kayıt onayı ve teklif PDF adresi uygulamada', async ({ page }) => {
  await login(page, w.managerPhone, 'portal-home');
  await id(page, 'portal-approvals-link').click();
  await expect(id(page, 'portal-approval')).toContainText('Portal Sakin');
  await shot(page, 'kayit-onayi');
  await id(page, 'portal-approval-approve').click();
  await expect(id(page, 'portal-approvals-message')).toBeVisible();
  await expect(id(page, 'portal-approval')).toHaveCount(0);
  await page.goto(`/portal/quotes/${w.quoteId}`);
  await expect(id(page, 'portal-quote')).toContainText('Kapı motoru');
  await shot(page, 'teklif');
  const link = page.waitForResponse((r) => r.url().endsWith('/pdf-link'));
  await id(page, 'portal-quote-pdf').click();
  const { path } = (await (await link).json()) as { path: string };
  const pdf = await page.request.get(`/api/v1${path}`);
  expect(pdf.headers()['content-type']).toBe('application/pdf');
});
