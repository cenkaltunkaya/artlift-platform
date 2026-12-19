import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, DEFAULT_CHECKLIST, istanbulDate } from '@artlift/shared';
import { FaultPdfService, shortPersonName } from '../src/faults/fault-pdf.service.js';
import { FaultService } from '../src/faults/fault.service.js';
import { client, createStaff, loginAs, OWNER, resetData, sms, startApp, type Client } from './helpers.js';

/**
 * Gizlilik ve iç kontrol turu (19.12.2026, Ar-Ge incelemesi: musteri-portali.md §3-4, stok-personel-raporlar.md bulgu 8).
 * 1) Müşteri tarafı kişi personel/ofis uçlarına hiç erişemez (rotaların tamamı taranır).
 * 2) Sakin bakım formlarını açamaz; kendi arıza formunda kişi adları kısaltılır.
 * 3) Ofisin iç notu ayrı alandır; müşteri yanıtına ve forma girmez.
 * 4) Kişi kendi izin / avans / harcama talebine ve kendi mesai kaydına karar veremez.
 */

const PASS = 'Portal2026x';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const ALL_OK = Object.fromEntries(DEFAULT_CHECKLIST.flatMap((g) => g.items.map((i) => [i.id, 'OK'])));
const TODAY = istanbulDate();
const U = '00000000-0000-4000-8000-000000000000';
const SECRET = 'Yönetici Nurten Hanım aradı, sinirliydi';

let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  sms(app).outbox.length = 0;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

