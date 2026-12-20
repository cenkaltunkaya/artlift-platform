import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Kişi rehberi (20.12.2026, Cenk isteği): cari yetkilisi ve bina yöneticisi rehberdeki kişiye bağlanır. */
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

type Link = { type: string; id: string; name: string; role: string };
const contacts = async (c: Client, q = '') => (await c.get(`/contacts${q}`)).body.items as { id: string; name: string; phone: string | null; kind: string; links: Link[] }[];

describe('kişi rehberi', () => {
  it('cari açılınca yazılan yetkili rehbere girer; aynı ad ve telefonlu bina yöneticisi aynı kişiye bağlanır', async () => {
    const cu = await owner.post('/customers', { name: 'TEST Gökçe Apartmanı', contactName: 'Ayşe  Yılmaz', contactRole: 'BUILDING_MANAGER', phone: '0532 111 22 33' });
    expect(cu.status).toBe(201);
    expect(cu.body.contactId).toBeTruthy();
    expect(cu.body.contactName).toBe('Ayşe Yılmaz');
    expect(cu.body.contact).toMatchObject({ name: 'Ayşe Yılmaz', phone: '+905321112233' });

    // Adla eşleşen kişinin e-postası cariye taşınmaz (yalnız rehberden seçilince dolar).
    await owner.patch(`/contacts/${cu.body.contactId}`, { email: 'ayse@test.local', version: 1 });
    const cu2 = await owner.post('/customers', { name: 'TEST Gökçe 2', contactName: 'Ayşe Yılmaz', phone: '0532 111 22 33' });
    expect(cu2.body.contactId).toBe(cu.body.contactId);
    expect(cu2.body.email).toBeNull();

    const b = await owner.post('/buildings', { customerId: cu.body.id, name: 'TEST Gökçe A Blok', managerName: 'ayşe yılmaz', managerPhone: '05321112233' });
    expect(b.status).toBe(201);
    expect(b.body.managerContactId).toBe(cu.body.contactId);

    const list = await contacts(owner);
    expect(list).toHaveLength(1);
    expect(list[0]!.kind).toBe('BUILDING_MANAGER');
    expect(list[0]!.links.map((l) => `${l.type}:${l.role}`).sort()).toEqual(['building:BUILDING_MANAGER', 'customer:BUILDING_MANAGER', 'customer:CUSTOMER_CONTACT']);

    // Türkçe harfsiz ve telefonla arama
    expect(await contacts(owner, '?q=gokce')).toHaveLength(0); // kişi adında "Gökçe" yok, yalnız bağlı caride
    expect(await contacts(owner, '?q=ayse')).toHaveLength(1);
    expect(await contacts(owner, '?q=0532 111')).toHaveLength(1);
    expect(await contacts(owner, '?kind=CARETAKER')).toHaveLength(0);
  });

  it('rehberden seçilen kişi: ad kişiden gelir, boş telefon/e-posta kişininkiyle dolar; düzenlemede bağlantı korunur', async () => {
    const ct = await owner.post('/contacts', { name: 'Mehmet Kaya', phone: '0533 222 33 44', email: 'mehmet@test.local', kind: 'CARETAKER', organization: 'TEST Site' });
    expect(ct.status).toBe(201);
    const cu = await owner.post('/customers', { name: 'TEST Lale Sitesi', contactId: ct.body.id, contactName: 'yanlış ad', contactRole: 'CARETAKER' });
    expect(cu.status).toBe(201);
    expect(cu.body).toMatchObject({ contactId: ct.body.id, contactName: 'Mehmet Kaya', contactRole: 'CARETAKER', phone: '+905332223344', email: 'mehmet@test.local' });

    // Form aynı kişiyle yeniden kaydedilir: yeni kişi açılmaz.
    const up = await owner.patch(`/customers/${cu.body.id}`, { contactId: ct.body.id, contactName: 'Mehmet Kaya', notes: 'not', version: cu.body.version });
    expect(up.status).toBe(200);
    expect(await contacts(owner)).toHaveLength(1);

    // Kişi seçilmeden yeni ad yazılırsa yeni kişi açılır ve bağlanır.
    const up2 = await owner.patch(`/customers/${cu.body.id}`, { contactId: null, contactName: 'Zeynep Ak', version: up.body.version });
    expect(up2.body.contactId).not.toBe(ct.body.id);
    expect(await contacts(owner)).toHaveLength(2);

    // Ad boşaltılırsa bağlantı kalkar; kişi rehberde kalır.
    const up3 = await owner.patch(`/customers/${cu.body.id}`, { contactId: null, contactName: '', version: up2.body.version });
    expect(up3.body).toMatchObject({ contactId: null, contactName: null });
    expect(await contacts(owner)).toHaveLength(2);
  });

  it('kişi düzenlenince bağlı binanın yönetici bilgisi ve carinin yetkili adı güncellenir; carinin kendi numarası korunur', async () => {
    const ct = await owner.post('/contacts', { name: 'Ali Veli', phone: '0533 000 00 01', kind: 'BUILDING_MANAGER' });
    const santral = await owner.post('/customers', { name: 'TEST Santral', contactId: ct.body.id, phone: '0224 444 00 00' });
    const ayni = await owner.post('/customers', { name: 'TEST Aynı Numara', contactId: ct.body.id });
    expect(ayni.body.phone).toBe('+905330000001');
    const b = await owner.post('/buildings', { customerId: santral.body.id, name: 'TEST Blok', managerContactId: ct.body.id });
    expect(b.body).toMatchObject({ managerName: 'Ali Veli', managerPhone: '+905330000001' });

    const up = await owner.patch(`/contacts/${ct.body.id}`, { name: 'Ali Veli Demir', phone: '0533 000 00 02', version: ct.body.version });
    expect(up.status).toBe(200);
    expect(up.body.links).toHaveLength(3);
    expect((await owner.get(`/customers/${santral.body.id}`)).body).toMatchObject({ contactName: 'Ali Veli Demir', phone: '+902244440000' });
    expect((await owner.get(`/customers/${ayni.body.id}`)).body).toMatchObject({ contactName: 'Ali Veli Demir', phone: '+905330000002' });
    expect((await owner.get(`/buildings/${b.body.id}`)).body).toMatchObject({ managerName: 'Ali Veli Demir', managerPhone: '+905330000002' });
  });

  it('arşivdeki kişi seçilemez; arşivden çıkınca seçilir', async () => {
    const ct = await owner.post('/contacts', { name: 'Eski Kişi' });
    await owner.post(`/contacts/${ct.body.id}/archive`, {});
    expect(await contacts(owner)).toHaveLength(0);
    expect(await contacts(owner, '?archived=true')).toHaveLength(1);
    const bad = await owner.post('/customers', { name: 'TEST X', contactId: ct.body.id });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('CONTACT_NOT_FOUND');
    await owner.post(`/contacts/${ct.body.id}/restore`, {});
    expect((await owner.post('/customers', { name: 'TEST X', contactId: ct.body.id })).status).toBe(201);
  });

  it('yetki: teknisyen rehberi görmez; ofis görür ve ekler; rehber yetkisi olmayan cari açınca kişi yine rehbere girer', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    expect((await tech.client.get('/contacts')).status).toBe(403);
    expect((await tech.client.post('/contacts', { name: 'X' })).status).toBe(403);

    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    expect((await office.client.get('/contacts')).status).toBe(200);
    expect((await office.client.post('/contacts', { name: 'Ofis Kişisi', kind: 'OFFICE' })).status).toBe(201);

    const warehouse = await createStaff(app, owner, 'Depo / Satın alma', '0533 555 55 55');
    expect((await warehouse.client.get('/contacts')).status).toBe(403);
  });

  it('firma ayrımı: başka firmanın kişisi görünmez ve cariye bağlanamaz', async () => {
    const ct = await owner.post('/contacts', { name: 'Gizli Kişi', phone: '0533 999 88 77' });
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect(await contacts(other)).toHaveLength(0);
    expect((await other.get(`/contacts/${ct.body.id}`)).status).toBe(404);
    expect((await other.patch(`/contacts/${ct.body.id}`, { name: 'x', version: 1 })).status).toBe(404);
    const cu = await other.post('/customers', { name: 'TEST Başka', contactId: ct.body.id });
    expect(cu.status).toBe(400);
    expect(cu.body.code).toBe('CONTACT_NOT_FOUND');
  });

  it('işlem geçmişine yazılır ve geçersiz e-posta reddedilir', async () => {
    expect((await owner.post('/contacts', { name: 'X', email: 'yanlis' })).status).toBe(422);
    expect((await owner.post('/contacts', { name: '' })).status).toBe(422);
    const ct = await owner.post('/contacts', { name: 'Kayıt Kişi' });
    const audit = await owner.get(`/audit-logs?entityType=contact&entityId=${ct.body.id}`);
    expect(audit.status).toBe(200);
    expect(JSON.stringify(audit.body)).toContain('contact.create');
  });
});
