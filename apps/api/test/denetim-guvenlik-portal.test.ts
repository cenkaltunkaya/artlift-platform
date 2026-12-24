import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';
import { portalUser } from './portal-kit.js';

/** Denetim 24.12.2026 — müşteri portalı güvenlik maddeleri (guvenlik-03, guvenlik-20, guvenlik-02). */
let app: INestApplication;
let owner: Client;
let building: { id: string };
let e1: { id: string; code: string };
let e2: { id: string; code: string };
let manager: { id: string; web: Client };

async function sql<T = Record<string, unknown>>(q: string, p: unknown[] = []) {
  const c = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await c.connect();
  try {
    return (await c.query(q, p)).rows as T[];
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  const c = (await owner.post('/customers', { name: 'Yeşilvadi Sitesi Yönetimi' })).body;
  building = (await owner.post('/buildings', { customerId: c.id, name: 'Yeşilvadi A Blok', latitude: 40.21, longitude: 28.97 })).body;
  e1 = (await owner.post('/elevators', { buildingId: building.id, name: 'Sol Asansör' })).body;
  e2 = (await owner.post('/elevators', { buildingId: building.id, name: 'Sağ Asansör' })).body;
  manager = await portalUser(app, owner, 'BUILDING', building.id, 'building_manager', '+905327000301', 'Nurten');
});
afterAll(async () => {
  await app?.close();
});

describe('guvenlik-03: aynı asansöre art arda arıza', () => {
  const faults = (elevatorId: string) => sql<{ id: string; number: string; description: string; trapped: boolean }>(`SELECT id, number, description, trapped FROM fault WHERE elevator_id = $1 ORDER BY created_at`, [elevatorId]);
  const newFaultNotes = async () => (await sql(`SELECT 1 FROM notification WHERE type = 'fault.new'`)).length;

  it('açık arıza varken yenisi açılmaz; not mevcut kayda eklenir, ekibe yeni bildirim gitmez', async () => {
    const first = await manager.web.post('/portal/faults', { elevatorId: e1.id, description: 'Kapı kapanmıyor', working: true });
    expect(first.status).toBe(201);
    expect(first.body.existing).toBe(false);
    const notes = await newFaultNotes();
    for (const text of ['Hâlâ kapanmıyor', 'Ses de geliyor']) {
      const again = await manager.web.post('/portal/faults', { elevatorId: e1.id, description: text, working: true });
      expect(again.status).toBe(201);
      expect(again.body).toMatchObject({ id: first.body.id, number: first.body.number, existing: true });
    }
    const rows = await faults(e1.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.description).toContain('Kapı kapanmıyor');
    expect(rows[0]!.description).toMatch(/\[\d{2}\.\d{2}\.\d{4} \d{2}:\d{2} Nurten building_manager\] Hâlâ kapanmıyor/);
    expect(rows[0]!.description).toContain('Ses de geliyor');
    expect(await newFaultNotes()).toBe(notes);
    expect((await sql(`SELECT 1 FROM audit_log WHERE action = 'fault.portal_repeat' AND entity_id = $1`, [first.body.id])).length).toBe(2);
  });

  it('"çalışmıyor" cevabı mevcut kayda eklenirken de asansörü Çalışmıyor yapar', async () => {
    expect((await owner.get(`/elevators/${e1.id}`)).body.runState).toBe('WORKING');
    expect((await manager.web.post('/portal/faults', { elevatorId: e1.id, description: 'Artık hiç çalışmıyor', working: false })).body.existing).toBe(true);
    expect((await owner.get(`/elevators/${e1.id}`)).body.runState).toBe('NOT_WORKING');
  });

  it('mahsur kalma bildirimi açık arıza olsa da her zaman yeni ve acil kayıt açar', async () => {
    const t = await manager.web.post('/portal/faults', { elevatorId: e1.id, trapped: true });
    expect(t.status).toBe(201);
    expect(t.body.existing).toBe(false);
    expect((await faults(e1.id)).filter((f) => f.trapped)).toHaveLength(1);
  });

  it('arıza kapanınca yeni kayıt yine açılabilir; kişi başına saatte en çok 5 yeni kayıt', async () => {
    // Başka asansör: açık arıza yok → yeni kayıt.
    const a = await manager.web.post('/portal/faults', { elevatorId: e2.id, description: 'Düğme basmıyor', working: true });
    expect(a.body.existing).toBe(false);
    // Kapatılan kayıttan sonra yeniden açılabilir (5'e kadar).
    for (let i = 0; i < 3; i++) {
      await sql(`UPDATE fault SET status = 'RESOLVED' WHERE elevator_id = $1`, [e2.id]);
      const r = await manager.web.post('/portal/faults', { elevatorId: e2.id, description: `Tekrar ${i}`, working: true });
      expect(r.status).toBe(201);
      expect(r.body.existing).toBe(false);
    }
    // Bu kişi son bir saatte 5 (mahsur olmayan) kayıt açtı: 1 (e1) + 4 (e2).
    await sql(`UPDATE fault SET status = 'RESOLVED' WHERE elevator_id = $1`, [e2.id]);
    const limited = await manager.web.post('/portal/faults', { elevatorId: e2.id, description: 'Altıncı', working: true });
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('PORTAL_FAULT_LIMIT');
    // Mahsur kalma sınıra takılmaz.
    expect((await manager.web.post('/portal/faults', { elevatorId: e2.id, trapped: true })).status).toBe(201);
  });
});
