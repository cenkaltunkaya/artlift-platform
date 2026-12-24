import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client, createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * 19.12.2026 — ilk işlemde konum kaydı (gereksinimler "İlk işlemde konum kaydı", mimari aynı başlık).
 * Konumsuz binada "Konum zorunlu" açıkken saha işlemi başlamaz; konum onaylı pencereyle (≤ 50 m) binaya yazılır.
 */
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 12 };
const PASS = 'Portal2026x';
const uuid = () => crypto.randomUUID();

let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

async function setup() {
  const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'B Blok' })).body;
  const e1 = (await owner.post('/elevators', { buildingId: b.id, name: 'B Asansör', maintenanceTechnicianId: t1.id })).body;
  const e2 = (await owner.post('/elevators', { buildingId: b.id, name: 'B Yük', maintenanceTechnicianId: t1.id })).body;
  return { t1, t2, office, c, b, e1, e2 };
}

const save = (c: Client, buildingId: string, body: object) => c.post(`/field/buildings/${buildingId}/location`, body);
const buildingOf = async (id: string) => (await owner.get(`/buildings/${id}`)).body as { latitude: number | null; longitude: number | null };
const auditActions = async (id: string) => ((await owner.get(`/audit-logs?entityType=building&entityId=${id}`)).body.items as { action: string; after: Record<string, unknown> }[]);

async function setKey(locationRequired: boolean) {
  const cfg = (await owner.get('/settings/maintenance')).body;
  expect((await owner.put('/settings/maintenance', { ...cfg, locationRequired })).status).toBe(200);
}

