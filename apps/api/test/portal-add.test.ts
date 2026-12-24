import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client, createStaff, flush, loginAs, OWNER, resetData, sentSms, sms, startApp, type Client } from './helpers.js';

/**
 * Rehberden portala ekleme (20.12.2026, Cenk onayı): kişi kartından "Portala ekle" (onaysız, şifre SMS koduyla belirlenir)
 * ve onaylanan bakım/revizyon/montaj teklifinde portalda kimsesi olmayan carinin yetkilisinin kendiliğinden eklenmesi.
 */
let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  sms(app).outbox.length = 0;
});
afterAll(async () => {
  await app.close();
});

const PHONE = '+905321112233';

async function setup() {
  const cu = (await owner.post('/customers', { name: 'TEST Gökçe Apartmanı', contactName: 'Ayşe Yılmaz', contactRole: 'BUILDING_MANAGER', phone: '0532 111 22 33' })).body;
  const b = (await owner.post('/buildings', { customerId: cu.id, name: 'TEST Gökçe A Blok', managerContactId: cu.contactId })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'Asansör 1' })).body;
  return { cu, b, e, contactId: cu.contactId as string };
}

/** SMS'teki bağlantıyla şifre belirleme: kod iste, gelen kodla yeni şifre koy, giriş yap. */
async function setPasswordViaSms(phone: string) {
  const c = client(app);
  expect((await c.post('/auth/password-reset/request', { phone })).status).toBe(202);
  await flush(app);
  const code = /(\d{6})\./.exec(sms(app).outbox.filter((m) => m.text.includes('sıfırlama')).at(-1)!.text)![1]!;
  expect((await c.post('/auth/password-reset/confirm', { phone, code, newPassword: 'PortalSifre789' })).status).toBe(204);
  return loginAs(app, phone, 'PortalSifre789');
}

