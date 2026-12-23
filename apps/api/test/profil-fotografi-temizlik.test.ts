import type { INestApplication } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StaffScanService } from '../src/staff/staff-scan.service.js';
import { UserPhotoService } from '../src/users/user-photo.service.js';
import { client, createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * 23.12.2026 (docs/01 "Profil fotoğrafı"): kullanılmayan fotoğraf dosyası diskte bırakılmaz. Değiştirince/kaldırınca
 * eski dosya hemen, hesap silinince hemen, arşivlenen (işten ayrılan) kişinin fotoğrafı 30 gün sonra gece taramasıyla silinir.
 */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PASS = 'Sakin12345';
const DAY = 86_400_000;

let app: INestApplication;
let owner: Client;
let db: pg.Client;
beforeAll(async () => {
  app = await startApp();
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const H = (c: Client) => ({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' });
const upload = (c: Client, buf = JPEG, contentType = 'image/jpeg') => c.agent.post('/api/v1/me/photo').set(H(c)).attach('file', buf, { filename: 'f.jpg', contentType });

/** Kişinin şu anki fotoğraf dosyası: kimlik, diskteki yol, silindi işareti. */
async function photoOf(userId: string) {
  const r = await db.query(`SELECT f.id, f.storage_key, f.removed_at FROM app_user u JOIN stored_file f ON f.id = u.photo_file_id WHERE u.id = $1`, [userId]);
  const row = r.rows[0] as { id: string; storage_key: string; removed_at: Date | null };
  return { id: row.id, path: resolve(process.env.STORAGE_DIR!, row.storage_key) };
}
const fileRow = async (id: string) => (await db.query(`SELECT removed_at FROM stored_file WHERE id = $1`, [id])).rows[0] as { removed_at: Date | null } | undefined;
const photoFileId = async (userId: string) => ((await db.query(`SELECT photo_file_id FROM app_user WHERE id = $1`, [userId])).rows[0] as { photo_file_id: string | null }).photo_file_id;

describe('Profil fotoğrafı dosya temizliği', () => {
  it('fotoğraf değiştirilince ve kaldırılınca eski dosya diskten silinir; kayıt satırı kalır', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 620 00 01');
    expect((await upload(tech.client)).status).toBe(201);
    const first = await photoOf(tech.id);
    expect(existsSync(first.path)).toBe(true);

    expect((await upload(tech.client, PNG, 'image/png')).status).toBe(201);
    const second = await photoOf(tech.id);
    expect(existsSync(first.path)).toBe(false);
    expect((await fileRow(first.id))?.removed_at).toBeTruthy();
    expect(existsSync(second.path)).toBe(true);

    expect((await tech.client.del('/me/photo')).status).toBe(200);
    expect(existsSync(second.path)).toBe(false);
    expect((await fileRow(second.id))?.removed_at).toBeTruthy();
  });

  it('müşteri tarafı kişi hesabını silince fotoğraf hemen silinir ve alan boşalır', async () => {
    const cust = (await owner.post('/customers', { name: 'Site Foto' })).body;
    const b = (await owner.post('/buildings', { customerId: cust.id, name: 'A Blok' })).body;
    const inv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'resident' });
    await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Ayşe', lastName: 'Sakin', phone: '0532 620 00 05', password: PASS, kvkk: true });
    const list = await owner.get('/customer-users?q=6200005');
    await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
    const c = client(app);
    await c.post('/auth/login', { phone: '0532 620 00 05', password: PASS });
    expect((await upload(c)).status).toBe(201);
    const id = list.body[0].id as string;
    const p = await photoOf(id);
    expect(existsSync(p.path)).toBe(true);

    expect((await c.post('/me/delete-account', { password: PASS })).body.mode).toBe('ANONYMIZE');
    expect(await photoFileId(id)).toBeNull();
    expect(existsSync(p.path)).toBe(false);
  });

  it('işten ayrılan personelin fotoğrafı 30 gün kalır, sonra gece taramasıyla silinir; işlem geçmişine yazılır', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 620 00 02');
    const active = await createStaff(app, owner, 'Teknisyen', '0533 620 00 03');
    await upload(tech.client);
    await upload(active.client);
    const p = await photoOf(tech.id);
    const keep = await photoOf(active.id);
    expect((await owner.post(`/users/${tech.id}/archive`, {})).status).toBe(201);
    const photos = app.get(UserPhotoService);
    const tenant = ((await db.query(`SELECT tenant_id FROM app_user WHERE id = $1`, [tech.id])).rows[0] as { tenant_id: string }).tenant_id;

    // 29. gün: arşivdeki kişinin fotoğrafı yerinde (geri alınırsa kaybolmasın).
    await photos.purge(tenant, new Date(Date.now() + 29 * DAY));
    expect(await photoFileId(tech.id)).toBe(p.id);
    expect(existsSync(p.path)).toBe(true);

    // 31. gün: personel taraması (gece) siler; çalışan personelinkine dokunulmaz.
    const night = new Date(Date.now() + 31 * DAY);
    night.setUTCHours(0, 30, 0, 0); // İstanbul 03.30
    const r = await app.get(StaffScanService).scan(night);
    expect(r.photosPurged).toBeGreaterThanOrEqual(1);
    expect(await photoFileId(tech.id)).toBeNull();
    expect(existsSync(p.path)).toBe(false);
    expect(await photoFileId(active.id)).toBe(keep.id);
    expect(existsSync(keep.path)).toBe(true);

    const audit = (await owner.get('/audit-logs?entityType=user')).body.items as { action: string; entityId: string }[];
    expect(audit.some((a) => a.action === 'user.photo_purge' && a.entityId === tech.id)).toBe(true);

    // Tekrar çalışmak bir şey değiştirmez.
    expect(await photos.purge(tenant, night)).toBe(0);
  });

  it('bu değişiklikten önce değiştirilmiş (sahipsiz) eski fotoğraf dosyaları gece taramasında silinir', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 620 00 04');
    await upload(tech.client);
    const old = await photoOf(tech.id);
    // Eski davranış: alan boşaltılmış ama dosya diskte ve işaretsiz kalmış.
    await db.query(`UPDATE app_user SET photo_file_id = NULL WHERE id = $1`, [tech.id]);
    const tenant = ((await db.query(`SELECT tenant_id FROM app_user WHERE id = $1`, [tech.id])).rows[0] as { tenant_id: string }).tenant_id;
    // Yeni yüklenen (bir saatten genç) dosyaya dokunulmaz.
    expect(await app.get(UserPhotoService).purge(tenant, new Date())).toBe(0);
    expect(existsSync(old.path)).toBe(true);
    expect(await app.get(UserPhotoService).purge(tenant, new Date(Date.now() + 2 * 3_600_000))).toBe(1);
    expect(existsSync(old.path)).toBe(false);
    expect((await fileRow(old.id))?.removed_at).toBeTruthy();
  });
});
