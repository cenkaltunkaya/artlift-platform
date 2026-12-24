import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, istanbulDate } from '@artlift/shared';
import { client, createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';
import { portalUser } from './portal-kit.js';

/** Denetim 24.12.2026 (mimari-10): Onaylar rozetinin sayıları tek istekte; liste uçlarıyla aynı sayı, izne göre süzülür. */
let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

const KEYS = ['staff', 'parts', 'quotes', 'portal', 'inspections', 'unprocessed', 'deletion', 'fieldCharges', 'contractPrice'];

describe('mimari-10: GET /me/approval-counts', () => {
  it('yetkili bütün sayıları görür ve sayılar Onaylar listeleriyle aynıdır; izni olmayan kaynak null; sakin ve girişsiz kapalı', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const day = addDays(istanbulDate(), 20);
    const leave = await tech.client.post('/leave', { type: 'UNPAID', startDate: day, endDate: addDays(day, 2), note: '' });
    expect(leave.status, JSON.stringify(leave.body)).toBe(201);

    const r = await owner.get('/me/approval-counts');
    expect(r.status).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual([...KEYS].sort());
    expect(r.body.staff).toBe(1);
    const get = async (u: string) => (await owner.get(u)).body;
    const s = await get('/staff/approvals');
    expect(r.body).toEqual({
      staff: s.leaves.length + s.advances.length + s.expenses.length + s.estimatedCheckOuts.length,
      parts: (await get('/fault-part-requests?view=all&status=AWAITING_PRICE&limit=5')).counts.AWAITING_PRICE,
      quotes: (await get('/quotes/not-started')).count,
      portal: (await get('/customer-users?status=PENDING')).length,
      inspections: (await get('/inspections?status=PENDING_APPROVAL&limit=5')).counts.pendingApproval,
      unprocessed: (await get('/field/unprocessed?status=OPEN&limit=5')).openCount,
      deletion: (await get('/account-deletion-requests?status=OPEN')).length,
      fieldCharges: (await get('/account/field-charges')).count,
      contractPrice: (await get('/contracts/price-review')).count,
    });

    // Teknisyen hiçbir onay sayısını görmez.
    const t = await tech.client.get('/me/approval-counts');
    expect(t.status).toBe(200);
    expect(t.body).toEqual(Object.fromEntries(KEYS.map((k) => [k, null])));
    // Başka firma bu firmanın talebini saymaz.
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get('/me/approval-counts')).body.staff).toBe(0);
    // Müşteri tarafı ve girişsiz kişi açamaz.
    const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
    const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body;
    const resident = (await portalUser(app, owner, 'BUILDING', b.id, 'resident', '0532 700 00 03')).web;
    expect((await resident.get('/me/approval-counts')).status).toBe(403);
    expect((await client(app).get('/me/approval-counts')).status).toBe(401);
  });
});
