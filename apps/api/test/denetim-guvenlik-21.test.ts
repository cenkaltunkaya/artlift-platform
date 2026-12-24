import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OWNER, resetData, sentSms, startApp, type Client } from './helpers.js';
import { portalUser } from './portal-kit.js';

/**
 * Denetim 24.12.2026, guvenlik-21 (Cenk kararı): SMS ile giden belge bağlantısı 12 ay sonra kapanır; portala giren
 * yönetici ise çalışmaya başlanan günden beri tüm formlarını görür. Belge sayfaları arama motorlarına kapalıdır.
 */
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 12 };
let app: INestApplication;
let owner: Client;
let elevator: { id: string; code: string };
let building: { id: string };
let token: string;
let faultId: string;

async function sql<T = Record<string, unknown>>(q: string, p: unknown[] = []) {
  const c = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await c.connect();
  try {
    return (await c.query(q, p)).rows as T[];
  } finally {
    await c.end();
  }
}
const pub = (path: string) => request(app.getHttpServer()).get(`/api/v1/public/forms/${path}`).set('x-tenant', 'artlift');

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 715 21 01');
  const c = (await owner.post('/customers', { name: 'Süre Sitesi' })).body;
  building = (await owner.post('/buildings', { customerId: c.id, name: 'Süre Blok', managerName: 'Ceren', managerPhone: '0532 999 21 21', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  elevator = (await owner.post('/elevators', { buildingId: building.id, name: 'Asansör' })).body;
  const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı sıkışıyor', assigneeId: tech.id });
  expect(f.status).toBe(201);
  faultId = f.body.id;
  await tech.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE, faultId });
  const done = await tech.client.agent
    .post(`/api/v1/faults/${faultId}/complete`)
    .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ completedAt: new Date().toISOString(), runState: 'WORKING', cause: 'ORDINARY', managerInformed: true }));
  expect(done.status).toBe(201);
  await sentSms(app);
  token = (await sql<{ public_token: string }>(`SELECT public_token FROM fault WHERE id = $1`, [faultId]))[0]!.public_token;
  expect(token).toBeTruthy();
});
afterAll(async () => {
  await app?.close();
});

describe('guvenlik-21: belge bağlantısı süresi ve dizine eklenme', () => {
  it('yeni belge bağlantısı açılır; yanıtlar arama motoruna kapalı işaretlidir', async () => {
    const view = await pub(`${token}/view`);
    expect(view.status).toBe(200);
    expect(view.headers['x-robots-tag']).toMatch(/noindex/);
    const pdf = await pub(`${token}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['x-robots-tag']).toMatch(/noindex/);
    expect((await pub(token)).headers['x-robots-tag']).toMatch(/noindex/);
  });

  it('11 aylık belge açılır; 12 ayı geçen belge bağlantısı kapanır (410) ve içerik dönmez', async () => {
    await sql(`UPDATE fault SET resolved_at = now() - interval '11 months' WHERE id = $1`, [faultId]);
    expect((await pub(`${token}/view`)).status).toBe(200);
    await sql(`UPDATE fault SET resolved_at = now() - interval '12 months 2 days' WHERE id = $1`, [faultId]);
    for (const path of [`${token}/view`, `${token}/pdf`]) {
      const r = await pub(path);
      expect(r.status).toBe(410);
      expect(r.body).toMatchObject({ code: 'FORM_LINK_EXPIRED' });
      expect(JSON.stringify(r.body)).not.toMatch(/Süre Blok|Kapı sıkışıyor/);
    }
  });

  it('portala giren yönetici, bağlantısı kapanmış eski belgeyi ve 30\'dan fazla kaydın tamamını görür', async () => {
    for (let i = 0; i < 32; i++) {
      const f = await owner.post('/faults', { elevatorId: elevator.id, description: `Eski arıza ${i}` });
      expect(f.status).toBe(201);
      await sql(`UPDATE fault SET status = 'RESOLVED', resolved_at = now() - interval '3 years', created_at = now() - interval '3 years' WHERE id = $1`, [f.body.id]);
    }
    const manager = await portalUser(app, owner, 'BUILDING', building.id, 'building_manager', '+905327002101', 'Ceren');
    const page = await manager.web.get(`/portal/elevators/${elevator.id}`);
    expect(page.status).toBe(200);
    expect((page.body.faults as unknown[]).length).toBe(33);
    // Bağlantısı 12 ayı geçtiği için kapanan belge portalda PDF olarak açılır.
    const pdf = await manager.web.agent.get(`/api/v1/portal/faults/${faultId}/pdf`).set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);
  });
});
