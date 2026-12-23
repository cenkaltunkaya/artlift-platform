import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { FaultService } from '../src/faults/fault.service.js';
import { client, createStaff, loginAs, OWNER, resetData, sms, startApp, type Client } from './helpers.js';

/**
 * Ar-Ge tur 6 kalanları (23.12.2026, docs/01 "Ar-Ge tur 6 kalanları"): "Yolcular kurtarıldı", QR okunmuyorsa ofisten izin,
 * kural retlerinin ofise düşmemesi. (Onaylı parçaların saha paketinde gelmesi part-request.test.ts'te.)
 */

const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const PASS = 'Portal2026x';

let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  sms(app).outbox.length = 0;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}

const audits = (action: string, entityId: string) => sql(`SELECT user_id, after FROM audit_log WHERE action = $1 AND entity_id = $2 ORDER BY created_at`, [action, entityId]);

async function notes(c: Client, type: string) {
  return ((await c.get('/notifications')).body.items as { type: string; data: Record<string, unknown> }[]).filter((n) => n.type === type);
}

async function portalUser(scopeId: string, roleKey: string, phone: string) {
  const inv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId, roleKey });
  if (inv.status !== 201) throw new Error(JSON.stringify(inv.body));
  const r = await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Portal', lastName: roleKey, phone, password: PASS, kvkk: true });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
  await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
  const c = client(app);
  await c.post('/auth/login', { phone, password: PASS });
  return c;
}

async function setup() {
  const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör' })).body;
  const e2 = (await owner.post('/elevators', { buildingId: b.id, name: 'B Asansör' })).body;
  return { t1, t2, office, c, b, e, e2 };
}

