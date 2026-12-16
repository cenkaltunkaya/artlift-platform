import { createHmac, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner, randomPhone } from './helpers';

const H = { 'x-requested-with': 'artlift' };
test.use({ actionTimeout: 15_000 });

const tagOf = () => `m${randomUUID().replace(/-/g, '').slice(0, 9)}`;

async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

/** API'nin ortam değişkeni: önce süreç ortamı (CI), yoksa yerel apps/api/.env. */
function apiEnv(name: string, fallback?: string): string {
  if (process.env[name]) return process.env[name]!;
  try {
    const line = readFileSync(fileURLToPath(new URL('../../api/.env', import.meta.url)), 'utf8')
      .split('\n')
      .find((l) => l.startsWith(`${name}=`));
    if (line) return line.slice(name.length + 1).trim();
  } catch {
    // yok
  }
  if (fallback) return fallback;
  throw new Error(`${name} bulunamadı`);
}

/**
 * Test hazırlığı için doğrudan veritabanı (yalnızca sağlayıcı hatası benzetimi ve firma kimliği için).
 * Tablo sahibi rol kullanılır; uygulama kodu bu yolu kullanmaz.
 */
function sql(query: string): string {
  const url = apiEnv('DATABASE_URL', 'postgresql://artlift:artlift@localhost:5432/artlift');
  return execFileSync('psql', [url, '-Atc', query], { encoding: 'utf8' }).trim();
}

/** Sunucudaki abonelikten çıkış anahtarının aynısı (firma + adres, HMAC). */
function unsubscribeToken(tenantId: string, email: string) {
  const e = Buffer.from(email.toLowerCase()).toString('base64url');
  const sig = createHmac('sha256', apiEnv('ENCRYPTION_KEY')).update(`unsub:${tenantId}:${email.toLowerCase()}`).digest('base64url').slice(0, 32);
  return `${e}.${sig}`;
}

async function staffPage(owner: Page, browser: Browser, roleName: string, firstName: string, lastName: string) {
  const roles = (await (await owner.request.get('/api/v1/roles', { headers: H })).json()) as { id: string; name: string }[];
  const role = roles.find((r) => r.name === roleName)!;
  const phone = randomPhone();
  const created = await mk(owner, '/api/v1/users', { firstName, lastName, phone, roleAssignments: [{ roleId: role.id }] });
  const ctx = await browser.newContext({ locale: 'tr-TR' });
  const p = await ctx.newPage();
  await p.goto('/login');
  await p.getByLabel('Telefon numarası').fill(phone);
  await p.getByLabel('Şifre', { exact: true }).fill(created.tempPassword);
  await p.getByRole('button', { name: 'Giriş yap' }).click();
  await p.waitForURL(/change-password/);
  await p.getByLabel('Mevcut şifre').fill(created.tempPassword);
  await p.getByLabel('Yeni şifre', { exact: true }).fill('Personel2026');
  await p.getByLabel('Yeni şifre (tekrar)').fill('Personel2026');
  await p.getByRole('button', { name: /Şifreyi kaydet/ }).click();
  await p.waitForURL((u) => !u.pathname.startsWith('/change-password'));
  return { page: p, ctx };
}