describe('kişi kartından portala ekle', () => {
  it('ofis ekler: onay beklemeden etkin, şifre belirleme SMS’i gider, kişi SMS koduyla şifre koyup portala girer', async () => {
    const { cu, contactId } = await setup();
    const add = await owner.post(`/contacts/${contactId}/portal`, { scopeType: 'CUSTOMER', scopeId: cu.id, roleKey: 'building_manager' });
    expect(add.status).toBe(201);
    expect(add.body.portal).toMatchObject({ status: 'ACTIVE', staff: false, places: [{ scopeType: 'CUSTOMER', scopeId: cu.id, roleKey: 'building_manager', place: 'TEST Gökçe Apartmanı' }] });

    const out = await sentSms(app);
    const added = out.find((m) => m.text.includes('müşteri portalına eklendiniz'));
    expect(added).toBeTruthy();
    expect(added!.phone).toBe(PHONE);
    expect(added!.text).toContain('/forgot-password?phone=%2B905321112233');

    // Kart portal durumunu gösterir.
    expect((await owner.get(`/contacts/${contactId}`)).body.portal.status).toBe('ACTIVE');
    // Aynı yer ikinci kez eklenemez.
    expect((await owner.post(`/contacts/${contactId}/portal`, { scopeType: 'CUSTOMER', scopeId: cu.id, roleKey: 'building_manager' })).body.code).toBe('ALREADY_IN_PORTAL');

    const manager = await setPasswordViaSms(PHONE);
    const home = await manager.get('/portal/home');
    expect(home.status).toBe(200);
    expect(home.body.buildings.map((b: { name: string }) => b.name)).toContain('TEST Gökçe A Blok');

    // İşlem geçmişi
    const audit = (await owner.get('/audit-logs?entityType=user')).body;
    expect(JSON.stringify(audit)).toContain('manual');
  });

  it('mevcut müşteri hesabına yer eklenir (yeni hesap açılmaz, SMS gitmez); bekleyen kayıt onaylanmış olur', async () => {
    const { cu, b, contactId } = await setup();
    const b2 = (await owner.post('/buildings', { customerId: cu.id, name: 'TEST Gökçe B Blok' })).body;
    // Kişi önce davet koduyla kayıt olmuş, onay bekliyor.
    const inv = (await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId: b2.id, roleKey: 'building_staff' })).body;
    const reg = await client(app).post('/public/portal/register', { code: inv.code, firstName: 'Ayşe', lastName: 'Yılmaz', phone: '0532 111 22 33', password: 'KendiSifre123', kvkk: true });
    expect(reg.status).toBe(201);
    sms(app).outbox.length = 0;

    const add = await owner.post(`/contacts/${contactId}/portal`, { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'building_manager' });
    expect(add.status).toBe(201);
    expect(add.body.portal.status).toBe('ACTIVE');
    expect(add.body.portal.places).toHaveLength(2);
    // Bekleyen kayıt onaylandı: kendi şifresiyle girer.
    expect((await client(app).post('/auth/login', { phone: PHONE, password: 'KendiSifre123' })).status).toBe(200);

    // Etkin hesaba üçüncü yer: SMS gitmez.
    await flush(app);
    sms(app).outbox.length = 0;
    const b3 = (await owner.post('/buildings', { customerId: cu.id, name: 'TEST Gökçe C Blok' })).body;
    expect((await owner.post(`/contacts/${contactId}/portal`, { scopeType: 'BUILDING', scopeId: b3.id, roleKey: 'building_staff' })).status).toBe(201);
    expect((await sentSms(app)).filter((m) => m.text.includes('eklendiniz'))).toHaveLength(0);
  });

  it('kurallar: telefonsuz kişi, personel telefonu, aday cari, cari düzeyinde görevli eklenmez', async () => {
    const { cu, b } = await setup();
    const noPhone = (await owner.post('/contacts', { name: 'Telefonsuz Kişi', kind: 'BUILDING_MANAGER' })).body;
    expect((await owner.post(`/contacts/${noPhone.id}/portal`, { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'building_manager' })).body.code).toBe('CONTACT_NO_PHONE');

    await createStaff(app, owner, 'Teknisyen', '0533 777 77 77');
    const staffPhone = (await owner.post('/contacts', { name: 'Usta Kişi', phone: '0533 777 77 77', kind: 'TECHNICIAN' })).body;
    expect((await owner.post(`/contacts/${staffPhone.id}/portal`, { scopeType: 'BUILDING', scopeId: b.id, roleKey: 'building_manager' })).body.code).toBe('PHONE_TAKEN_STAFF');

    const prospect = (await owner.post('/customers', { name: 'TEST Aday Sitesi', status: 'PROSPECT', contactName: 'Aday Yönetici', phone: '0532 999 00 01' })).body;
    expect((await owner.post(`/contacts/${prospect.contactId}/portal`, { scopeType: 'CUSTOMER', scopeId: prospect.id, roleKey: 'building_manager' })).body.code).toBe('CUSTOMER_IS_PROSPECT');

    const staffAtCustomer = await owner.post(`/contacts/${cu.contactId}/portal`, { scopeType: 'CUSTOMER', scopeId: cu.id, roleKey: 'building_staff' });
    expect(staffAtCustomer.status).toBe(422);
  });

  it('yetki: portal yönetimi olmayan rehberi görse de ekleyemez; teknisyen hiç ekleyemez; portal durumu yalnız portal yöneticisine döner', async () => {
    const { cu, contactId } = await setup();
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    expect((await tech.client.post(`/contacts/${contactId}/portal`, { scopeType: 'CUSTOMER', scopeId: cu.id, roleKey: 'building_manager' })).status).toBe(403);

    // Rehber görme izni var, portal yönetimi yok.
    const role = await owner.post('/roles', { name: 'TEST Rehber okur', side: 'COMPANY', permissions: ['contact.read'] });
    expect(role.status).toBe(201);
    const u = await owner.post('/users', { firstName: 'Test', lastName: 'Okur', phone: '0533 222 22 22', roleAssignments: [{ roleId: role.body.id }] });
    const reader = await loginAs(app, '0533 222 22 22', u.body.tempPassword);
    expect((await reader.get(`/contacts/${contactId}`)).body.portal).toBeNull();
    expect((await reader.post(`/contacts/${contactId}/portal`, { scopeType: 'CUSTOMER', scopeId: cu.id, roleKey: 'building_manager' })).status).toBe(403);

    // Müşteri tarafı kişi (portal kullanıcısı) bu uca giremez.
    await owner.post(`/contacts/${contactId}/portal`, { scopeType: 'CUSTOMER', scopeId: cu.id, roleKey: 'building_manager' });
    const manager = await setPasswordViaSms(PHONE);
    expect((await manager.post(`/contacts/${contactId}/portal`, { scopeType: 'CUSTOMER', scopeId: cu.id, roleKey: 'building_manager' })).status).toBe(403);
  });
});