describe('Mahsur arıza: Yolcular kurtarıldı', () => {
  it('atanan teknisyen işaretler; ilk an korunur, ofis ayrıntıda ve zaman çizelgesinde görür, işlem geçmişi, ofise bildirim, SMS yok', async () => {
    const s = await setup();
    const f = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kabinde 2 kişi', trapped: true, reporterName: 'Ceren', assigneeId: s.t1.id })).body;
    await s.t1.client.post('/faults/arrive', { faultId: f.id, method: 'QR', code: s.e.code, location: HERE });
    const smsBefore = sms(app).outbox.length;
    await sql(`UPDATE fault SET created_at = now() - interval '10 minutes' WHERE id = $1`, [f.id]);

    const at = new Date(Date.now() - 60_000).toISOString();
    const r = await s.t1.client.post(`/faults/${f.id}/rescued`, { at });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.rescuedAt).toBe(at);
    // Tekrar basış ilk anı korur
    expect((await s.t1.client.post(`/faults/${f.id}/rescued`, {})).body.rescuedAt).toBe(at);

    const d = (await s.office.client.get(`/faults/${f.id}`)).body;
    expect(d.rescuedAt).toBe(at);
    expect(d.rescuedBy).toMatchObject({ id: s.t1.id });
    const row = (await s.office.client.get('/faults?tab=open')).body.items.find((x: { id: string }) => x.id === f.id);
    expect(row.rescuedAt).toBe(at);
    const a = await audits('fault.rescued', f.id);
    expect(a).toHaveLength(1);
    expect(a[0].user_id).toBe(s.t1.id);
    const n = await notes(s.office.client, 'fault.rescued');
    expect(n).toHaveLength(1);
    expect(n[0]!.data).toMatchObject({ faultId: f.id, number: f.number });
    expect(sms(app).outbox.length).toBe(smsBefore);
    // Telefonun saha paketi de taşır
    const pkg = (await s.t1.client.get('/field/sync')).body;
    expect(pkg.faults.find((x: { id: string }) => x.id === f.id).rescuedAt).toBe(at);
  });

  it('gelecekteki ya da açılıştan önceki an sınıra çekilir', async () => {
    const s = await setup();
    const f = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Mahsur', trapped: true, reporterName: 'Ceren', assigneeId: s.t1.id })).body;
    const r = await s.t1.client.post(`/faults/${f.id}/rescued`, { at: new Date(Date.now() - 86_400_000).toISOString() });
    const [row] = await sql(`SELECT created_at FROM fault WHERE id = $1`, [f.id]);
    expect(new Date(r.body.rescuedAt).getTime()).toBe(new Date(row.created_at).getTime());
    const f2 = (await s.office.client.post('/faults', { elevatorId: s.e2.id, description: 'Mahsur', trapped: true, reporterName: 'Ceren', assigneeId: s.t1.id })).body;
    const r2 = await s.t1.client.post(`/faults/${f2.id}/rescued`, { at: new Date(Date.now() + 3_600_000).toISOString() });
    expect(new Date(r2.body.rescuedAt).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('yetki: başka teknisyen işaretleyemez (404), müşteri işaretleyemez (403); ofis işaretleyebilir; mahsur olmayan arızada 409', async () => {
    const s = await setup();
    const f = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Mahsur', trapped: true, reporterName: 'Ceren', assigneeId: s.t1.id })).body;
    expect((await s.t2.client.post(`/faults/${f.id}/rescued`, {})).status).toBe(404);
    const manager = await portalUser(s.b.id, 'building_manager', '0532 700 00 01');
    expect((await manager.post(`/faults/${f.id}/rescued`, {})).status).toBe(403);
    expect((await s.office.client.get(`/faults/${f.id}`)).body.rescuedAt).toBeNull();

    const normal = (await s.office.client.post('/faults', { elevatorId: s.e2.id, description: 'Ses var', reporterName: 'Ceren', assigneeId: s.t1.id })).body;
    const nt = await s.t1.client.post(`/faults/${normal.id}/rescued`, {});
    expect(nt.status).toBe(409);
    expect(nt.body.code).toBe('FAULT_NOT_TRAPPED');

    // Ofis (yolcuları itfaiye çıkardı) işaretler
    const o = await s.office.client.post(`/faults/${f.id}/rescued`, {});
    expect(o.status).toBe(201);
    expect((await s.office.client.get(`/faults/${f.id}`)).body.rescuedBy).toMatchObject({ id: s.office.id });
  });

  it('kurtarılınca mahsur tekrar uyarıları durur', async () => {
    const s = await setup();
    // Havuzdaki (üstlenilmemiş) mahsur arıza tekrar uyarı alır
    const f = (await owner.post('/faults', { elevatorId: s.e.id, description: 'Kabinde kişi var', trapped: true })).body;
    const svc = app.get(FaultService);
    expect(await svc.escalate(new Date(Date.now() + 6 * 60_000))).toBe(1);
    expect((await s.office.client.post(`/faults/${f.id}/rescued`, {})).status).toBe(201);
    expect(await svc.escalate(new Date(Date.now() + 20 * 60_000))).toBe(0);
    expect(await svc.escalate(new Date(Date.now() + 40 * 60_000))).toBe(0);
  });

  it('portal: bina yöneticisi zaman çizelgesi için kurtarma anını görür (kişi yok)', async () => {
    const s = await setup();
    const manager = await portalUser(s.b.id, 'building_manager', '0532 700 00 01');
    const f = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Mahsur', trapped: true, reporterName: 'Ceren', assigneeId: s.t1.id })).body;
    await s.t1.client.post(`/faults/${f.id}/rescued`, {});
    const pe = (await manager.get(`/portal/elevators/${s.e.id}`)).body;
    const pf = pe.faults.find((x: { id: string }) => x.id === f.id);
    expect(pf.rescuedAt).toBeTruthy();
    expect(pf).not.toHaveProperty('rescuedById');
    expect(pf).not.toHaveProperty('rescuedBy');
  });
});

describe('QR okunmuyor: ofisten izin', () => {
  it('teknisyen ister → ofis Onaylar\'dan onaylar → teknisyen bir kez QR\'sız başlatır; ikinci kez olmaz', async () => {
    const s = await setup();
    // QR zorunlu (varsayılan) ve teknisyende atlama yetkisi yok: kodla başlatma reddedilir
    const denied = await s.t1.client.post('/maintenance/start', { code: s.e.code, method: 'MANUAL', location: HERE });
    expect(denied.body.code).toBe('QR_REQUIRED');

    const req = await s.t1.client.post('/field/qr-permissions', { kind: 'MAINTENANCE', code: s.e.code, reason: 'DAMAGED', note: 'Etiket çizilmiş' });
    expect(req.status, JSON.stringify(req.body)).toBe(201);
    expect(req.body).toMatchObject({ status: 'PENDING', kind: 'MAINTENANCE', reason: 'DAMAGED', duplicate: false, elevator: { code: s.e.code } });
    // Aynı iş için bekleyen istek varken aynısı döner
    const dup = await s.t1.client.post('/field/qr-permissions', { kind: 'MAINTENANCE', code: s.e.code, reason: 'NO_LABEL' });
    expect(dup.body).toMatchObject({ id: req.body.id, duplicate: true });
    // Ofise bildirim ve Onaylar listesi
    const n = await notes(s.office.client, 'field.qr_permission_requested');
    expect(n).toHaveLength(1);
    const inbox = (await s.office.client.get('/field/qr-permissions?status=PENDING')).body;
    expect(inbox.count).toBe(1);
    expect(inbox.items[0]).toMatchObject({ id: req.body.id, user: { id: s.t1.id }, elevator: { code: s.e.code } });

    // Onaydan önce izinle başlatılamaz
    const early = await s.t1.client.post('/maintenance/start', { code: s.e.code, method: 'MANUAL', location: HERE, qrPermissionId: req.body.id });
    expect(early.body.code).toBe('QR_PERMISSION_INVALID');

    const ok = await s.office.client.post(`/field/qr-permissions/${req.body.id}/approve`, {});
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ status: 'APPROVED', usable: true, decidedBy: { id: s.office.id } });
    expect(await notes(s.t1.client, 'field.qr_permission_approved')).toHaveLength(1);
    // İkinci karar olmaz
    expect((await s.office.client.post(`/field/qr-permissions/${req.body.id}/reject`, {})).status).toBe(409);
    // Başka teknisyen bu izni kullanamaz
    const other = await s.t2.client.post('/maintenance/start', { code: s.e.code, method: 'MANUAL', location: HERE, qrPermissionId: req.body.id });
    expect(other.body.code).toBe('QR_PERMISSION_INVALID');
    // Başka asansörde kullanılamaz
    const wrong = await s.t1.client.post('/maintenance/start', { code: s.e2.code, method: 'MANUAL', location: HERE, qrPermissionId: req.body.id });
    expect(wrong.body.code).toBe('QR_PERMISSION_INVALID');

    const start = await s.t1.client.post('/maintenance/start', { code: s.e.code, method: 'MANUAL', location: HERE, qrPermissionId: req.body.id });
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    const m = (await s.office.client.get(`/maintenance/${start.body.id}`)).body;
    expect(m).toMatchObject({ startMethod: 'MANUAL', qrPermission: { id: req.body.id, reason: 'DAMAGED', decidedBy: { id: s.office.id } } });
    const mine = (await s.t1.client.get('/field/qr-permissions?mine=1&status=ALL')).body;
    expect(mine.items[0]).toMatchObject({ id: req.body.id, status: 'USED', usable: false });

    // Tek seferlik: (bakım geri alınıp) aynı izinle yeniden başlatılamaz
    await sql(`UPDATE maintenance SET status = 'PLANNED', performed_by_id = NULL WHERE id = $1`, [start.body.id]);
    const again = await s.t1.client.post('/maintenance/start', { code: s.e.code, method: 'MANUAL', location: HERE, qrPermissionId: req.body.id });
    expect(again.body.code).toBe('QR_PERMISSION_INVALID');
  });

  it('arızaya varış: izin o arıza için; ret de teknisyene bildirilir; süresi dolan izin kullanılamaz', async () => {
    const s = await setup();
    const f = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kapı', reporterName: 'Ceren', assigneeId: s.t1.id })).body;
    const r1 = (await s.t1.client.post('/field/qr-permissions', { kind: 'FAULT', faultId: f.id, reason: 'CAMERA' })).body;
    const rej = await s.office.client.post(`/field/qr-permissions/${r1.id}/reject`, { note: 'Ofisi arayın' });
    expect(rej.body).toMatchObject({ status: 'REJECTED', decisionNote: 'Ofisi arayın' });
    const dn = await notes(s.t1.client, 'field.qr_permission_rejected');
    expect(dn[0]!.data).toMatchObject({ approved: false, faultId: f.id });
    expect((await s.t1.client.post('/faults/arrive', { faultId: f.id, method: 'MANUAL', code: s.e.code, location: HERE, qrPermissionId: r1.id })).body.code).toBe('QR_PERMISSION_INVALID');

    // Reddedilince yeniden istenebilir; onaylı ama süresi dolmuş izin kullanılamaz
    const r2 = (await s.t1.client.post('/field/qr-permissions', { kind: 'FAULT', faultId: f.id, reason: 'CAMERA' })).body;
    expect(r2.id).not.toBe(r1.id);
    await s.office.client.post(`/field/qr-permissions/${r2.id}/approve`, {});
    await sql(`UPDATE qr_permission_request SET decided_at = now() - interval '13 hours' WHERE id = $1`, [r2.id]);
    expect((await s.t1.client.post('/faults/arrive', { faultId: f.id, method: 'MANUAL', code: s.e.code, location: HERE, qrPermissionId: r2.id })).body.code).toBe('QR_PERMISSION_INVALID');

    const r3 = (await s.t1.client.post('/field/qr-permissions', { kind: 'FAULT', faultId: f.id, reason: 'NO_LABEL' })).body;
    await s.office.client.post(`/field/qr-permissions/${r3.id}/approve`, {});
    const arrive = await s.t1.client.post('/faults/arrive', { faultId: f.id, method: 'MANUAL', code: s.e.code, location: HERE, qrPermissionId: r3.id });
    expect(arrive.status, JSON.stringify(arrive.body)).toBe(201);
    const d = (await s.office.client.get(`/faults/${f.id}`)).body;
    expect(d).toMatchObject({ status: 'IN_PROGRESS', startMethod: 'MANUAL', qrPermission: { id: r3.id, reason: 'NO_LABEL' } });
  });

  it('yetki: teknisyen onaylayamaz ve ofis listesini göremez (403); başkasının arızası için izin isteyemez (404); QR zorunlu değilse istek gerekmez', async () => {
    const s = await setup();
    const req = (await s.t1.client.post('/field/qr-permissions', { kind: 'MAINTENANCE', code: s.e.code, reason: 'NO_LABEL' })).body;
    expect((await s.t1.client.post(`/field/qr-permissions/${req.id}/approve`, {})).status).toBe(403);
    expect((await s.t2.client.post(`/field/qr-permissions/${req.id}/approve`, {})).status).toBe(403);
    expect((await s.t1.client.get('/field/qr-permissions?status=PENDING')).status).toBe(403);
    // Teknisyen kendi listesinde başkasınınkini görmez
    expect((await s.t2.client.get('/field/qr-permissions?mine=1')).body.count).toBe(0);
    const f = (await s.office.client.post('/faults', { elevatorId: s.e2.id, description: 'Kapı', reporterName: 'Ceren', assigneeId: s.t2.id })).body;
    expect((await s.t1.client.post('/field/qr-permissions', { kind: 'FAULT', faultId: f.id, reason: 'NO_LABEL' })).status).toBe(404);
    const manager = await portalUser(s.b.id, 'building_manager', '0532 700 00 01');
    expect((await manager.post('/field/qr-permissions', { kind: 'MAINTENANCE', code: s.e.code, reason: 'NO_LABEL' })).status).toBe(403);

    const cfg = (await owner.get('/settings/maintenance')).body;
    await owner.put('/settings/maintenance', { ...cfg, qrRequired: false });
    const nn = await s.t1.client.post('/field/qr-permissions', { kind: 'MAINTENANCE', code: s.e2.code, reason: 'NO_LABEL' });
    expect(nn.status).toBe(409);
    expect(nn.body.code).toBe('QR_PERMISSION_NOT_NEEDED');
  });
});

