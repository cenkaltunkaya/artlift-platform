import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Görüşme notları (20.12.2026): arayanı tanıma, bağlantı kuralları, geri dönülecekler, yetki ve firma ayrımı. */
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

async function world() {
  const c = (await owner.post('/customers', { name: 'TEST Gül Sitesi', contactName: 'Ayşe Kara', phone: '0532 111 22 33' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'Gül A Blok', managerName: 'Mehmet Er', managerPhone: '0533 222 33 44' })).body;
  return { c, b };
}

describe('görüşme notları', () => {
  it('telefonla arayanı tanır, not bağlanır, geri dönülecek listede bekler ve kapanır', async () => {
    const { c, b } = await world();
    const look = await owner.get('/calls/lookup?phone=05332223344');
    expect(look.status).toBe(200);
    const kinds = look.body.matches.map((m: { kind: string }) => m.kind).sort();
    expect(kinds).toEqual(['building', 'contact']);
    const viaBuilding = look.body.matches.find((m: { kind: string }) => m.kind === 'building');
    expect(viaBuilding).toMatchObject({ customerId: c.id, buildingId: b.id });

    // Bina seçilince cari binanın carisi olur
    const n1 = await owner.post('/calls', { buildingId: b.id, callerPhone: '0533 222 33 44', topic: 'MAINTENANCE', note: 'Bakım günü soruldu', callback: true });
    expect(n1.status).toBe(201);
    expect(n1.body).toMatchObject({ customer: { id: c.id }, building: { id: b.id }, callback: true, callbackDoneAt: null, createdByName: expect.any(String) });

    // Tek cariye yetkili rehber kişisi seçilince cari kendiliğinden gelir
    const contactId = (await owner.get(`/customers/${c.id}`)).body.contactId as string;
    const n2 = await owner.post('/calls', { contactId, topic: 'BILLING', note: 'Fatura kopyası istedi', direction: 'OUT' });
    expect(n2.body).toMatchObject({ customer: { id: c.id }, contact: { id: contactId }, direction: 'OUT', callback: false });

    // Kayıtlı olmayan arayan
    const n3 = await owner.post('/calls', { callerName: 'Yeni Bina Yöneticisi', callerPhone: '0544 000 00 01', note: 'Teklif istiyor', topic: 'QUOTE', callback: true });
    expect(n3.status).toBe(201);
    expect(n3.body.customer).toBeNull();

    const recent = await owner.get('/calls/lookup?phone=0533 222 33 44');
    expect(recent.body.recent.map((r: { id: string }) => r.id)).toEqual([n1.body.id]);

    const open = await owner.get('/calls?status=open');
    expect(open.body.openCount).toBe(2);
    expect(open.body.items.map((r: { id: string }) => r.id)).toEqual([n3.body.id, n1.body.id]);
    expect((await owner.get(`/calls?customerId=${c.id}`)).body.items).toHaveLength(2);
    expect((await owner.get('/calls?q=fatura')).body.items.map((r: { id: string }) => r.id)).toEqual([n2.body.id]);
    expect((await owner.get('/calls?q=gul a blok')).body.items.map((r: { id: string }) => r.id)).toEqual([n1.body.id]);

    const done = await owner.post(`/calls/${n1.body.id}/done`, { result: 'Perşembe dedik' });
    expect(done.status).toBe(201);
    expect(done.body).toMatchObject({ callbackResult: 'Perşembe dedik', callbackDoneByName: expect.any(String) });
    expect(done.body.callbackDoneAt).not.toBeNull();
    expect((await owner.post(`/calls/${n1.body.id}/done`, {})).status).toBe(409);
    expect((await owner.post(`/calls/${n2.body.id}/done`, {})).status).toBe(409);
    expect((await owner.get('/calls?status=open')).body.openCount).toBe(1);

    // Arşivlenen not listeden kalkar
    expect((await owner.post(`/calls/${n3.body.id}/archive`)).status).toBe(201);
    expect((await owner.get('/calls')).body.items).toHaveLength(2);
    expect((await owner.get('/calls?status=open')).body.openCount).toBe(0);
  });

  it('doğrulama: not ve kim zorunlu; bina başka carininse reddedilir', async () => {
    const { b } = await world();
    const other = (await owner.post('/customers', { name: 'TEST Başka Cari' })).body;
    expect((await owner.post('/calls', { note: 'Kimse yok' })).status).toBe(422);
    expect((await owner.post('/calls', { callerName: 'Ali', note: '  ' })).status).toBe(422);
    const bad = await owner.post('/calls', { customerId: other.id, buildingId: b.id, note: 'Karışık' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('CALL_NOTE_LINK');
  });

  it('yetki: ofis yazar; teknisyen ve depo göremez; başka firma notu göremez', async () => {
    const { c } = await world();
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const n = await office.client.post('/calls', { customerId: c.id, note: 'Ofisten not', callback: true });
    expect(n.status).toBe(201);
    expect((await office.client.get('/calls')).body.items).toHaveLength(1);

    const tech = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    expect((await tech.client.get('/calls')).status).toBe(403);
    expect((await tech.client.get('/calls/lookup?phone=05321112233')).status).toBe(403);
    expect((await tech.client.post('/calls', { customerId: c.id, note: 'x' })).status).toBe(403);
    expect((await tech.client.post(`/calls/${n.body.id}/done`, {})).status).toBe(403);
    const wh = await createStaff(app, owner, 'Depo / Satın alma', '0533 555 55 55');
    expect((await wh.client.get('/calls')).status).toBe(403);

    const baska = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await baska.get('/calls')).body.items).toHaveLength(0);
    expect((await baska.post(`/calls/${n.body.id}/done`, {})).status).toBe(404);
    expect((await baska.post('/calls', { customerId: c.id, note: 'Yabancı cari' })).status).toBe(400);
  });
});