describe('İlk işlemde konum kaydı', () => {
  it('konumsuz binada zorunluyken bakım başlamaz; doğruluk > 50 m reddedilir; kaydedilince VERIFIED başlar; ikinci kayıt 409', async () => {
    const { t1, b, e1, e2 } = await setup();
    await t1.client.get('/maintenance/mine');

    // QR çözümleme "binanın konumu var mı" bilgisini verir (koordinat vermez).
    const scan = await t1.client.get(`/maintenance/scan/${e1.code}`);
    expect(scan.body.elevator.building).toEqual({ id: b.id, name: 'B Blok', hasLocation: false });
    const mId = scan.body.maintenance.id as string;

    const need = await t1.client.post('/maintenance/start', { code: e1.code, method: 'QR', location: HERE });
    expect(need.status).toBe(400);
    expect(need.body).toMatchObject({ code: 'BUILDING_LOCATION_REQUIRED', messageKey: 'errors.building_location_required', meta: { buildingId: b.id, buildingName: 'B Blok', ref: { type: 'maintenance', id: mId } } });
    expect((await buildingOf(b.id)).latitude).toBeNull();
    // Reddedilen başlatma bakımı başlatmaz.
    expect((await t1.client.get(`/maintenance/${mId}`)).body.status).toBe('PLANNED');

    // Doğruluk 50 m'den kötü (veya hiç yok): kaydedilmez.
    const bad = await save(t1.client, b.id, { ...HERE, accuracy: 80, ref: { type: 'maintenance', id: mId } });
    expect(bad.status).toBe(422);
    expect(bad.body).toMatchObject({ code: 'LOCATION_INACCURATE', meta: { accuracy: 80, max: 50 } });
    expect((await save(t1.client, b.id, { latitude: HERE.latitude, longitude: HERE.longitude, ref: { type: 'maintenance' } })).status).toBe(422);
    expect((await buildingOf(b.id)).latitude).toBeNull();

    // 50 m sınırı dahil.
    const ok = await save(t1.client, b.id, { ...HERE, accuracy: 50, ref: { type: 'maintenance', id: mId } });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ buildingId: b.id, latitude: HERE.latitude, longitude: HERE.longitude });
    const loc = await buildingOf(b.id);
    expect(loc.latitude).toBeCloseTo(HERE.latitude);
    expect(loc.longitude).toBeCloseTo(HERE.longitude);
    const audit = await auditActions(b.id);
    expect(audit.find((a) => a.action === 'building.location_set')?.after).toMatchObject({ accuracyM: 50, source: 'LIVE', ref: { type: 'maintenance', id: mId } });

    const start = await t1.client.post('/maintenance/start', { code: e1.code, method: 'QR', location: HERE });
    expect(start.status).toBe(201);
    expect(start.body).toMatchObject({ resumed: false, locationStatus: 'VERIFIED' });

    // Bir kez kaydedildikten sonra kimseye sorulmaz: aynı binanın ikinci asansöründe de konum var.
    expect((await t1.client.get(`/maintenance/scan/${e2.code}`)).body.elevator.building.hasLocation).toBe(true);
    // 24.12.2026 (çevrimdışı tekrar): aynı konum yeniden gönderilirse kayıtlı konum döner (yeni kayıt/denetim satırı yok);
    // farklı bir konum bugünkü gibi 409 alır.
    const same = await save(t1.client, b.id, { ...HERE, ref: { type: 'maintenance' } });
    expect(same.status).toBe(201);
    expect(same.body).toMatchObject({ buildingId: b.id, duplicate: true });
    expect((await auditActions(b.id)).filter((a) => a.action === 'building.location_set')).toHaveLength(1);
    const again = await save(t1.client, b.id, { ...HERE, latitude: HERE.latitude + 0.001, ref: { type: 'maintenance' } });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('LOCATION_ALREADY_SET');
  });

  it('"Konum zorunlu" kapalıyken konumsuz binada işlem konumsuz başlar, bina konumu boş kalır', async () => {
    const { t1, b, e1 } = await setup();
    await setKey(false);
    const start = await t1.client.post('/maintenance/start', { code: e1.code, method: 'QR', location: HERE });
    expect(start.status).toBe(201);
    expect(start.body).toMatchObject({ locationStatus: 'MISSING', distanceM: null });
    expect((await buildingOf(b.id)).latitude).toBeNull();
    expect((await auditActions(b.id)).map((a) => a.action)).not.toContain('building.location_set');
    // Bir sonraki gidişte yine sorulur.
    expect((await t1.client.get(`/maintenance/scan/${e1.code}`)).body.elevator.building.hasLocation).toBe(false);
  });

  it('arızaya ve iş emrine varış da konumu ister; kayıttan sonra aynı istek VERIFIED döner', async () => {
    const { t1, b, e1 } = await setup();
    const f = (await owner.post('/faults', { elevatorId: e1.id, description: 'Kapı kapanmıyor' })).body;
    expect((await owner.post(`/faults/${f.id}/assign`, { userId: t1.id })).status).toBe(201);
    const arrive = { code: e1.code, method: 'QR', location: HERE, faultId: f.id };
    const need = await t1.client.post('/faults/arrive', arrive);
    expect(need.body).toMatchObject({ code: 'BUILDING_LOCATION_REQUIRED', meta: { buildingId: b.id, ref: { type: 'fault', id: f.id } } });
    expect((await t1.client.get(`/faults/${f.id}`)).body.status).toBe('ASSIGNED');

    // Sahada yeni arıza açılacaksa (asansörde arıza yok) geri alınan arızanın kimliği gönderilmez, arıza açılmaz.
    const c2 = (await owner.post('/customers', { name: 'Yeni Site' })).body;
    const b2 = (await owner.post('/buildings', { customerId: c2.id, name: 'C Blok' })).body;
    const e3 = (await owner.post('/elevators', { buildingId: b2.id, name: 'C Asansör', maintenanceTechnicianId: t1.id })).body;
    const before = (await owner.get('/faults')).body.items.length as number;
    expect(before).toBe(1);
    const fresh = await t1.client.post('/faults/arrive', { code: e3.code, method: 'QR', location: HERE });
    expect(fresh.body).toMatchObject({ code: 'BUILDING_LOCATION_REQUIRED', meta: { buildingId: b2.id, ref: { type: 'fault' } } });
    expect(fresh.body.meta.ref.id).toBeUndefined();
    expect((await owner.get('/faults')).body.items).toHaveLength(before);

    expect((await save(t1.client, b.id, { ...HERE, ref: need.body.meta.ref })).status).toBe(201);
    const ok = await t1.client.post('/faults/arrive', arrive);
    expect(ok.status).toBe(201);
    expect(ok.body.locationStatus).toBe('VERIFIED');

    // İş emri varışı (C Blok konumsuz).
    const w = (await owner.post('/work-orders', { type: 'REVISION', customerId: c2.id, buildingId: b2.id, title: 'Revizyon', reason: 'Denetim sonrası', elevatorIds: [e3.id] })).body;
    const wv = (await owner.get(`/work-orders/${w.id}`)).body;
    expect((await owner.put(`/work-orders/${w.id}/plan`, { responsibleId: t1.id, helperIds: [], plannedStart: wv.createdAt.slice(0, 10), plannedEnd: wv.createdAt.slice(0, 10), version: wv.version })).status).toBe(200);
    const wNeed = await t1.client.post(`/work-orders/${w.id}/arrive`, { clientId: uuid(), method: 'QR', code: e3.code, location: HERE });
    expect(wNeed.body).toMatchObject({ code: 'BUILDING_LOCATION_REQUIRED', meta: { buildingId: b2.id, ref: { type: 'workOrder', id: w.id } } });
    expect((await save(t1.client, b2.id, { ...HERE, ref: wNeed.body.meta.ref })).status).toBe(201);
    const wOk = await t1.client.post(`/work-orders/${w.id}/arrive`, { clientId: uuid(), method: 'QR', code: e3.code, location: HERE });
    expect(wOk.status).toBe(201);
    expect(wOk.body.locationStatus).toBe('VERIFIED');
  });

  it('yetki ve kapsam: müşteri ve ofis personeli kaydedemez; başka teknisyenin binası 404; yerine bakım geçerli', async () => {
    const { t1, t2, office, b, e1 } = await setup();
    // Müşteri (bina yöneticisi) saha izni taşımaz.
    const inv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'building_manager' });
    expect((await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Bina', lastName: 'Yönetici', phone: '0532 700 00 09', password: PASS, kvkk: true })).status).toBe(201);
    const list = await owner.get('/customer-users?q=7000009');
    await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
    const manager = client(app);
    await manager.post('/auth/login', { phone: '0532 700 00 09', password: PASS });
    for (const type of ['maintenance', 'fault', 'workOrder']) expect((await save(manager, b.id, { ...HERE, ref: { type } })).status).toBe(403);
    // Ofis personeli saha izni taşımaz.
    expect((await save(office.client, b.id, { ...HERE, ref: { type: 'maintenance' } })).status).toBe(403);

    // t1'e atanmış arıza: t2 bu binada kapsamda değil (kayıt varlığı da sızmaz).
    const f = (await owner.post('/faults', { elevatorId: e1.id, description: 'Ses yapıyor' })).body;
    await owner.post(`/faults/${f.id}/assign`, { userId: t1.id });
    expect((await save(t2.client, b.id, { ...HERE, ref: { type: 'fault', id: f.id } })).status).toBe(404);
    expect((await save(t2.client, b.id, { ...HERE, ref: { type: 'fault' } })).status).toBe(404);
    // Başka binanın işi gösterilemez.
    const c2 = (await owner.post('/customers', { name: 'Başka Site' })).body;
    const b2 = (await owner.post('/buildings', { customerId: c2.id, name: 'D Blok' })).body;
    expect((await save(t1.client, b2.id, { ...HERE, ref: { type: 'fault', id: f.id } })).body.code).toBe('LOCATION_REF_MISMATCH');
    expect((await buildingOf(b.id)).latitude).toBeNull();

    // Yerine bakım (mevcut kural): bu ayın bakımı başlatılabilirse kapsam dışındaki teknisyen de konumu kaydeder.
    await t1.client.get('/maintenance/mine');
    const mId = (await t1.client.get(`/maintenance/scan/${e1.code}`)).body.maintenance.id;
    expect((await save(t2.client, b.id, { ...HERE, ref: { type: 'maintenance', id: mId } })).status).toBe(201);
  });

  it('önceki konum yalnız son 10 dakikadaysa kabul edilir', async () => {
    const { t1, b } = await setup();
    const at = new Date();
    const old = new Date(at.getTime() - 11 * 60_000).toISOString();
    const recent = new Date(at.getTime() - 5 * 60_000).toISOString();
    const stale = await save(t1.client, b.id, { ...HERE, source: 'PREVIOUS', capturedAt: old, at: at.toISOString(), ref: { type: 'maintenance' } });
    expect(stale.body.code).toBe('LOCATION_REQUIRED');
    const ok = await save(t1.client, b.id, { ...HERE, source: 'PREVIOUS', capturedAt: recent, at: at.toISOString(), ref: { type: 'maintenance' } });
    expect(ok.status).toBe(201);
    expect((await auditActions(b.id)).find((a) => a.action === 'building.location_set')?.after).toMatchObject({ source: 'PREVIOUS' });
  });

  it('ofis "Konumu sıfırla": kayıt düzenleme izni ister, işlem geçmişine yazılır; sonra pencere yine istenir', async () => {
    const { t1, office, b, e1 } = await setup();
    expect((await save(t1.client, b.id, { ...HERE, ref: { type: 'maintenance' } })).status).toBe(201);
    expect((await t1.client.post(`/buildings/${b.id}/location/reset`)).status).toBe(403);
    const r = await office.client.post(`/buildings/${b.id}/location/reset`);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ changed: true, latitude: null });
    expect((await buildingOf(b.id)).latitude).toBeNull();
    const reset = (await auditActions(b.id)).find((a) => a.action === 'building.location_reset');
    expect(reset).toBeTruthy();
    // Konumsuz binada sıfırlama değişiklik yapmaz.
    expect((await office.client.post(`/buildings/${b.id}/location/reset`)).body.changed).toBe(false);
    expect((await t1.client.post('/maintenance/start', { code: e1.code, method: 'QR', location: HERE })).body.code).toBe('BUILDING_LOCATION_REQUIRED');
  });
});
