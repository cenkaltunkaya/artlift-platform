import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, istanbulDate } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Kırmızı etiketli asansörde bakım başlatılamaz; ofis ayardan açıp kapatır (Cenk 26.12.2026, docs/01 "Bakım"). */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const HERE = { latitude: 40.2, longitude: 29.01, accuracy: 10 };
const TODAY = istanbulDate();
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

async function label(elevatorId: string, labelColor: string, inspectedOn: string) {
  const r = await owner.agent
    .post('/api/v1/inspections')
    .set({ 'x-tenant': owner.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ elevatorId, inspectedOn, labelColor }))
    .attach('files', PNG, { filename: 'f.png', contentType: 'image/png' });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
}

async function setup() {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const c = (await owner.post('/customers', { name: 'Kırmızı Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const mk = async (name: string) => (await owner.post('/elevators', { buildingId: b.id, name, maintenanceTechnicianId: tech.id })).body as { id: string; code: string };
  return { tech: tech.client, red: await mk('Sol'), yellow: await mk('Sağ') };
}
const start = (c: Client, code: string, extra: object = {}) => c.post('/maintenance/start', { code, method: 'QR', location: HERE, ...extra });

describe('Kırmızı etikette bakım engeli', () => {
  it('QR ile de elle kodla da başlamaz; tarama nedenini söyler; sarı etiket etkilenmez; etiket yenilenince açılır', async () => {
    const s = await setup();
    await label(s.red.id, 'RED', addDays(TODAY, -3));
    await label(s.yellow.id, 'YELLOW', addDays(TODAY, -3));

    const scan = await s.tech.get(`/maintenance/scan/${s.red.code}`);
    expect(scan.body).toMatchObject({ maintenanceBlocked: 'RED_LABEL', suggestion: { action: 'NONE' } });
    const qr = await start(s.tech, s.red.code);
    expect(qr.status).toBe(409);
    expect(qr.body).toMatchObject({ code: 'ELEVATOR_RED_LABEL', messageKey: 'errors.elevator_red_label' });
    // QR atlama yetkisi olan (firma sahibi) elle kodla da başlatamaz.
    expect((await start(owner, s.red.code, { method: 'MANUAL', qrSkipReason: 'Etiket sökülmüş' })).body.code).toBe('ELEVATOR_RED_LABEL');
    // Boşuna QR izni istenmez.
    expect((await s.tech.post('/field/qr-permissions', { kind: 'MAINTENANCE', code: s.red.code, reason: 'NO_LABEL' })).body.code).toBe('ELEVATOR_RED_LABEL');
    // Listede kalır; satır etiketi taşır.
    const mine = (await s.tech.get('/maintenance/mine')).body.items as { status: string; elevator: { id: string; labelColor: string } }[];
    expect(mine.find((m) => m.elevator.id === s.red.id)).toMatchObject({ status: 'PLANNED', elevator: { labelColor: 'RED' } });
    expect((await s.tech.get('/field/sync')).body.templates.maintenanceRules.redLabelBlocked).toBe(true);

    expect((await s.tech.get(`/maintenance/scan/${s.yellow.code}`)).body).toMatchObject({ maintenanceBlocked: null, suggestion: { action: 'MAINTENANCE_START' } });

    await label(s.red.id, 'GREEN', TODAY);
    expect((await s.tech.get(`/maintenance/scan/${s.red.code}`)).body.maintenanceBlocked).toBeNull();
    expect((await start(s.tech, s.red.code)).status).toBe(201);
  });

  it('ayar kapatılınca başlar, açılınca yine engellenir; süren bakım sürdürülür; ayarı yalnız yetkili değiştirir', async () => {
    const s = await setup();
    await label(s.red.id, 'RED', addDays(TODAY, -3));
    expect((await owner.get('/settings/maintenance')).body.redLabelBlocked).toBe(true);
    expect((await s.tech.put('/settings/maintenance', { redLabelBlocked: false })).status).toBe(403);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.put('/settings/maintenance', { redLabelBlocked: false })).status).toBe(200);
    expect((await start(s.tech, s.red.code)).body.code).toBe('ELEVATOR_RED_LABEL');

    const off = await owner.put('/settings/maintenance', { redLabelBlocked: false });
    expect(off.body).toMatchObject({ redLabelBlocked: false, qrRequired: true, locationRequired: true });
    const ok = await start(s.tech, s.red.code);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);

    await owner.put('/settings/maintenance', { redLabelBlocked: true });
    expect((await start(s.tech, s.red.code)).body).toMatchObject({ id: ok.body.id, resumed: true });
    expect((await s.tech.get(`/maintenance/scan/${s.red.code}`)).body).toMatchObject({ maintenanceBlocked: null, suggestion: { action: 'MAINTENANCE_RESUME' } });
  });
});