test('ödeme hatırlatması SMS olarak mesaj geçmişinde görünür; hatalı kayıt yeniden gönderilir', async ({ page }) => {
  test.setTimeout(150_000);
  const tag = tagOf();
  await loginOwner(page);
  const name = `E2E Mesaj Sitesi ${tag}`;
  const c = await mk(page, '/api/v1/customers', { name, phone: randomPhone(), smsEnabled: true });
  await mk(page, '/api/v1/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '1000', description: 'Bakım ücreti', reason: 'E2E deneme' });

  // Ofis cari bakiyelerinden hatırlatma gönderirken kanalı seçer (SMS varsayılan).
  await page.goto('/account');
  await page.getByLabel('Cari adı veya kodu ara').fill(tag);
  await page.getByRole('checkbox', { name: `${name} seç` }).check();
  await page.getByRole('button', { name: 'Ödeme hatırlatması gönder' }).click();
  const dlg = page.getByRole('dialog', { name: 'Hatırlatma nasıl gitsin?' });
  await expect(dlg.getByRole('checkbox', { name: /^SMS/ })).toBeChecked();
  await expect(dlg.getByRole('checkbox', { name: /^E-posta/ })).not.toBeChecked();
  await dlg.getByRole('button', { name: 'Hatırlatmayı gönder' }).click();
  await expect(page.getByRole('dialog', { name: '1 cariye hatırlatma gönderildi' })).toBeVisible();

  // Mesaj hatırlatmayla aynı işlemde giden kutusuna yazılır; işçi gönderir ya da sessiz saatte sabaha bekletir.
  let msgId = '';
  await expect
    .poll(
      async () => {
        const r = await (await page.request.get(`/api/v1/messages?customerId=${c.id}&channel=SMS`, { headers: H })).json();
        msgId = r.items[0]?.id ?? '';
        return r.items[0]?.status;
      },
      { timeout: 30_000 },
    )
    .toMatch(/^(QUEUED|SENT)$/);

  // Sağlayıcı hatası benzetimi: dört denemede de gidemedi.
  sql(`UPDATE message SET status = 'FAILED', attempts = 4, error = 'SERVICE_UNAVAILABLE' WHERE id = '${msgId}'`);

  await page.goto(`/messages?customerId=${c.id}&customerName=${encodeURIComponent(name)}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Mesaj geçmişi' })).toBeVisible();
  await expect(page.getByText(/Bu ay SMS/)).toBeVisible();
  const row = page.getByRole('link', { name: /Ödeme hatırlatması/ }).first();
  await expect(row).toContainText('Hata');
  await row.click();

  await expect(page.getByRole('heading', { level: 1, name: /Ödeme hatırlatması/ })).toBeVisible();
  await expect(page.getByText(/SERVICE_UNAVAILABLE/)).toBeVisible();
  // İlk basış onay ister, ikinci basış gönderir.
  await page.getByRole('button', { name: 'Yeniden gönder' }).click();
  await page.getByRole('button', { name: 'Eminim, gönder' }).click();
  await expect(page.getByText('Mesaj yeniden gönderilmek üzere sıraya alındı')).toBeVisible();
  await expect(page.getByRole('link', { name: 'İlk mesajı aç' })).toBeVisible();
  await expect
    .poll(
      async () => {
        await page.reload();
        return page.getByRole('heading', { level: 1 }).textContent();
      },
      { timeout: 30_000, intervals: [2000] },
    )
    .toMatch(/Gönderildi|Sessiz saat/);

  // Cari kartında son mesajlar.
  await page.goto(`/customers/${c.id}`);
  await expect(page.getByRole('heading', { name: 'Son mesajlar' })).toBeVisible();
});

test('mesaj metni: zorunlu bağlantı silinince kaydedilmez, düzeltilince kaydedilir', async ({ page }) => {
  test.setTimeout(90_000);
  await loginOwner(page);
  await page.goto('/settings/message-templates');
  await expect(page.getByRole('heading', { level: 1, name: 'Mesaj metinleri' })).toBeVisible();
  await page.getByLabel('Mesaj', { exact: true }).selectOption('QUOTE_SENT');
  await page.getByRole('radio', { name: 'SMS' }).click();
  await page.getByRole('radio', { name: 'Türkçe' }).click();
  const body = page.getByLabel('SMS metni');
  await expect(body).toHaveValue(/\{link\}/);

  await body.fill('{company}: {building} icin {number} numarali teklifimiz hazir.');
  await expect(page.getByText(/Bu değişken silinemez: \{link\}/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Kaydet' })).toBeDisabled();

  // Uzun metin: kaç SMS tuttuğu gösterilir.
  await body.fill(`{company}: {building} için {number} numaralı teklifimiz hazır. ${'Ayrıntılar için bağlantıya dokunun. '.repeat(3)}{link}`);
  await expect(page.getByText('Bu mesaj 2 SMS tutar. Kısaltırsanız maliyet düşer.')).toBeVisible();

  // Değişken düğmesi bağlantıyı imlecin yerine ekler.
  await body.fill('{company}: {building} teklifi hazır: ');
  await body.press('End');
  await page.getByRole('button', { name: 'Bağlantı ekle' }).click();
  await expect(body).toHaveValue('{company}: {building} teklifi hazır: {link}');
  await expect(page.getByText(/Bu değişken silinemez/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByText('Mesaj metni kaydedildi')).toBeVisible();
  await expect(page.getByText('Değiştirildi', { exact: true })).toBeVisible();

  // Sunucu da aynı kuralı uygular.
  const bad = await page.request.put('/api/v1/message-templates/QUOTE_SENT/SMS/tr', { headers: H, data: { body: 'Teklif hazır.' } });
  expect(bad.status()).toBe(422);
  expect((await bad.json()).code).toBe('TEMPLATE_INVALID');

  // Varsayılana dön (sonraki testler varsayılan metinle çalışsın).
  await page.getByRole('button', { name: 'Varsayılana dön' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Varsayılana dön' }).click();
  await expect(page.getByText('Varsayılan metne dönüldü')).toBeVisible();
  await expect(body).toHaveValue(/\{link\}/);
});

test('bildirim tercihleri: acil arızalar kilitli, ofis uyarıları kapatılıp açılabilir', async ({ page }) => {
  await loginOwner(page);
  await page.goto('/profile');
  await page.getByRole('link', { name: /Bildirim tercihlerim/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Bildirim tercihlerim' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bu cihazda anlık bildirim' })).toBeVisible();

  const urgent = page.getByRole('switch', { name: /Acil arızalar/ });
  await expect(urgent).toBeDisabled();
  await expect(urgent).toHaveAttribute('aria-checked', 'true');
  await expect(urgent).toContainText('Kapatılamaz');

  const office = page.getByRole('switch', { name: /Ofis uyarıları/ });
  await expect(office).toHaveAttribute('aria-checked', 'true');
  await office.click();
  await expect(office).toHaveAttribute('aria-checked', 'false');
  await page.reload();
  await expect(page.getByRole('switch', { name: /Ofis uyarıları/ })).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('switch', { name: /Ofis uyarıları/ }).click();
  await expect(page.getByRole('switch', { name: /Ofis uyarıları/ })).toHaveAttribute('aria-checked', 'true');

  // Sunucu acil kategoriyi kapatmaya izin vermez.
  const r = await page.request.put('/api/v1/me/notification-preferences', { headers: H, data: { items: [{ category: 'URGENT_FAULTS', channel: 'PUSH', enabled: false }] } });
  expect(r.status()).toBe(400);
  expect((await r.json()).code).toBe('PREFERENCE_LOCKED');
});

test('teknisyen mesaj geçmişini göremez; ana ekranda bildirimleri aç uyarısı görür', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const tag = tagOf();
  await loginOwner(page);
  const tech = await staffPage(page, browser, 'Teknisyen', 'Mesaj', `Tek${tag}`);
  const p = tech.page;
  await p.goto('/');
  await expect(p.getByRole('heading', { name: 'Acil arıza bildirimi kapalı' })).toBeVisible();
  // Tarayıcı izni "sorulmadı" ise düğme, "reddedildi" ise (CI'daki başsız Chromium) nasıl açılır bağlantısı çıkar.
  await expect(p.getByRole('button', { name: 'Bildirimleri aç' }).or(p.getByRole('link', { name: 'Nasıl açılır?' }))).toBeVisible();
  await expect(p.getByRole('link', { name: 'Mesaj geçmişi' })).toHaveCount(0);

  await p.goto('/messages');
  await expect(p.getByText('Bu sayfayı görme yetkiniz yok')).toBeVisible();
  const r = await p.request.get('/api/v1/messages', { headers: H });
  expect(r.status()).toBe(403);
  await tech.ctx.close();

  // Ofis personel listesinde kimin anlık bildirimi kapalı görünür.
  await page.goto('/users');
  await page.getByLabel('Ad veya telefon ile ara').fill(`Tek${tag}`);
  await expect(page.getByText('Anlık bildirim kapalı').first()).toBeAttached();
});

test('abonelikten çıkış sayfası çalışır ve cari kartında görünür', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const tag = tagOf();
  const email = `e2e-${tag}@example.com`;
  await loginOwner(page);
  const c = await mk(page, '/api/v1/customers', { name: `E2E Abonelik ${tag}`, email, emailEnabled: true });
  const tenantId = sql(`SELECT id FROM tenant WHERE slug = '${apiEnv('DEFAULT_TENANT_SLUG', 'artlift')}'`);

  // Oturumsuz kişi (e-postadaki bağlantı).
  const ctx = await browser.newContext({ locale: 'tr-TR' });
  const anon = await ctx.newPage();
  await anon.goto('/unsubscribe/gecersiz.anahtar');
  await expect(anon.getByRole('heading', { name: 'Bağlantı geçersiz' })).toBeVisible();

  await anon.goto(`/unsubscribe/${unsubscribeToken(tenantId, email)}`);
  await expect(anon.getByRole('heading', { name: 'E-posta bildirimleri' })).toBeVisible();
  await expect(anon.getByText('e2***@example.com')).toBeVisible();
  await anon.getByRole('button', { name: 'Bu e-postaları almak istemiyorum' }).click();
  await expect(anon.getByRole('heading', { name: 'Abonelikten çıktınız' })).toBeVisible();
  await ctx.close();

  // Ofis cari kartında uyarıyı görür ve engeli kaldırabilir.
  await page.goto(`/customers/${c.id}`);
  await expect(page.getByText('E-posta gönderilemiyor')).toBeVisible();
  await expect(page.getByText(/alıcı abonelikten çıktı/)).toBeVisible();
  await page.getByRole('button', { name: 'Engeli kaldır' }).click();
  await expect(page.getByText('Engel kaldırıldı')).toBeVisible();
  await expect(page.getByText('E-posta gönderilemiyor')).toHaveCount(0);
});

test('şifremi unuttum: e-posta seçeneği ve geçersiz sıfırlama bağlantısı', async ({ page }) => {
  await page.goto('/forgot-password');
  await page.getByLabel('Telefon numarası').fill(randomPhone());
  await page.getByRole('button', { name: 'E-postama bağlantı gönder' }).click();
  await expect(page.getByRole('heading', { name: 'E-postanızı kontrol edin' })).toBeVisible();

  await page.goto('/reset-password?token=gecersiz-bir-anahtar-0123456789');
  await expect(page.getByRole('heading', { name: 'Yeni şifre belirleyin' })).toBeVisible();
  await page.getByLabel('Yeni şifre', { exact: true }).fill('Artlift2026x');
  await page.getByLabel('Yeni şifre (tekrar)').fill('Artlift2026x');
  await page.getByRole('button', { name: 'Şifreyi yenile' }).click();
  await expect(page.getByRole('heading', { name: 'Bağlantı geçersiz' })).toBeVisible();
});
