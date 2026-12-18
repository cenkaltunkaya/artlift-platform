import { expect, test } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

/**
 * 33. tur (kullanıcı denemesi): yeni arızada "bu asansörde açık arıza var" uyarısı; "Kime atansın?" penceresinde
 * önerilen (asansörün teknisyeni), sahadaki personel üstte, ofis personeli kapalı bölümde, isimle arama.
 */
const H = { 'x-requested-with': 'artlift' };

test('açık arıza uyarısı ve önerili atama penceresi', async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  await loginOwner(page);
  const post = async (url: string, data: object) => {
    const r = await page.request.post(url, { headers: H, data });
    expect(r.status(), `${url}: ${await r.text()}`).toBe(201);
    return r.json();
  };
  const roles = (await (await page.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  const tech = await post('/api/v1/users', { firstName: 'Atanan', lastName: `Usta${tag}`, phone: randomPhone(), roleAssignments: [{ roleId: role('Teknisyen') }] });
  await post('/api/v1/users', { firstName: 'Ofisci', lastName: `Kisi${tag}`, phone: randomPhone(), roleAssignments: [{ roleId: role('Ofis Personeli') }] });
  const techId = tech.user?.id ?? tech.id;
  const c = await post('/api/v1/customers', { name: `E2E Atama Sitesi ${tag}` });
  const b = await post('/api/v1/buildings', { customerId: c.id, name: `E2E Atama Blok ${tag}` });
  const e = await post('/api/v1/elevators', { buildingId: b.id, name: 'Yolcu', faultTechnicianId: techId });
  const f = await post('/api/v1/faults', { elevatorId: e.id, description: `E2E kapı kapanmıyor ${tag}` });

  // Yeni arıza: aynı asansör seçilince açık arıza uyarısı ve var olana bağlantı.
  await page.goto(`/faults/new?elevator=${e.id}`);
  const warn = page.getByTestId('open-fault-warning');
  await expect(warn.getByText('Bu asansörde açık bir arıza var')).toBeVisible();
  await expect(warn.getByRole('link', { name: new RegExp(`E2E kapı kapanmıyor ${tag}`) })).toHaveAttribute('href', `/faults/${f.id}`);

  // Arıza ayrıntısı: atama penceresi.
  await page.goto(`/faults/${f.id}`);
  await page.getByRole('button', { name: 'Teknisyene ata' }).click();
  const dlg = page.getByRole('dialog');
  const suggested = dlg.locator('section[aria-labelledby="assign-suggested"]');
  await expect(suggested.getByRole('button', { name: new RegExp(`Atanan Usta${tag}`) })).toBeVisible();
  await expect(suggested.getByText('Asansörün arıza teknisyeni')).toBeVisible();
  // Ofis personeli aramasız listede görünmez; isimle aranınca bulunur.
  await expect(dlg.getByRole('button', { name: new RegExp(`Ofisci Kisi${tag}`) })).toHaveCount(0);
  await expect(dlg.getByRole('button', { name: /Ofis ve diğer personeli göster/ })).toBeVisible();
  await dlg.getByLabel('İsimle ara').fill(`Kisi${tag}`);
  await expect(dlg.getByRole('button', { name: new RegExp(`Ofisci Kisi${tag}`) })).toBeVisible();
  await expect(dlg.getByRole('button', { name: new RegExp(`Atanan Usta${tag}`) })).toHaveCount(0);
  await dlg.getByLabel('İsimle ara').fill('');
  await suggested.getByRole('button', { name: new RegExp(`Atanan Usta${tag}`) }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole('button', { name: 'Başkasına devret' })).toBeVisible();
  const after = await (await page.request.get(`/api/v1/faults/${f.id}`, { headers: H })).json();
  expect(after.assignee?.id).toBe(techId);
});
