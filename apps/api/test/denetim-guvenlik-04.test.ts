import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Denetim 24.12.2026, guvenlik-04: "yalnız kendi işleri" kapsamlı teknisyen aramayla müşteri rehberini toplayamaz. */
let app: INestApplication;
let owner: Client;
let tech: { id: string; client: Client };
let other: { id: string; client: Client };
let mine: { customer: { id: string }; elevator: { id: string; code: string } };
let foreign: { customer: { id: string }; elevator: { id: string; code: string } };
let poolFaultId: string;
let pool: { customer: { id: string }; elevator: { id: string; code: string } };

async function site(name: string, phone: string) {
  const customer = (await owner.post('/customers', { name, phone, taxNumber: '1234567890', contactName: 'Gizli Kişi', email: `${phone.slice(-4)}@example.com` })).body;
  const b = (await owner.post('/buildings', { customerId: customer.id, name: `${name} Blok`, managerName: 'Yönetici Bey', managerPhone: phone, latitude: 40.21, longitude: 28.97 })).body;
  const elevator = (await owner.post('/elevators', { buildingId: b.id, name: 'Asansör' })).body;
  return { customer, elevator };
}

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  tech = await createStaff(app, owner, 'Teknisyen', '0533 715 04 01');
  other = await createStaff(app, owner, 'Teknisyen', '0533 715 04 02');
  mine = await site('Araz Sitesi', '+905320000401');
  foreign = await site('Arda Apartmanı', '+905320000402');
  pool = await site('Aras Plaza', '+905320000403');
  // Kendi işi: teknisyene atanmış arıza. Başkasının işi: diğer teknisyene atanmış. Havuz: kimseye atanmamış.
  expect((await owner.post('/faults', { elevatorId: mine.elevator.id, description: 'Kendi işi', assigneeId: tech.id })).status).toBe(201);
  expect((await owner.post('/faults', { elevatorId: foreign.elevator.id, description: 'Başkasının işi', assigneeId: other.id })).status).toBe(201);
  const pf = await owner.post('/faults', { elevatorId: pool.elevator.id, description: 'Havuz işi' });
  expect(pf.status).toBe(201);
  poolFaultId = pf.body.id;
});
afterAll(async () => {
  await app?.close();
});

type Row = { id: string; name: string; phone: string | null; email: string | null; taxNumber: string | null; contactName: string | null; contact: unknown; limited: boolean };

describe('guvenlik-04: teknisyen araması', () => {
  it('başka teknisyenin işindeki cari aramada hiç çıkmaz', async () => {
    const r = await tech.client.get('/customers?q=ar');
    expect(r.status).toBe(200);
    const ids = (r.body.items as Row[]).map((c) => c.id);
    expect(ids).toContain(mine.customer.id);
    expect(ids).not.toContain(foreign.customer.id);
    expect((await tech.client.get(`/customers/${foreign.customer.id}`)).status).toBe(404);
    expect((await tech.client.get(`/elevators?q=${foreign.elevator.code}`)).body.items).toEqual([]);
  });

  it('havuzdaki arıza yüzünden görünen caride yalnız ad döner: telefon, e-posta, vergi no, yetkili kişi dönmez', async () => {
    const items = (await tech.client.get('/customers?q=ar')).body.items as Row[];
    const p = items.find((c) => c.id === pool.customer.id)!;
    expect(p).toMatchObject({ name: 'Aras Plaza', limited: true, phone: null, email: null, taxNumber: null, contactName: null, contact: null });
    const one = (await tech.client.get(`/customers/${pool.customer.id}`)).body as Row;
    expect(one).toMatchObject({ name: 'Aras Plaza', limited: true, phone: null, taxNumber: null });
    expect(JSON.stringify([p, one])).not.toMatch(/905320000403|1234567890|Gizli Kişi|0403@example/);
    // Mükerrer denetimi ucu da sızdırmaz.
    const dup = (await tech.client.get('/customers/duplicates?name=Aras%20Plaza')).body as Row[];
    if (Array.isArray(dup)) expect(JSON.stringify(dup)).not.toMatch(/905320000403|1234567890/);
  });

  it('kendi işindeki caride bilgiler eskisi gibi tam; işi üstlenince havuzdaki cari de açılır', async () => {
    const own = (await tech.client.get(`/customers/${mine.customer.id}`)).body as Row;
    expect(own).toMatchObject({ limited: false, phone: '+905320000401', taxNumber: '1234567890', contactName: 'Gizli Kişi' });
    expect((await tech.client.post(`/faults/${poolFaultId}/claim`)).status).toBeLessThan(300);
    expect((await tech.client.get(`/customers/${pool.customer.id}`)).body).toMatchObject({ limited: false, phone: '+905320000403', taxNumber: '1234567890' });
  });

  it('ofis ve yetkili etkilenmez', async () => {
    expect((await owner.get(`/customers/${pool.customer.id}`)).body).toMatchObject({ limited: false, phone: '+905320000403' });
    const items = (await owner.get('/customers?q=ar')).body.items as Row[];
    expect(items).toHaveLength(3);
    expect(items.every((c) => c.limited === false && c.phone)).toBe(true);
  });
});
