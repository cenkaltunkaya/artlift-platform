import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FaultService } from '../src/faults/fault.service.js';
import { MaterialsService } from '../src/stock/materials.service.js';
import { client, createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';
import { portalUser } from './portal-kit.js';

/** Denetim 24.12.2026 (mimari-10, kalan): ana sayfa kutuları tek istekte; liste uçlarıyla aynı sayı, izne göre süzülür. */
let app: INestApplication;
let owner: Client;
let buildingId: string;
beforeAll(async () => {
  app = await startApp();
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  const c = (await owner.post('/customers', { name: 'Özet Sitesi', phone: '0532 111 00 00' })).body;
  buildingId = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body.id;
  for (let i = 0; i < 7; i++) {
    const e = await owner.post('/elevators', { buildingId, name: `Asansör ${i}` });
    expect(e.status, JSON.stringify(e.body)).toBe(201);
    const f = await owner.post('/faults', { elevatorId: e.body.id, description: 'Kapı kapanmıyor', trapped: i === 6, reporterName: 'Ali Veli', reporterPhone: '0532 999 88 77' });
    expect(f.status, JSON.stringify(f.body)).toBe(201);
  }
});
afterAll(async () => {
  await app.close();
});

const BOXES = ['faults', 'maintenance', 'quoteStats', 'quotesNotStarted', 'quotesExpiring', 'contracts', 'labels', 'stockCritical', 'workOrdersOverdue'];

describe('mimari-10: GET /home-summary', () => {
  it('sayılar ve sıra, dokununca açılan listelerle aynıdır; en çok 5 arıza satırı; kişisel veri ve tutar yoktur', async () => {
    const r = await owner.get('/home-summary');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual([...BOXES, 'failed'].sort());
    expect(r.body.failed).toEqual([]);
    const get = async (u: string) => (await owner.get(u)).body;
    const f = await get('/faults?tab=open&limit=5');
    expect(r.body.faults.counts).toEqual({ OPEN: 7, ASSIGNED: 0, IN_PROGRESS: 0, TRAPPED: 1 });
    expect(r.body.faults.counts).toMatchObject({ OPEN: f.counts.OPEN, TRAPPED: f.counts.TRAPPED });
    expect(r.body.faults.items.map((x: { id: string }) => x.id)).toEqual(f.items.map((x: { id: string }) => x.id));
    expect(r.body.faults.items[0]).toMatchObject({ trapped: true, elevator: { name: 'Asansör 6', building: { name: 'A Blok' } } });
    const m = await get('/maintenance?limit=1');
    expect(r.body.maintenance).toEqual({ counts: m.counts, overdue: m.when.OVERDUE });
    expect(r.body.maintenance.counts.PLANNED).toBe(7);
    expect(r.body.quoteStats.awaiting).toBe((await get('/quotes/stats')).byStatus.SENT ?? 0);
    expect(r.body.quotesNotStarted.count).toBe((await get('/quotes/not-started')).count);
    expect(r.body.quotesExpiring).toEqual({ count: 0, more: false, items: [] });
    expect(r.body.contracts).toEqual({ count: 0, more: false, items: [] });
    expect(r.body.labels.counts).toEqual((await get('/inspections/overview?limit=1')).counts);
    expect(r.body.stockCritical).toEqual({ count: 0, more: false });
    expect(r.body.workOrdersOverdue).toEqual({ count: 0, more: false });
    expect(JSON.stringify(r.body)).not.toMatch(/532 ?999|Ali Veli|price|cost|total/i);
  });

  it('izni olmayan kutu null döner ve o birim hiç sorulmaz; başka firma, müşteri tarafı ve girişsiz kişi göremez', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const perms = new Set((await tech.client.get('/me')).body.permissions as string[]);
    const need: Record<string, string[]> = {
      faults: ['fault.read'], maintenance: ['maintenance.read'], quoteStats: ['quote.read'], quotesNotStarted: ['quote.read'], quotesExpiring: ['quote.read'],
      contracts: ['contract.read'], labels: ['inspection.read', 'inspection.manage'], stockCritical: ['stock.read'], workOrdersOverdue: ['workorder.read'],
    };
    const spy = vi.spyOn(app.get(FaultService), 'list');
    const t = await tech.client.get('/home-summary');
    expect(t.status).toBe(200);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    for (const b of BOXES) expect([b, t.body[b] !== null]).toEqual([b, need[b]!.some((p) => perms.has(p))]);
    // Teknisyen ofis arızalarını, teklifleri ve sözleşmeleri görmez.
    expect([t.body.faults, t.body.quoteStats, t.body.quotesExpiring, t.body.contracts]).toEqual([null, null, null, null]);

    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const o = (await other.get('/home-summary')).body;
    expect(o.faults).toEqual({ counts: { OPEN: 0, ASSIGNED: 0, IN_PROGRESS: 0, TRAPPED: 0 }, items: [] });
    expect(o.maintenance.counts.PLANNED).toBe(0);

    const resident = (await portalUser(app, owner, 'BUILDING', buildingId, 'resident', '0532 700 00 03')).web;
    expect((await resident.get('/home-summary')).status).toBe(403);
    expect((await client(app).get('/home-summary')).status).toBe(401);
  });

  it('bir kutu alınamazsa diğerleri gelir ve kutunun adı bildirilir', async () => {
    const spy = vi.spyOn(app.get(MaterialsService), 'list').mockRejectedValue(new Error('deneme'));
    try {
      const r = await owner.get('/home-summary');
      expect(r.status).toBe(200);
      expect(r.body.failed).toEqual(['stockCritical']);
      expect(r.body.stockCritical).toBeNull();
      expect(r.body.faults.counts.OPEN).toBe(7);
    } finally {
      spy.mockRestore();
    }
  });
});