async function setup() {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c = (await owner.post('/customers', { name: 'Yeşilvadi Sitesi', phone: '0532 111 00 00' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Blok Yolcu 1', maintenanceTechnicianId: tech.id })).body;
  return { tech, office, c, b, e };
}

async function portalUser(scopeId: string, roleKey: string, phone: string) {
  const inv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId, roleKey });
  if (inv.status !== 201) throw new Error(JSON.stringify(inv.body));
  const r = await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Portal', lastName: roleKey, phone, password: PASS, kvkk: true });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
  await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
  const c = client(app);
  await c.post('/auth/login', { phone, password: PASS });
  return c;
}

function call(c: Client, method: string, path: string) {
  switch (method) {
    case 'get':
      return c.get(path);
    case 'post':
      return c.post(path);
    case 'put':
      return c.put(path, {});
    case 'patch':
      return c.patch(path, {});
    default:
      return c.del(path);
  }
}

/** Uygulamadaki tüm rotalar (yöntem + yol). */
function routes() {
  const inst = app.getHttpAdapter().getInstance();
  const stack = (inst.router ?? inst._router).stack as { route?: { path: string; methods: Record<string, boolean> } }[];
  const out: [string, string][] = [];
  for (const l of stack) if (l.route && l.route.path.startsWith('/api/v1/')) for (const m of Object.keys(l.route.methods)) out.push([m, l.route.path]);
  return out;
}

/** Müşteri tarafının kullanabildiği ortak uçlar: profil, oturumlar, 2FA, bildirimler, cihaz kaydı, hesap silme. */
const CUSTOMER_COMMON = /^\/api\/v1\/(me|me\/(password|sessions|sessions\/:id|2fa\/.*|notification-preferences|push|push\/.*|delete-account)|notifications(\/.*)?|mobile\/devices\/.*)$/;
const NOT_SWEPT = /^\/api\/v1\/(portal|public|auth|health)(\/|$)/;

describe('(1) Müşteri tarafı personel ve ofis uçlarına erişemez', () => {
  it('sakin, görevli ve yönetici: portal ve ortak uçlar dışındaki her uç doğrulamadan önce 403 döner', async () => {
    const s = await setup();
    const who = {
      resident: await portalUser(s.b.id, 'resident', '0532 700 00 03'),
      caretaker: await portalUser(s.b.id, 'building_staff', '0532 700 00 02'),
      manager: await portalUser(s.b.id, 'building_manager', '0532 700 00 01'),
    };
    const swept = routes().filter(([, p]) => !NOT_SWEPT.test(p) && !CUSTOMER_COMMON.test(p));
    expect(swept.length).toBeGreaterThan(300);
    for (const [name, c] of Object.entries(who)) {
      const open: string[] = [];
      for (const [m, p] of swept) {
        const res = await call(c, m, p.replace('/api/v1', '').replace(/:[A-Za-z]+/g, U));
        if (res.status !== 403) open.push(`${res.status} ${m.toUpperCase()} ${p}`);
      }
      expect(open, name).toEqual([]);
    }
    // Ortak uçlar açık kalır.
    for (const c of Object.values(who)) {
      expect((await c.get('/me')).status).toBe(200);
      expect((await c.get('/me/sessions')).status).toBe(200);
      expect((await c.get('/notifications')).status).toBe(200);
      expect((await c.get('/me/notification-preferences')).status).toBe(200);
      expect((await c.get('/me/delete-account')).status).toBe(200);
      expect((await c.get('/portal/home')).status).toBe(200);
    }
  }, 180_000);

  it('müşteri rolüne yanlışlıkla personel izni verilse bile personel uçları açılmaz; /me izin listesinde görünmez', async () => {
    const s = await setup();
    const resident = await portalUser(s.b.id, 'resident', '0532 700 00 03');
    const id = ((await owner.get('/roles')).body as { id: string; name: string }[]).find((r) => r.name === 'Sakin')!.id;
    const role = (await owner.get(`/roles/${id}`)).body;
    const upd = await owner.patch(`/roles/${id}`, { ...role, permissions: [...role.permissions, 'leave.request', 'fault.read', 'staff.read', 'portal.manage'] });
    expect(upd.status).toBe(200);
    for (const url of ['/faults', '/staff', '/me/leave', '/leave', '/customer-users']) expect((await resident.get(url)).status, url).toBe(403);
    expect((await resident.post('/leave', { type: 'ANNUAL', startDate: TODAY, endDate: TODAY })).status).toBe(403);
    const me = (await resident.get('/me')).body;
    expect(me.permissions).toEqual(['portal.read', 'portal.report']);
  });
});

describe('(2) Sakin ve PDF formları', () => {
  it('sakin bakım formunu açamaz; yönetici ve görevli açar; sakin yalnız kendi arıza formunu kısaltılmış adlarla açar', async () => {
    const s = await setup();
    const resident = await portalUser(s.b.id, 'resident', '0532 700 00 03');
    const caretaker = await portalUser(s.b.id, 'building_staff', '0532 700 00 02');
    const manager = await portalUser(s.b.id, 'building_manager', '0532 700 00 01');

    // Tamamlanmış bakım (formda imzalayanın ve teknisyenin tam adı var).
    await s.tech.client.get('/maintenance/mine');
    const start = await s.tech.client.post('/maintenance/start', { code: s.e.code, method: 'QR', location: HERE });
    expect(start.status).toBe(201);
    const done = await s.tech.client.agent
      .post(`/api/v1/maintenance/${start.body.id}/complete`)
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ completedAt: new Date().toISOString(), managerInformed: true, answers: ALL_OK, signerName: 'Nurten Yıldız' }))
      .attach('signature', PNG, { filename: 'imza.png', contentType: 'image/png' });
    expect(done.status).toBe(201);
    const mid = start.body.id as string;
    // Sakin bakım geçmişini listede görür ama formu açamaz (kaydın varlığı da sızmaz: 404).
    expect((await resident.get(`/portal/elevators/${s.e.id}`)).body.maintenances.map((m: { id: string }) => m.id)).toContain(mid);
    expect((await resident.get(`/portal/maintenance/${mid}/pdf`)).status).toBe(404);
    expect((await manager.get(`/portal/maintenance/${mid}/pdf`)).status).toBe(200);
    expect((await caretaker.get(`/portal/maintenance/${mid}/pdf`)).status).toBe(200);

    // Sakinin kendi bildirdiği ve ofisin açtığı arıza; ikisi de ofisten giderilir.
    const own = (await resident.post('/portal/faults', { elevatorId: s.e.id, description: 'Asansör sarsılıyor' })).body;
    const other = (await owner.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor' })).body;
    for (const id of [own.id, other.id])
      expect((await owner.post(`/faults/${id}/office-resolve`, { runState: 'WORKING', cause: 'ORDINARY', note: 'Ayar yapıldı', technicianId: s.tech.id })).status).toBe(201);
    const spy = vi.spyOn(app.get(FaultPdfService), 'renderInternal');
    expect((await resident.get(`/portal/faults/${other.id}/pdf`)).status).toBe(404);
    expect((await resident.get(`/portal/faults/${own.id}/pdf`)).status).toBe(200);
    expect(spy).toHaveBeenLastCalledWith(expect.any(String), own.id, { shortNames: true });
    expect((await manager.get(`/portal/faults/${own.id}/pdf`)).status).toBe(200);
    expect(spy).toHaveBeenLastCalledWith(expect.any(String), own.id, { shortNames: false });
    expect((await caretaker.get(`/portal/faults/${other.id}/pdf`)).status).toBe(200);
    expect(spy).toHaveBeenLastCalledWith(expect.any(String), other.id, { shortNames: false });
    spy.mockRestore();
  });

  it('ad kısaltma ekrandaki kuralla aynı: ilk ad tam, diğerleri baş harf', () => {
    expect(shortPersonName('Test Teknisyen')).toBe('Test T.');
    expect(shortPersonName('  Ayşe Nur   yılmaz ')).toBe('Ayşe N. Y.');
    expect(shortPersonName('Emre')).toBe('Emre');
    expect(shortPersonName('')).toBe('');
  });
});

