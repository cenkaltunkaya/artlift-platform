import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';
import { portalUser } from './portal-kit.js';

/** Denetim 24.12.2026, müşteri portalı maddeleri (ekran-portal-*): API tarafı. */
let app: INestApplication;
let owner: Client;
const anon = (path: string) => request(app.getHttpServer()).get(`/api/v1${path}`).set('x-tenant', 'artlift');

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

async function sql<T = Record<string, unknown>>(q: string, p: unknown[] = []) {
  const c = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await c.connect();
  try {
    return (await c.query(q, p)).rows as T[];
  } finally {
    await c.end();
  }
}
const hasKey = (o: unknown, keys: string[]): string | null => {
  if (!o || typeof o !== 'object') return null;
  for (const [k, v] of Object.entries(o)) {
    if (keys.includes(k)) return k;
    const inner = hasKey(v, keys);
    if (inner) return inner;
  }
  return null;
};

describe('ekran-portal-03: bozuk form bağlantısı', () => {
  it('eksik kopyalanmış /f/ bağlantısı ham hata yerine belge sayfasına yönlenir', async () => {
    for (const bad of ['bozukbaglanti', 'x', 'abc.def']) {
      const r = await anon(`/public/forms/${bad}`);
      expect(r.status, bad).toBe(302);
      expect(r.headers.location).toBe('/belge/gecersiz');
    }
    // Belge sayfasının veri ucu aynı anahtar için "bulunamadı" der (sayfa bunu düzgün ekranla gösterir).
    expect((await anon('/public/forms/gecersiz/view')).status).toBe(404);
  });
});

describe('ekran-portal-09: müşteri karnesi', () => {
  it('yeni asansörde oran yazılmaz; imzalı/fotoğraflı form oranı müşteriye gitmez, ofiste durur; görevli göremez', async () => {
    const c = (await owner.post('/customers', { name: 'Karne Sitesi' })).body as { id: string };
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'Karne Blok' })).body as { id: string };
    const fresh = (await owner.post('/elevators', { buildingId: b.id, name: 'Yeni Asansör' })).body as { id: string };
    const old = (await owner.post('/elevators', { buildingId: b.id, name: 'Eski Asansör' })).body as { id: string };
    await sql(`UPDATE elevator SET created_at = now() - interval '2 years' WHERE id = $1`, [old.id]);
    // Yeni asansörde bugün asansörü durduran bir arıza: eskiden oran birkaç saatten hesaplanıp çok düşük çıkıyordu.
    expect((await owner.post('/faults', { elevatorId: fresh.id, description: 'Hiç çalışmıyor', notWorking: true })).status).toBe(201);

    const manager = await portalUser(app, owner, 'BUILDING', b.id, 'building_manager', '0532 709 09 01');
    const r = await manager.web.get('/portal/reports/scorecard?period=12m');
    expect(r.status).toBe(200);
    const byName = Object.fromEntries((r.body.elevators as { name: string; uptimePercent: number | null; uptimeInsufficient: boolean }[]).map((e) => [e.name, e]));
    expect(byName['Yeni Asansör']).toMatchObject({ uptimePercent: null, uptimeInsufficient: true });
    expect(byName['Eski Asansör']).toMatchObject({ uptimePercent: 100, uptimeInsufficient: false });
    // Toplam yalnız yeterli verisi olan asansörden.
    expect(r.body.totals).toMatchObject({ uptimePercent: 100, uptimeInsufficient: false });
    // İç kalite ölçüleri müşteri yanıtında yok.
    expect(hasKey(r.body, ['signedPercent', 'photoPercent', 'signedForms', 'photoForms', 'forms'])).toBeNull();
    const pdf = await manager.web.get('/portal/reports/scorecard/pdf?period=12m');
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');

    // Ofis karnesinde oranlar durur.
    const office = await owner.get(`/customers/${c.id}/scorecard?period=12m`);
    expect(office.status).toBe(200);
    expect(office.body.totals).toHaveProperty('signedPercent');
    expect(office.body.totals).toHaveProperty('photoPercent');

    // Bu rol bunu görmemeli: görevli ve sakin karneyi açamaz.
    const staff = await portalUser(app, owner, 'BUILDING', b.id, 'building_staff', '0532 709 09 02');
    expect((await staff.web.get('/portal/reports/scorecard?period=12m')).status).toBe(403);
    const resident = await portalUser(app, owner, 'BUILDING', b.id, 'resident', '0532 709 09 03');
    expect((await resident.web.get('/portal/reports/scorecard?period=12m')).status).toBe(403);
  });
});