describe('Kural retleri ofise düşmez', () => {
  const post = (c: Client, body: Record<string, unknown>) =>
    c.agent
      .post('/api/v1/field/unprocessed')
      .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ clientId: randomUUID(), method: 'POST', payload: {}, errorStatus: 409, occurredAt: new Date().toISOString(), ...body }));

  it('form taşımayan işlemin kural reddi kapalı yazılır, ofis listesine ve bildirimine düşmez; form taşıyan kayıt düşer', async () => {
    const s = await setup();
    const f = (await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kapı', reporterName: 'Ceren', assigneeId: s.t1.id })).body;
    const rule = await post(s.t1.client, { action: 'FAULT_ARRIVE', path: '/faults/arrive', payload: { faultId: f.id, code: s.e.code }, errorCode: 'ANOTHER_FAULT_IN_PROGRESS' });
    expect(rule.status, JSON.stringify(rule.body)).toBe(201);
    expect(rule.body).toMatchObject({ status: 'CLOSED', resolutionNote: 'RULE_REJECTION', ruleRejection: true });
    expect((await s.office.client.get('/field/unprocessed?status=OPEN')).body.items).toHaveLength(0);
    expect(await notes(s.office.client, 'field.unprocessed_created')).toHaveLength(0);
    // Teknisyen kendi listesinde görür (kapalı)
    expect((await s.t1.client.get('/field/unprocessed?mine=1&status=ALL')).body.items[0]).toMatchObject({ status: 'CLOSED' });

    // Aynı kod form taşıyan kayıtta (arıza kapanışı) ofise düşer: veri kaybolmasın.
    const form = await post(s.t1.client, { action: 'FAULT_COMPLETE', path: `/faults/${f.id}/complete`, payload: { note: 'x' }, errorCode: 'FAULT_NOT_IN_PROGRESS' });
    expect(form.body.status).toBe('OPEN');
    // Bilinmeyen kod da ofise düşer
    const unknown = await post(s.t1.client, { action: 'OTHER', path: `/faults/${f.id}/depart`, errorCode: 'SOMETHING_ELSE' });
    expect(unknown.body.status).toBe('OPEN');
    expect((await s.office.client.get('/field/unprocessed?status=OPEN')).body.items).toHaveLength(2);
    expect(await notes(s.office.client, 'field.unprocessed_created')).toHaveLength(2);
  });
});
