import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, istanbulDate } from '@artlift/shared';
import { client, createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/** 26.12.2026 (Cenk): ana sayfadaki "Önemli işler" (yıldız), "Teklif takip" ve "Etiket takibi" kutularının uçları. */
async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}
let app: INestApplication;
let owner: Client;
let customerId: string;
const elevators: string[] = [];
beforeAll(async () => {
  app = await startApp();
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  customerId = (await owner.post('/customers', { name: 'Yıldız Sitesi', phone: '0532 111 00 00' })).body.id;
  const buildingId = (await owner.post('/buildings', { customerId, name: 'A Blok' })).body.id;
  for (let i = 0; i < 4; i++) elevators.push((await owner.post('/elevators', { buildingId, name: `Asansör ${i}` })).body.id);
});
afterAll(async () => {
  await app.close();
});
const quote = async (title: string) =>
  (await owner.post('/quotes', { type: 'REPAIR', customerId, title, lines: [{ name: 'İşçilik', unit: 'HOUR', quantity: 1, unitPrice: '400', laborCost: '250' }] })).body;

describe('Önemli işler', () => {
  it('yıldız bir kez konur, kaldırılır; tutar ve maliyet taşımaz; kapanan kayıt kendiliğinden düşer', async () => {
    const f = (await owner.post('/faults', { elevatorId: elevators[0], description: 'Kapı kapanmıyor', reporterName: 'Ali Veli', reporterPhone: '0532 999 88 77' })).body;
    const q = await quote('Kapı tamiri');
    expect((await owner.get('/important')).body).toEqual([]);
    await owner.post('/important', { kind: 'fault', recordId: f.id });
    await owner.post('/important', { kind: 'quote', recordId: q.id });
    const r = await owner.post('/important', { kind: 'quote', recordId: q.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.map((m: { kind: string; recordId: string }) => [m.kind, m.recordId])).toEqual([['quote', q.id], ['fault', f.id]]);
    expect(r.body[1]).toMatchObject({ number: f.number, title: 'A Blok – Asansör 0', detail: 'Kapı kapanmıyor', status: 'OPEN' });
    expect(JSON.stringify(r.body)).not.toMatch(/Ali Veli|999|400|250|price|cost|total/i);

    // Teklif yenilenince yıldız yeni revizyonda kalır.
    await owner.post(`/quotes/${q.id}/send`);
    const rev = (await owner.post(`/quotes/${q.id}/revise`)).body;
    expect((await owner.get('/important')).body[0]).toMatchObject({ kind: 'quote', recordId: rev.id, status: 'DRAFT' });

    // İptal edilen arıza listeden düşer, yeniden yıldızlanamaz.
    expect((await owner.post(`/faults/${f.id}/cancel`, { reason: 'Yanlış kayıt' })).status).toBeLessThan(300);
    const left = (await owner.get('/important')).body;
    expect(left).toHaveLength(1);
    expect((await owner.post('/important', { kind: 'fault', recordId: f.id })).status).toBe(404);
    expect((await owner.post(`/important/${left[0].id}/remove`)).body).toEqual([]);
    expect((await owner.post(`/important/${left[0].id}/remove`)).status).toBe(404);
  });

  it('kaydı görme izni olmayan kişi yıldızı görmez, koyamaz, kaldıramaz; başka firma ve girişsiz kişi erişemez', async () => {
    const q = await quote('Gizli teklif');
    const mark = (await owner.post('/important', { kind: 'quote', recordId: q.id })).body[0];
    const tech = (await createStaff(app, owner, 'Teknisyen', '0533 111 11 12')).client;
    expect((await tech.get('/important')).body).toEqual([]);
    expect((await tech.post('/important', { kind: 'quote', recordId: q.id })).status).toBe(403);
    expect((await tech.post(`/important/${mark.id}/remove`)).status).toBe(404);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get('/important')).body).toEqual([]);
    expect((await other.post('/important', { kind: 'quote', recordId: q.id })).status).toBe(404);
    expect((await other.post(`/important/${mark.id}/remove`)).status).toBe(404);
    expect((await client(app).get('/important')).status).toBe(401);
    expect((await owner.get('/important')).body).toHaveLength(1);
  });
});

describe('Teklif takip ve Etiket takibi', () => {
  it('view=open: hazırlanan ve gönderilen teklifler; bitişi en yakın üstte, onaylanan ve arşivdekiler yok', async () => {
    const [near, far, draft, approved, cancelled] = [await quote('yakın'), await quote('uzak'), await quote('taslak'), await quote('onaylı'), await quote('iptal')];
    for (const x of [near, far, approved]) await owner.post(`/quotes/${x.id}/send`);
    await owner.post(`/quotes/${approved.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
    await owner.post(`/quotes/${cancelled.id}/cancel`, { reason: 'Vazgeçti' });
    await sql(`UPDATE quote SET valid_until = $1 WHERE id = $2`, [addDays(istanbulDate(), 2), near.id]);
    const ids = (await owner.get('/quotes?view=open&type=REPAIR')).body.items.map((i: { id: string }) => i.id);
    expect(ids.slice(0, 2)).toEqual([near.id, far.id]);
    expect(ids).toContain(draft.id);
    expect(ids).not.toContain(approved.id);
    expect(ids).not.toContain(cancelled.id);
    expect((await owner.get('/quotes?view=open&type=MAINTENANCE')).body.items).toEqual([]);
  });

  it('due: süresi geçen, 10 gün içinde dolan ve bu ay dolan asansörler; sayılar listelerle aynı', async () => {
    const day = istanbulDate();
    const set = (i: number, d: string) => sql(`UPDATE elevator SET label_color = 'GREEN', label_valid_until = $1 WHERE id = $2`, [d, elevators[i]]);
    await set(0, addDays(day, -400));
    await set(1, addDays(day, 10));
    await set(2, day);
    await set(3, addDays(day, 11));
    const get = async (due: string) => (await owner.get(`/inspections/overview?due=${due}`)).body;
    const ids = (r: { items: { elevator: { id: string } }[] }) => r.items.map((x) => x.elevator.id);
    const soon = await get('soon');
    expect(ids(soon)).toEqual([elevators[2], elevators[1]]);
    expect(ids(await get('overdue'))).toEqual([elevators[0]]);
    const month = await get('month');
    expect(ids(month)).toContain(elevators[2]);
    expect(ids(month)).not.toContain(elevators[0]);
    expect(soon.dueCounts).toEqual({ overdue: 1, soon: 2, month: month.items.length });
    expect((await owner.get('/inspections/overview')).body.dueCounts).toBeUndefined();
  });
});