describe('(3) Ofisin iç notu müşteri tarafına gitmez', () => {
  it('iç not ayrı alanda: ofis görür ve düzenler; yönetici, görevli, sakin yanıtlarında, formda ve aylık özette yoktur', async () => {
    const s = await setup();
    const resident = await portalUser(s.b.id, 'resident', '0532 700 00 03');
    const caretaker = await portalUser(s.b.id, 'building_staff', '0532 700 00 02');
    const manager = await portalUser(s.b.id, 'building_manager', '0532 700 00 01');
    const f = await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor', internalNote: SECRET });
    expect(f.status).toBe(201);
    expect((await s.office.client.get(`/faults/${f.body.id}`)).body).toMatchObject({ description: 'Kapı kapanmıyor', internalNote: SECRET });

    // Sonradan düzenleme: yalnız ofis (fault.assign); denetim kaydı yazılır.
    expect((await s.tech.client.post(`/faults/${f.body.id}/internal-note`, { internalNote: 'x' })).status).toBe(403);
    expect((await manager.post(`/faults/${f.body.id}/internal-note`, { internalNote: 'x' })).status).toBe(403);
    expect((await s.office.client.post(`/faults/${f.body.id}/internal-note`, { internalNote: `${SECRET}. Fatura sordu.` })).status).toBe(201);
    expect((await owner.get(`/faults/${f.body.id}`)).body.internalNote).toBe(`${SECRET}. Fatura sordu.`);
    const audit = (await owner.get(`/audit-logs?entityType=fault&entityId=${f.body.id}`)).body;
    expect(JSON.stringify(audit)).toContain('fault.internal_note');

    // Portaldan bildirimde iç not alanı yoktur (gönderilse de yazılmaz).
    const own = await resident.post('/portal/faults', { elevatorId: s.e.id, description: 'Asansör sarsılıyor', internalNote: 'sızma denemesi' });
    expect(own.status).toBe(201);
    expect((await owner.get(`/faults/${own.body.id}`)).body.internalNote).toBe('');

    for (const c of [manager, caretaker, resident]) {
      const home = await c.get('/portal/home');
      const el = await c.get(`/portal/elevators/${s.e.id}`);
      for (const body of [home.body, el.body]) {
        expect(JSON.stringify(body)).not.toContain('Nurten');
        expect(JSON.stringify(body)).not.toContain('internalNote');
      }
    }
    // Müşterinin kendi yazdığı açıklama görünmeye devam eder; yönetici ofisin açıklamasını (iç not değil) görür.
    const mine = (await resident.get(`/portal/elevators/${s.e.id}`)).body.faults.find((x: { id: string }) => x.id === own.body.id);
    expect(mine.description).toBe('Asansör sarsılıyor');
    const mgr = (await manager.get(`/portal/elevators/${s.e.id}`)).body.faults.find((x: { id: string }) => x.id === f.body.id);
    expect(mgr.description).toBe('Kapı kapanmıyor');

    // Form (PDF) ve SMS bağlantısının okuduğu kayıtta iç not yoktur.
    await s.office.client.post(`/faults/${f.body.id}/office-resolve`, { runState: 'WORKING', cause: 'ORDINARY', note: 'Ayar yapıldı', technicianId: s.tech.id });
    const tenantId = (await s.office.client.get(`/faults/${f.body.id}`)).body.tenantId as string;
    const internal = await app.get(FaultService).getInternal(tenantId, f.body.id);
    expect(internal).not.toHaveProperty('internalNote');
    expect(JSON.stringify(internal)).not.toContain('Nurten');

    // Aylık özet (yönetici) iç notu içermez.
    const monthly = await manager.get(`/portal/reports/monthly?buildingId=${s.b.id}&month=${TODAY.slice(0, 7)}`);
    expect(monthly.status).toBe(200);
    expect(JSON.stringify(monthly.body)).not.toContain('Nurten');
  });
});