describe('onaylı tekliften kendiliğinden portala ekleme', () => {
  async function approve(type: string, customerId: string, buildingId: string | null, lines: object[]) {
    const q = (await owner.post('/quotes', { type, customerId, buildingId, lines })).body;
    expect((await owner.post(`/quotes/${q.id}/send`)).status).toBe(201);
    const d = await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'PHONE', byName: 'Ayşe Yılmaz', byRole: 'BUILDING_MANAGER' });
    // 24.12.2026: binalı revizyon/montaj teklifi onayla birlikte iş emrine döner ("İşe dönüştü").
    expect(['APPROVED', 'CONVERTED']).toContain(d.body.status);
    if (d.body.status === 'CONVERTED') expect(['REVISION', 'INSTALLATION']).toContain(type);
    return q;
  }
  const portalUsers = async (customerId: string) => (await owner.get(`/customer-users?customerId=${customerId}`)).body as { phone: string; status: string; roleAssignments: { scopeType: string }[] }[];

  it('bakım teklifi onaylanınca binanın yöneticisi o binaya eklenir; ikinci onayda yeniden eklenmez', async () => {
    const { cu, b, e } = await setup();
    await approve('MAINTENANCE', cu.id, b.id, [{ elevatorId: e.id, unitPrice: '1000' }]);
    const users = await portalUsers(cu.id);
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ phone: PHONE, status: 'ACTIVE', roleAssignments: [{ scopeType: 'BUILDING' }] });
    expect((await sentSms(app)).some((m) => m.phone === PHONE && m.text.includes('eklendiniz'))).toBe(true);
    expect(JSON.stringify((await owner.get('/audit-logs?entityType=user')).body)).toContain('quote');

    await approve('REVISION', cu.id, b.id, [{ name: 'Revizyon', unitPrice: '5000' }]);
    expect(await portalUsers(cu.id)).toHaveLength(1);
  });

  it('binasız teklifte carinin yetkilisi cari düzeyinde eklenir; tamirat teklifi eklemez; portalda kimsesi olan cariye dokunulmaz', async () => {
    const { cu } = await setup();
    await approve('REPAIR', cu.id, null, [{ name: 'Kapı kilidi', unitPrice: '300' }]);
    expect(await portalUsers(cu.id)).toHaveLength(0);
    await approve('INSTALLATION', cu.id, null, [{ name: 'Montaj', unitPrice: '90000' }]);
    expect((await portalUsers(cu.id))[0]).toMatchObject({ phone: PHONE, roleAssignments: [{ scopeType: 'CUSTOMER' }] });

    // Başka cari: portalda zaten (bekleyen) biri var → yetkili eklenmez.
    const other = (await owner.post('/customers', { name: 'TEST Lale Sitesi', contactName: 'Can Demir', phone: '0532 444 55 66' })).body;
    const ob = (await owner.post('/buildings', { customerId: other.id, name: 'TEST Lale A' })).body;
    const inv = (await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId: ob.id, roleKey: 'resident' })).body;
    await client(app).post('/public/portal/register', { code: inv.code, firstName: 'Sakin', lastName: 'Kişi', phone: '0532 444 00 99', password: 'KendiSifre123', kvkk: true });
    await approve('INSTALLATION', other.id, null, [{ name: 'Montaj', unitPrice: '90000' }]);
    expect((await portalUsers(other.id)).map((u) => u.phone)).toEqual(['+905324440099']);
  });

  it('aday cari: onayda eklenmez, "Müşteriye dönüştür" ile eklenir; yetkilisi olmayan caride hiçbir şey olmaz', async () => {
    const p = (await owner.post('/customers', { name: 'TEST Aday Sitesi', status: 'PROSPECT', contactName: 'Aday Yönetici', phone: '0532 999 00 01' })).body;
    await approve('MAINTENANCE', p.id, null, [{ name: 'A Blok asansörü', unit: 'MONTH', quantity: '1', unitPrice: '1500' }]);
    expect(await portalUsers(p.id)).toHaveLength(0);
    expect((await owner.post(`/customers/${p.id}/convert`, {})).status).toBe(201);
    expect((await portalUsers(p.id)).map((u) => u.phone)).toEqual(['+905329990001']);

    const bare = (await owner.post('/customers', { name: 'TEST Kişisiz' })).body;
    await approve('INSTALLATION', bare.id, null, [{ name: 'Montaj', unitPrice: '90000' }]);
    expect(await portalUsers(bare.id)).toHaveLength(0);
  });
});
