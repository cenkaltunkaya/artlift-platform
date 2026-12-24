import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, istanbulDate } from '@artlift/shared';
import { client, createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, STRONG, type Client } from './helpers.js';
import { portalUser } from './portal-kit.js';

/**
 * Denetim 24.12.2026, test-15: hiçbir testte çağrılmayan geri alma, arşivleme ve oturum işlemleri. Her biri için:
 * işlem çalışıyor mu, yetkisiz kişi yapabiliyor mu, başka firma etkileniyor mu. Kurulum bir kez yapılır; testler
 * birbirinin kaydına dokunmaz.
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const TODAY = istanbulDate();
const MONTH = TODAY.slice(0, 7);

let app: INestApplication;
let owner: Client;
let other: Client;
let tech: { id: string; client: Client };
let office: { id: string; client: Client };
let customer: { id: string };
let building: { id: string };
let elevator: { id: string };
let manager: Client;

beforeAll(async () => {
  app = await startApp();
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
  tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  customer = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  building = (await owner.post('/buildings', { customerId: customer.id, name: 'A Blok' })).body;
  elevator = (await owner.post('/elevators', { buildingId: building.id, name: 'A Asansör', maintenanceTechnicianId: tech.id })).body;
  manager = (await portalUser(app, owner, 'CUSTOMER', customer.id, 'building_manager', '0532 700 00 01', 'Nurten')).web;
}, 120_000);
afterAll(async () => {
  await app.close();
});

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows as Record<string, unknown>[];
  } finally {
    await db.end();
  }
}
const ids = (body: unknown) => ((Array.isArray(body) ? body : ((body as { items?: unknown[] }).items ?? [])) as { id: string }[]).map((x) => x.id);

describe('test-15 Bina arşivleme ve geri alma', () => {
  it('arşivlenen bina listeden çıkar, geri alınınca döner; teknisyen ve başka firma yapamaz', async () => {
    const b = (await owner.post('/buildings', { customerId: customer.id, name: 'Arşivlenecek Blok' })).body as { id: string };
    expect((await tech.client.post(`/buildings/${b.id}/archive`)).status).toBe(403);
    expect((await other.post(`/buildings/${b.id}/archive`)).status).toBe(404);
    expect(ids((await owner.get(`/buildings?customerId=${customer.id}`)).body)).toContain(b.id);

    const a = await owner.post(`/buildings/${b.id}/archive`);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(ids((await owner.get(`/buildings?customerId=${customer.id}`)).body)).not.toContain(b.id);
    expect((await owner.get(`/buildings/${b.id}`)).body.archivedAt).toBeTruthy();

    expect((await tech.client.post(`/buildings/${b.id}/restore`)).status).toBe(403);
    expect((await other.post(`/buildings/${b.id}/restore`)).status).toBe(404);
    expect((await owner.get(`/buildings/${b.id}`)).body.archivedAt).toBeTruthy();

    const r = await owner.post(`/buildings/${b.id}/restore`);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await owner.get(`/buildings/${b.id}`)).body.archivedAt).toBeNull();
    expect(ids((await owner.get(`/buildings?customerId=${customer.id}`)).body)).toContain(b.id);
    const audit = await sql(`SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY created_at`, [b.id]);
    expect(audit.map((x) => x.action)).toEqual(expect.arrayContaining(['building.archive', 'building.restore']));
  });
});

describe('test-15 Kullanıcıyı geri alma ve oturumlarını listeleme', () => {
  it('arşivlenen personel giremez; geri alınınca yeniden girer; yetkisiz kişi ve başka firma geri alamaz', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    expect((await owner.post(`/users/${t.id}/archive`, { reason: 'İşten ayrıldı' })).status).toBe(201);
    expect((await t.client.get('/me')).status).toBe(401);
    expect((await client(app).post('/auth/login', { phone: '0533 222 22 22', password: STRONG })).status).not.toBe(200);

    expect((await tech.client.post(`/users/${t.id}/restore`)).status).toBe(403);
    expect((await office.client.post(`/users/${t.id}/restore`)).status).toBe(403);
    expect((await other.post(`/users/${t.id}/restore`)).status).toBe(404);
    expect((await owner.get(`/users/${t.id}`)).body.archivedAt).toBeTruthy();

    const r = await owner.post(`/users/${t.id}/restore`);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await owner.get(`/users/${t.id}`)).body.archivedAt).toBeNull();
    // Eski oturum geri gelmez; kişi yeniden giriş yapar.
    expect((await t.client.get('/me')).status).toBe(401);
    expect((await sql(`SELECT 1 FROM audit_log WHERE action = 'user.restore' AND entity_id = $1`, [t.id])).length).toBe(1);
  });

  it('yetkili bir kullanıcının açık oturumlarını görür; teknisyen, ofis ve başka firma göremez; yanıtta gizli anahtar yok', async () => {
    const list = await owner.get(`/users/${tech.id}/sessions`);
    expect(list.status).toBe(200);
    expect(list.body.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(list.body)).not.toMatch(/refresh|tokenHash|secret/i);
    expect((await tech.client.get(`/users/${office.id}/sessions`)).status).toBe(403);
    expect((await office.client.get(`/users/${tech.id}/sessions`)).status).toBe(403);
    const foreign = await other.get(`/users/${tech.id}/sessions`);
    expect(foreign.status === 404 || (foreign.status === 200 && foreign.body.length === 0)).toBe(true);
  });
});

describe('test-15 "Şu cihazdaki oturumumu kapat": DELETE /me/sessions/:id', () => {
  it('kişi kendi diğer oturumunu kapatır; başkasının oturumunu kapatamaz (404) ve o oturum açık kalır', async () => {
    const phone = '0533 555 55 55';
    const a = await createStaff(app, owner, 'Teknisyen', phone);
    const second = await loginAs(app, phone, STRONG);
    const mine = (await a.client.get('/me/sessions')).body as { id: string; current: boolean }[];
    expect(mine).toHaveLength(2);
    const otherSession = mine.find((s) => !s.current)!;

    // Başka personel ve başka firma bu oturumu kapatamaz.
    expect((await tech.client.del(`/me/sessions/${otherSession.id}`)).status).toBe(404);
    expect((await other.del(`/me/sessions/${otherSession.id}`)).status).toBe(404);
    expect((await manager.del(`/me/sessions/${otherSession.id}`)).status).toBe(404);
    expect((await second.get('/me')).status).toBe(200);

    expect((await a.client.del(`/me/sessions/${otherSession.id}`)).status).toBe(204);
    expect((await second.get('/me')).status).toBe(401);
    expect((await a.client.get('/me')).status).toBe(200);
    expect(((await a.client.get('/me/sessions')).body as unknown[]).length).toBe(1);
  });
});

describe('test-15 Tek bildirimi okundu işaretleme: POST /notifications/:id/read', () => {
  it('kişi kendi bildirimini okur; başkası aynı kimlikle çağırsa da bildirim okunmuş olmaz', async () => {
    // Teknisyene atanan arıza ona bildirim üretir.
    const f = await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı kapanmıyor', assigneeId: tech.id });
    expect(f.status, JSON.stringify(f.body)).toBe(201);
    const before = (await tech.client.get('/notifications')).body as { items: { id: string; readAt: string | null }[]; unread: number };
    const n = before.items.find((x) => !x.readAt)!;
    expect(n, 'teknisyenin okunmamış bildirimi').toBeTruthy();

    for (const c of [office.client, other, manager]) expect((await c.post(`/notifications/${n.id}/read`)).status).toBe(204);
    const still = (await tech.client.get('/notifications')).body as typeof before;
    expect(still.unread).toBe(before.unread);
    expect(still.items.find((x) => x.id === n.id)!.readAt).toBeNull();

    expect((await tech.client.post(`/notifications/${n.id}/read`)).status).toBe(204);
    const after = (await tech.client.get('/notifications')).body as typeof before;
    expect(after.unread).toBe(before.unread - 1);
    expect(after.items.find((x) => x.id === n.id)!.readAt).toBeTruthy();
  });
});

describe('test-15 Tedarikçiyi geri alma', () => {
  it('arşivlenen tedarikçi geri alınır; teknisyen ve başka firma yapamaz', async () => {
    const s = await owner.post('/stock/suppliers', { name: 'Asel Parça', phone: '0224 555 11 22' });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const id = s.body.id as string;
    expect((await owner.post(`/stock/suppliers/${id}/archive`)).status).toBe(201);
    expect((await owner.get(`/stock/suppliers/${id}`)).body.archivedAt).toBeTruthy();
    expect((await tech.client.post(`/stock/suppliers/${id}/restore`)).status).toBe(403);
    expect((await other.post(`/stock/suppliers/${id}/restore`)).status).toBe(404);
    expect((await owner.get(`/stock/suppliers/${id}`)).body.archivedAt).toBeTruthy();
    const r = await owner.post(`/stock/suppliers/${id}/restore`);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await owner.get(`/stock/suppliers/${id}`)).body.archivedAt).toBeNull();
  });
});

describe('test-15 İş emrini geri alma', () => {
  it('silinen iş emri geri alınınca listeye döner; teknisyen ve başka firma yapamaz; silinmemiş kayıt geri alınamaz', async () => {
    const w = await owner.post('/work-orders', { type: 'REVISION', customerId: customer.id, buildingId: building.id, elevatorIds: [elevator.id], title: 'Garanti işi', reason: 'Garanti kapsamında kapı değişimi' });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    const id = w.body.id as string;
    expect((await owner.post(`/work-orders/${id}/restore`)).status).toBe(409);
    expect((await owner.post(`/work-orders/${id}/delete`, { reason: 'Yanlış açıldı' })).status).toBe(201);
    expect(ids((await owner.get('/work-orders')).body)).not.toContain(id);

    expect((await tech.client.post(`/work-orders/${id}/restore`)).status).toBe(403);
    expect((await other.post(`/work-orders/${id}/restore`)).status).toBe(404);
    expect((await owner.get(`/work-orders/${id}`)).body.deletedAt).toBeTruthy();

    const r = await owner.post(`/work-orders/${id}/restore`);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await owner.get(`/work-orders/${id}`)).body.deletedAt).toBeNull();
    expect(ids((await owner.get('/work-orders?status=CANCELLED')).body).concat(ids((await owner.get('/work-orders')).body))).toContain(id);
    expect((await sql(`SELECT 1 FROM audit_log WHERE action = 'workorder.restore' AND entity_id = $1`, [id])).length).toBe(1);
  });
});

describe('test-15 Kapatılmış müşteri mesajını yeniden açma', () => {
  it('ofis çözülen konuşmayı yeniden açar; teknisyen, müşteri ve başka firma açamaz', async () => {
    const c = await manager.post('/portal/conversations', { subject: 'Fatura', body: 'Faturayı alamadım', recipient: 'OFFICE', buildingId: building.id });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const id = c.body.id as string;
    expect((await office.client.post(`/conversations/${id}/resolve`)).body.status).toBe('RESOLVED');

    // Teknisyen yalnız kendisine yazılan konuşmayı görür: ofise yazılan konuşma onun için yoktur.
    expect([403, 404]).toContain((await tech.client.post(`/conversations/${id}/reopen`)).status);
    expect((await manager.post(`/conversations/${id}/reopen`)).status).toBe(403);
    expect((await other.post(`/conversations/${id}/reopen`)).status).toBe(404);
    expect((await office.client.get(`/conversations/${id}`)).body.status).toBe('RESOLVED');

    const r = await office.client.post(`/conversations/${id}/reopen`);
    expect(r.status).toBe(200);
    expect(r.body.status).not.toBe('RESOLVED');
    expect((await office.client.get(`/conversations/${id}`)).body.status).toBe(r.body.status);
  });
});

describe('test-15 Personel belgesini düzeltme: PATCH /staff-documents/:id', () => {
  it('yetkili belge tarihini düzeltir ve arşivler; belge sahibi teknisyen ve başka firma değiştiremez; eski sürümle yazılamaz', async () => {
    const d = await owner.agent
      .post(`/api/v1/staff/${tech.id}/documents`)
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ type: 'MYK', docNo: 'MYK-123', validUntil: addDays(TODAY, 60) }))
      .attach('photos', PNG, { filename: 'myk.png', contentType: 'image/png' });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    const id = d.body.id as string;
    const version = d.body.version as number;
    const patch = { validUntil: addDays(TODAY, 400), version };

    expect((await tech.client.patch(`/staff-documents/${id}`, patch)).status).toBe(403);
    expect((await other.patch(`/staff-documents/${id}`, patch)).status).toBe(404);
    expect((await owner.patch(`/staff-documents/${id}`, { validUntil: 'yarın', version })).status).toBe(422);
    const docs = async () => (await owner.get(`/staff/${tech.id}/documents`)).body as { id: string; validUntil: string }[];
    expect((await docs()).find((x) => x.id === id)!.validUntil).toBe(addDays(TODAY, 60));

    const ok = await owner.patch(`/staff-documents/${id}`, patch);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ validUntil: addDays(TODAY, 400), docNo: 'MYK-123' });
    // Eski sürüm numarasıyla ikinci yazma reddedilir (iki kişi aynı anda düzenlerse sonuncusu ezmesin).
    expect((await owner.patch(`/staff-documents/${id}`, { docNo: 'EZME', version })).status).toBe(409);
    expect((await docs()).find((x) => x.id === id)!.validUntil).toBe(addDays(TODAY, 400));
  });
});

describe('test-15 Zimmet listesi: GET /asset-assignments', () => {
  it('demirbaş yetkilisi listeyi görür; teknisyen ve müşteri göremez; başka firma bu firmanın zimmetini görmez', async () => {
    const a = (await owner.post('/assets', { name: 'Matkap', type: 'TOOL', serial: 'MTK-1' })).body as { id: string };
    const asg = await owner.agent
      .post(`/api/v1/assets/${a.id}/assign`)
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ userId: tech.id, condition: 'GOOD', signatureMissingReason: 'Sahada teslim edildi' }))
      .attach('photos', PNG, { filename: 'matkap.png', contentType: 'image/png' });
    expect(asg.status, JSON.stringify(asg.body)).toBe(201);
    const list = await owner.get('/asset-assignments');
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).toContain(a.id);
    expect((await tech.client.get('/asset-assignments')).status).toBe(403);
    expect((await manager.get('/asset-assignments')).status).toBe(403);
    const foreign = await other.get('/asset-assignments');
    expect(foreign.status).toBe(200);
    expect(JSON.stringify(foreign.body)).not.toContain(a.id);
  });
});

describe('test-15 Aylık bakım özeti (ofis): GET /reports/monthly-summary ve /pdf', () => {
  it('ofis önizlemeyi ve PDF\'i alır; müşteri ve başka firma alamaz; iç maliyet alanı yok', async () => {
    const q = `?buildingId=${building.id}&month=${MONTH}`;
    const r = await office.client.get(`/reports/monthly-summary${q}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(JSON.stringify(r.body)).not.toMatch(/"(unitCost|laborCost|cost|profit|purchasePrice|internalNote)"/);
    const pdf = await office.client.get(`/reports/monthly-summary/pdf${q}`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');

    for (const path of ['/reports/monthly-summary', '/reports/monthly-summary/pdf']) {
      expect((await manager.get(path + q)).status, path).toBe(403);
      expect((await other.get(path + q)).status, path).toBe(404);
      expect((await office.client.get(`${path}?buildingId=${building.id}&month=2026-13`)).status, path).toBe(422);
    }
    // Üç izinden biri eksik olan rol (depo) açamaz.
    const depot = await createStaff(app, owner, 'Depo / Satın alma', '0533 666 66 66');
    expect((await depot.client.get(`/reports/monthly-summary${q}`)).status).toBe(403);
  });
});

describe('test-15 Tek alanı düzeltmek diğer alanları silmez (bulunan hata: varsayılan değerler düzeltmede uygulanıyordu)', () => {
  it('kasa/banka adını düzeltmek IBAN\'ı silmez', async () => {
    const bank = await owner.post('/cash-accounts', { name: 'Banka', type: 'BANK', iban: 'TR330006100519786457841326' });
    expect(bank.status, JSON.stringify(bank.body)).toBe(201);
    const list = async () => ((await owner.get('/cash-accounts')).body as { id: string; name: string; iban: string | null; version: number }[]).find((a) => a.id === bank.body.id)!;
    const r = await owner.patch(`/cash-accounts/${bank.body.id}`, { name: 'Ziraat Bankası', version: (await list()).version });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await list()).toMatchObject({ name: 'Ziraat Bankası', iban: 'TR330006100519786457841326' });
  });

  it('tedarikçi yetkilisinin telefonunu düzeltmek bölümünü "Diğer" yapmaz', async () => {
    const s = (await owner.post('/stock/suppliers', { name: 'Bursa Ray' })).body as { id: string };
    const c = await owner.post(`/stock/suppliers/${s.id}/contacts`, { name: 'Hakan Usta', department: 'SALES', phone: '0532 222 33 44' });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const contactId = (c.body.id ?? (c.body.contacts as { id: string; name: string }[]).find((x) => x.name === 'Hakan Usta')!.id) as string;
    const contact = async () => ((await owner.get(`/stock/suppliers/${s.id}`)).body.contacts as { id: string; department: string; phone: string; version: number }[]).find((x) => x.id === contactId)!;
    const r = await owner.patch(`/stock/suppliers/${s.id}/contacts/${contactId}`, { phone: '0532 999 00 11', version: (await contact()).version });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await contact()).department).toBe('SALES');
  });
});