describe('(4) Kendi talebini onaylama engeli', () => {
  it('izin, avans ve harcama: talep sahibi onaylayamaz/reddedemez (firma sahibi dahil); başka yetkili karar verir; onay kutusunda kendi talebi yok', async () => {
    const s = await setup();
    const boss = await createStaff(app, owner, 'Yetkili', '0533 555 55 55');
    const me = (await owner.get('/me')).body.user.id as string;
    expect((await owner.put(`/staff/${me}/profile`, { hireDate: addDays(TODAY, -800) })).status).toBe(200);
    const day = addDays(TODAY, 20);

    const leave = (await owner.post('/leave', { type: 'ANNUAL', startDate: day, endDate: day })).body;
    expect(leave.status).toBe('REQUESTED');
    for (const path of ['approve', 'reject']) {
      const r = await owner.post(`/leave/${leave.id}/${path}`, {});
      expect(r.status).toBe(403);
      expect(r.body).toMatchObject({ code: 'SELF_APPROVAL_FORBIDDEN', messageKey: 'errors.self_approval_forbidden' });
    }
    const advance = (await owner.post('/advances', { amount: '1000', reason: 'Acil ihtiyaç' })).body;
    for (const path of ['approve', 'reject']) expect((await owner.post(`/advances/${advance.id}/${path}`, {})).body.code).toBe('SELF_APPROVAL_FORBIDDEN');
    const expense = await owner.agent
      .post('/api/v1/expenses')
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ spentOn: TODAY, category: 'FUEL', clientId: crypto.randomUUID(), amount: '250', paymentSource: 'OWN' }))
      .attach('photos', PNG, { filename: 'fis.png', contentType: 'image/png' });
    expect(expense.status).toBe(201);
    for (const path of ['approve', 'reject']) expect((await owner.post(`/expenses/${expense.body.id}/${path}`, {})).body.code).toBe('SELF_APPROVAL_FORBIDDEN');

    // Kendi talepleri kendi onay kutusunda görünmez; diğer yetkilinin kutusunda görünür.
    const mine = (await owner.get('/staff/approvals')).body;
    expect(mine.leaves.map((l: { id: string }) => l.id)).not.toContain(leave.id);
    expect(mine.advances.map((a: { id: string }) => a.id)).not.toContain(advance.id);
    expect(mine.expenses.map((e: { id: string }) => e.id)).not.toContain(expense.body.id);
    const theirs = (await boss.client.get('/staff/approvals')).body;
    expect(theirs.leaves.map((l: { id: string }) => l.id)).toContain(leave.id);

    // Kayıtlar değişmedi; başka yetkili karar verir.
    expect((await owner.get(`/leave/${leave.id}`)).body.status).toBe('REQUESTED');
    expect((await boss.client.post(`/leave/${leave.id}/approve`, {})).status).toBe(201);
    expect((await boss.client.post(`/advances/${advance.id}/approve`, {})).status).toBe(201);
    expect((await s.office.client.post(`/expenses/${expense.body.id}/approve`, {})).status).toBe(201);
    // Talep sahibi bekleyen talebini geri çekebilir (karar değil).
    const adv2 = (await owner.post('/advances', { amount: '200', reason: 'İkinci' })).body;
    expect((await owner.post(`/advances/${adv2.id}/cancel`)).status).toBe(201);
  });

  it('mesai: kişi kendi kaydını elle giremez ve düzeltemez; başka yetkili girer', async () => {
    const s = await setup();
    const me = (await owner.get('/me')).body.user.id as string;
    const at = new Date().toISOString();
    const self = await owner.post('/attendance/manual', { userId: me, kind: 'CHECK_IN', at, reason: 'Unuttum' });
    expect(self.status).toBe(403);
    expect(self.body.code).toBe('SELF_APPROVAL_FORBIDDEN');
    const forTech = await owner.post('/attendance/manual', { userId: s.tech.id, kind: 'CHECK_IN', at, reason: 'Unuttu' });
    expect(forTech.status).toBe(201);
    const boss = await createStaff(app, owner, 'Yetkili', '0533 555 55 55');
    const byOther = await boss.client.post('/attendance/manual', { userId: me, kind: 'CHECK_IN', at, reason: 'Unuttu' });
    expect(byOther.status).toBe(201);
    expect((await owner.post(`/attendance/events/${byOther.body.id}/correct`, { at, reason: 'Saat yanlış' })).body.code).toBe('SELF_APPROVAL_FORBIDDEN');
  });
});
