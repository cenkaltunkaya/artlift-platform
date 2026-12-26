import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, istanbulDate, redLabelStage } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Kırmızı etiket 60 gün takibi (26.12.2026, docs/01): Teklif takip sekmesi, rozetler, aşamalar, yetki, firma ayrımı. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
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

async function inspect(elevatorId: string, labelColor: string, inspectedOn: string) {
  const r = await owner.agent
    .post('/api/v1/inspections')
    .set({ 'x-tenant': owner.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ elevatorId, inspectedOn, labelColor }))
    .attach('files', PNG, { filename: 'f.png', contentType: 'image/png' });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { id: string };
}
const line = (elevatorId?: string) => ({ name: 'Revizyon', unit: 'LUMP', quantity: '1', unitPrice: '1000', vatRate: '20', unitCost: '400', ...(elevatorId ? { elevatorId } : {}) });

async function setup() {
  const c = (await owner.post('/customers', { name: 'Kırmızı Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body;
  const mkE = async (name: string) => (await owner.post('/elevators', { buildingId: b.id, name })).body as { id: string };
  const [e1, e2, e3] = [await mkE('Sol'), await mkE('Sağ'), await mkE('Yeşil')];
  const quote = async (type: string, elevatorId: string, inLineOnly = false) => {
    const r = await owner.post('/quotes', { type, customerId: c.id, buildingId: b.id, elevatorIds: inLineOnly ? [] : [elevatorId], lines: [line(elevatorId)] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string };
  };
  const red = async (cl = owner) => {
    const r = await cl.get('/quotes/red-labels');
    expect(r.status).toBe(200);
    return r.body.items as { elevator: { id: string }; stage: string; redLabel: { fixDeadline: string; daysLeft: number }; quote: { id: string } | null; workOrder: { id: string } | null }[];
  };
  return { c, b, e1, e2, e3, quote, red };
}

describe('Kırmızı etiket 60 gün takibi', () => {
  it('kırmızı etiketliler son tarihe göre sıralanır; aşama teklif ve iş emriyle ilerler; yeşile dönünce çıkar', async () => {
    const s = await setup();
    await inspect(s.e1.id, 'RED', addDays(TODAY, -10));
    await inspect(s.e2.id, 'RED', addDays(TODAY, -63));
    await inspect(s.e3.id, 'GREEN', TODAY);
    let rows = await s.red();
    expect(rows.map((r) => [r.elevator.id, r.redLabel.daysLeft, r.stage])).toEqual([
      [s.e2.id, -3, 'NO_QUOTE'],
      [s.e1.id, 50, 'NO_QUOTE'],
    ]);
    expect(rows[1]!.redLabel.fixDeadline).toBe(addDays(TODAY, 50));

    const stage = async () => (await s.red()).find((r) => r.elevator.id === s.e1.id)!;
    // Tamirat teklifi revizyon sayılmaz.
    await s.quote('REPAIR', s.e1.id);
    expect((await stage()).stage).toBe('NO_QUOTE');
    const q = await s.quote('REVISION', s.e1.id, true); // asansör yalnız kalemde
    expect(await stage()).toMatchObject({ stage: 'QUOTE_DRAFT', quote: { id: q.id } });
    const tracked = (await owner.get('/quotes/tracking')).body.items;
    expect(tracked.find((r: { id: string }) => r.id === q.id).redLabel).toEqual({ count: 1, fixDeadline: addDays(TODAY, 50), daysLeft: 50 });
    expect(tracked.find((r: { type: string }) => r.type === 'REPAIR').redLabel).toBeNull();
    expect((await owner.get(`/quotes/${q.id}`)).body.redLabel).toMatchObject({ daysLeft: 50 });

    await owner.post(`/quotes/${q.id}/send`);
    expect((await stage()).stage).toBe('QUOTE_SENT');
    expect((await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'WRITTEN' })).status).toBe(201);
    const planned = await stage();
    expect(planned.stage).toBe('WORK_TO_PLAN');
    const wo = (await owner.get('/work-orders')).body.items.find((w: { id: string }) => w.id === planned.workOrder!.id);
    expect(wo.redLabel).toMatchObject({ daysLeft: 50 });
    expect((await owner.get(`/work-orders/${wo.id}`)).body.redLabel).toMatchObject({ daysLeft: 50 });
    expect(JSON.stringify(await s.red())).not.toMatch(/cost|total|price|400/i);

    await inspect(s.e1.id, 'GREEN', TODAY);
    rows = await s.red();
    expect(rows.map((r) => r.elevator.id)).toEqual([s.e2.id]);
    expect((await owner.get(`/work-orders/${wo.id}`)).body.redLabel).toBeNull();
  });

  it('reddedilen teklif görünür, yeni teklif onun önüne geçer; etiketten önce sonuçlanmış teklif sayılmaz', async () => {
    const s = await setup();
    const old = await s.quote('REVISION', s.e2.id);
    await owner.post(`/quotes/${old.id}/cancel`, { reason: 'Eski iş' });
    await inspect(s.e1.id, 'RED', addDays(TODAY, -1));
    await inspect(s.e2.id, 'RED', TODAY);
    const of = async (id: string) => (await s.red()).find((r) => r.elevator.id === id)!;
    const q = await s.quote('REVISION', s.e1.id);
    await owner.post(`/quotes/${q.id}/send`);
    await owner.post(`/quotes/${q.id}/decision`, { decision: 'REJECTED', channel: 'WRITTEN', note: 'Pahalı' });
    expect((await of(s.e1.id)).stage).toBe('QUOTE_REJECTED');
    const n = await s.quote('REVISION', s.e1.id);
    expect(await of(s.e1.id)).toMatchObject({ stage: 'QUOTE_DRAFT', quote: { id: n.id } });
    // Aynı gün hazırlanıp iptal edilen teklif etiket günüyle eşit olduğundan sayılır; öncekiler sayılmaz.
    expect((await of(s.e2.id)).stage).toBe('QUOTE_CANCELLED');
  });

  it('yetki: teknisyen 403; başka firma kendi listesini görür (boş)', async () => {
    const s = await setup();
    await inspect(s.e1.id, 'RED', TODAY);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    expect((await tech.client.get('/quotes/red-labels')).status).toBe(403);
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    expect(await s.red(office.client)).toHaveLength(1);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect(await s.red(other)).toEqual([]);
  });

  it('aşama eşlemesi: iş emri teklifin önüne geçer', () => {
    expect(redLabelStage(null, null)).toBe('NO_QUOTE');
    expect(redLabelStage('EXPIRED', null)).toBe('QUOTE_SENT');
    expect(redLabelStage('CONVERTED', null)).toBe('QUOTE_APPROVED');
    expect(redLabelStage('CONVERTED', 'IN_PROGRESS')).toBe('WORK_IN_PROGRESS');
    expect(redLabelStage('CONVERTED', 'DELIVERED')).toBe('WORK_DONE');
  });
});
