import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, addYears, DEFAULT_EN81_ITEMS, istanbulDate } from '@artlift/shared';
import { InspectionService } from '../src/inspections/inspection.service.js';
import { client, createStaff, loginAs, OTHER_OWNER, OWNER, resetData, flush, sms, startApp, type Client } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PASS = 'Portal2026x';
const TODAY = istanbulDate();
const YEAR = TODAY.slice(0, 4);
const INTERNAL_KEYS = ['note', 'declineReason', 'accompaniedBy', 'accompaniedById', 'createdBy', 'history', 'clientId', 'approvedBy'];

let app: INestApplication;
let owner: Client;
let tenantId: string;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  tenantId = (await resetData()).a.tenantId;
  sms(app).outbox.length = 0;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}

function hasKey(value: unknown, keys: string[]): string | null {
  if (Array.isArray(value)) {
    for (const v of value) {
      const k = hasKey(v, keys);
      if (k) return k;
    }
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (keys.includes(k)) return k;
      const inner = hasKey(v, keys);
      if (inner) return inner;
    }
  }
  return null;
}

const uuid = () => crypto.randomUUID();
const svc = () => app.get(InspectionService);
const notes = async (c: Client, type: string) => (await c.get('/notifications')).body.items.filter((n: { type: string }) => n.type === type);

/** Çok parçalı istek: "data" + dosyalar. */
function multipart(c: Client, url: string, data: object, files = 1, field = 'files', pdf = false) {
  let req = c.agent.post(`/api/v1${url}`).set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' }).field('data', JSON.stringify(data));
  for (let i = 0; i < files; i++)
    req = pdf && i === 0 ? req.attach(field, PDF, { filename: 'rapor.pdf', contentType: 'application/pdf' }) : req.attach(field, PNG, { filename: `f${i}.png`, contentType: 'image/png' });
  return req;
}

async function setup() {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const other = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c = (await owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77' })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör', maintenanceTechnicianId: tech.id })).body;
  const e2 = (await owner.post('/elevators', { buildingId: b.id, name: 'B Asansör' })).body;
  return { tech, other, office, c, b, e, e2 };
}

/** Ofis kaydı (onaylı). */
async function officeRecord(c: Client, body: object, files = 1) {
  const r = await multipart(c, '/inspections', body, files);
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return r.body;
}

async function portalUser(scopeType: 'BUILDING' | 'CUSTOMER', scopeId: string, roleKey: string, phone: string) {
  const inv = await owner.post('/invite-codes', { scopeType, scopeId, roleKey });
  if (inv.status !== 201) throw new Error(JSON.stringify(inv.body));
  const r = await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Portal', lastName: roleKey, phone, password: PASS, kvkk: true });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
  await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
  const c = client(app);
  await c.post('/auth/login', { phone, password: PASS });
  return c;
}

describe('Aşama 9 — yıllık denetim kayıtları', () => {
  it('ofis kaydı doğrudan onaylıdır, numara sunucudan gelir ve asansör kartındaki etiket kayıttan güncellenir', async () => {
    const s = await setup();
    const inspectedOn = addDays(TODAY, -3);
    const r = await officeRecord(s.office.client, { elevatorId: s.e.id, inspectedOn, labelColor: 'GREEN', bodyName: 'Örnek Muayene A.Ş.', reportNo: 'R-1', note: 'iç not' }, 2);
    expect(r.number).toMatch(new RegExp(`^DNT-${YEAR}-\\d{4}$`));
    expect(r).toMatchObject({ status: 'APPROVED', kind: 'ANNUAL', source: 'OFFICE', labelColor: 'GREEN', inspectedOn, validUntil: addYears(inspectedOn, 1), fixDeadline: null });
    expect(r.files).toHaveLength(2);
    const el = (await owner.get(`/elevators/${s.e.id}`)).body;
    expect(el).toMatchObject({ labelColor: 'GREEN', labelDate: inspectedOn, labelValidUntil: addYears(inspectedOn, 1) });
    // Dosya indirilir; başka kayda ait dosya 404.
    const f = await s.office.client.get(`/inspections/${r.id}/files/${r.files[0].id}`);
    expect(f.status).toBe(200);
    expect(f.headers['content-type']).toContain('image/png');
    expect((await s.office.client.get(`/inspections/${r.id}/files/${uuid()}`)).status).toBe(404);
    // PDF rapor kabul; uydurma dosya reddedilir; 5'ten fazla dosya reddedilir.
    const pdf = await multipart(s.office.client, '/inspections', { elevatorId: s.e2.id, inspectedOn: TODAY, labelColor: 'BLUE' }, 1, 'files', true);
    expect(pdf.status).toBe(201);
    expect(pdf.body.files[0].mime).toBe('application/pdf');
    const fake = await s.office.client.agent
      .post('/api/v1/inspections')
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ elevatorId: s.e2.id, inspectedOn: TODAY, labelColor: 'BLUE' }))
      .attach('files', Buffer.from('not a pdf'), { filename: 'x.pdf', contentType: 'application/pdf' });
    expect(fake.body.code).toBe('INVALID_FILE_TYPE');
    // Gelecek tarihli kayıt reddedilir.
    expect((await multipart(s.office.client, '/inspections', { elevatorId: s.e2.id, inspectedOn: addDays(TODAY, 2), labelColor: 'BLUE' })).status).toBe(422);
    // Asansör düzenleme formundan gelen etiket alanları yok sayılır (etiket yalnızca denetim kaydından değişir).
    const upd = await owner.patch(`/elevators/${s.e.id}`, { labelColor: 'RED', labelValidUntil: '2020-01-01', name: 'A Asansör 2', version: el.version });
    expect(upd.status).toBe(200);
    expect(upd.body).toMatchObject({ name: 'A Asansör 2', labelColor: 'GREEN', labelValidUntil: addYears(inspectedOn, 1) });
    // Etiket genel görünümü: asansör başına bir satır, durum hesaplanır.
    const ov = (await s.office.client.get('/inspections/overview')).body;
    const row = ov.items.find((x: { elevator: { id: string } }) => x.elevator.id === s.e.id);
    expect(row).toMatchObject({ elevator: { labelStatus: 'VALID', labelColor: 'GREEN' }, lastInspection: { id: r.id, number: r.number }, pendingApproval: 0, nextAppointment: null });
    expect(ov.counts.VALID).toBe(2);
    const audit = await sql(`SELECT action FROM audit_log WHERE entity_id = $1`, [r.id]);
    expect(audit.map((a: { action: string }) => a.action)).toContain('inspection.create');
  });

  it('K3/K4: teknisyen kaydı onay bekler (etiket değişmez), ofis onaylayınca etiket güncellenir; kapsam dışı asansöre kayıt reddedilir', async () => {
    const s = await setup();
    // Kapsam dışı: bakım teknisyeni değil, randevusu yok → 404; yetkisi olmayan rol → 403.
    expect((await multipart(s.other.client, '/inspections/record', { clientId: uuid(), elevatorId: s.e.id, inspectedOn: TODAY, labelColor: 'YELLOW' })).status).toBe(404);
    expect((await multipart(s.tech.client, '/inspections', { elevatorId: s.e.id, inspectedOn: TODAY, labelColor: 'YELLOW' })).status).toBe(403);
    // Fotoğrafsız kayıt reddedilir (renk + tarih + en az bir fotoğraf zorunlu).
    expect((await multipart(s.tech.client, '/inspections/record', { clientId: uuid(), elevatorId: s.e.id, inspectedOn: TODAY, labelColor: 'YELLOW' }, 0)).status).toBe(422);

    const clientId = uuid();
    const rec = await multipart(s.tech.client, '/inspections/record', { clientId, elevatorId: s.e.id, inspectedOn: TODAY, labelColor: 'YELLOW' });
    expect(rec.status).toBe(201);
    expect(rec.body).toMatchObject({ status: 'PENDING_APPROVAL', source: 'TECHNICIAN', duplicate: false, fixDeadline: null, accompaniedBy: { id: s.tech.id } });
    // Çekim gelince tekrar gönderilen aynı kayıt ikinci kez yazılmaz.
    const again = await multipart(s.tech.client, '/inspections/record', { clientId, elevatorId: s.e.id, inspectedOn: TODAY, labelColor: 'YELLOW' });
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({ id: rec.body.id, duplicate: true });
    expect(await sql(`SELECT 1 FROM inspection WHERE client_id = $1`, [clientId])).toHaveLength(1);
    expect((await multipart(s.other.client, '/inspections/record', { clientId, elevatorId: s.e.id, inspectedOn: TODAY, labelColor: 'YELLOW' })).body.code).toBe('DUPLICATE_CLIENT_ID');

    expect((await owner.get(`/elevators/${s.e.id}`)).body).toMatchObject({ labelColor: 'NONE', labelValidUntil: null });
    expect(await notes(s.office.client, 'inspection.pending_approval')).toHaveLength(1);
    // Teknisyen onaylayamaz; başka teknisyen kaydı göremez; listede yalnızca kendi kapsamı.
    expect((await s.tech.client.post(`/inspections/${rec.body.id}/approve`, {})).status).toBe(403);
    expect((await s.other.client.get(`/inspections/${rec.body.id}`)).status).toBe(404);
    expect((await s.other.client.get('/inspections')).body.items).toHaveLength(0);
    expect((await s.tech.client.get('/inspections')).body.items).toHaveLength(1);
    expect((await s.other.client.get('/inspections/overview')).body.items).toHaveLength(0);
    expect((await s.office.client.get('/inspections?status=PENDING_APPROVAL')).body.counts.pendingApproval).toBe(1);

    // Ofis tamamlar (kuruluş adı) ve onaylar: sarıda kusur giderme son tarihi denetim + 120 gün (kırmızıda 60).
    const pending = (await s.office.client.get(`/inspections/${rec.body.id}`)).body;
    const done = await s.office.client.patch(`/inspections/${rec.body.id}`, { bodyName: 'Örnek Muayene', version: pending.version });
    expect(done.status).toBe(200);
    const ok = await s.office.client.post(`/inspections/${rec.body.id}/approve`, {});
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ status: 'APPROVED', bodyName: 'Örnek Muayene', fixDeadline: addDays(TODAY, 120), fixState: 'OPEN' });
    expect((await s.office.client.post(`/inspections/${rec.body.id}/approve`, {})).body.code).toBe('INSPECTION_ALREADY_APPROVED');
    expect((await owner.get(`/elevators/${s.e.id}`)).body).toMatchObject({ labelColor: 'YELLOW', labelDate: TODAY, labelValidUntil: addYears(TODAY, 1), labelFixDeadline: addDays(TODAY, 120) });
    expect(await notes(owner, 'inspection.bad_label')).toHaveLength(1);

    // Randevuya atanan (bakım teknisyeni olmayan) teknisyen kayıt girebilir.
    const appt = await s.office.client.post('/inspections/appointments', { elevatorId: s.e2.id, plannedOn: TODAY, technicianId: s.other.id });
    expect(appt.status).toBe(201);
    expect(await notes(s.other.client, 'inspection.appointment_assigned')).toHaveLength(1);
    const r2 = await multipart(s.other.client, '/inspections/record', { clientId: uuid(), elevatorId: s.e2.id, inspectedOn: TODAY, labelColor: 'GREEN' });
    expect(r2.status).toBe(201);
    // Kayıt girilince randevu kendiliğinden "Yapıldı".
    expect((await s.office.client.get(`/inspections/appointments/${appt.body.id}`)).body).toMatchObject({ status: 'DONE', inspection: { id: r2.body.id } });
  });

  it('K5: onaylı kayıt gerekçeli düzeltmeyle değişir; eski değer işlem geçmişinde kalır, kayıt silinmez', async () => {
    const s = await setup();
    const r = await officeRecord(s.office.client, { elevatorId: s.e.id, inspectedOn: addDays(TODAY, -10), labelColor: 'BLUE' });
    expect((await s.office.client.patch(`/inspections/${r.id}`, { labelColor: 'GREEN', version: r.version })).body.code).toBe('INSPECTION_APPROVED_USE_CORRECTION');
    expect((await s.office.client.post(`/inspections/${r.id}/correct`, { labelColor: 'GREEN', version: r.version })).status).toBe(422);
    expect((await s.tech.client.post(`/inspections/${r.id}/correct`, { labelColor: 'GREEN', reason: 'yanlış renk', version: r.version })).status).toBe(403);
    const c = await s.office.client.post(`/inspections/${r.id}/correct`, { labelColor: 'GREEN', reason: 'Renk yanlış girilmiş', version: r.version });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ id: r.id, number: r.number, labelColor: 'GREEN', corrected: true, correction: { count: 1, lastReason: 'Renk yanlış girilmiş' }, version: r.version + 1 });
    const h = c.body.history.find((x: { action: string }) => x.action === 'inspection.correct');
    expect(h).toMatchObject({ before: { labelColor: 'BLUE' }, after: { labelColor: 'GREEN', reason: 'Renk yanlış girilmiş' } });
    expect((await owner.get(`/elevators/${s.e.id}`)).body.labelColor).toBe('GREEN');
    // Eski sürümle düzeltme 409; veritabanında doğrudan değişiklik tetikleyiciyle reddedilir.
    expect((await s.office.client.post(`/inspections/${r.id}/correct`, { labelColor: 'BLUE', reason: 'tekrar', version: r.version })).status).toBe(409);
    await expect(sql(`UPDATE inspection SET label_color = 'RED' WHERE id = $1`, [r.id])).rejects.toThrow(/INSPECTION_LOCKED/);
    expect(await sql(`SELECT 1 FROM inspection WHERE id = $1`, [r.id])).toHaveLength(1);
  });

  it('K6/K7 ve takip: kusurlardan revizyon teklifi (EN 81-20 maddeleri renkleriyle), teklif gönderilince "Teklif verildi"; takip denetimi bağlanır', async () => {
    const s = await setup();
    const y = await officeRecord(s.office.client, { elevatorId: s.e.id, inspectedOn: addDays(TODAY, -5), labelColor: 'YELLOW' });
    expect(y.fixDeadline).toBe(addDays(TODAY, 115));
    const [i1, i2] = [DEFAULT_EN81_ITEMS[0]!, DEFAULT_EN81_ITEMS[1]!];
    const d = await s.office.client.post(`/inspections/${y.id}/defects`, {
      defects: [{ en81ItemId: i1.id, color: 'RED', note: 'iç not' }, { en81ItemId: i2.id }, { title: 'Kuyu aydınlatması', responsibility: 'CUSTOMER', color: 'BLUE' }],
    });
    expect(d.status).toBe(201);
    expect(d.body.defects).toHaveLength(3);
    expect(d.body.defects[0]).toMatchObject({ title: i1.title, group: i1.group, color: 'RED', responsibility: 'OURS', status: 'OPEN' });
    expect(d.body.defects[1]).toMatchObject({ color: i2.color });
    const ids = d.body.defects.map((x: { id: string }) => x.id);

    // Teknisyen ve teklif yetkisi olmayan teklif hazırlayamaz.
    expect((await s.tech.client.post(`/inspections/${y.id}/revision-quote`, { defectIds: ids.slice(0, 2) })).status).toBe(403);
    const q = await s.office.client.post(`/inspections/${y.id}/revision-quote`, { defectIds: ids.slice(0, 2) });
    expect(q.status).toBe(201);
    const quote = (await owner.get(`/quotes/${q.body.quoteId}`)).body;
    expect(quote).toMatchObject({ type: 'REVISION', status: 'DRAFT', customer: { id: s.c.id }, building: { id: s.b.id } });
    expect(quote.lines).toHaveLength(0);
    expect(quote.en81Items.map((x: { itemId: string | null; color: string }) => [x.itemId, x.color])).toEqual([
      [i1.id, 'RED'],
      [i2.id, i2.color],
    ]);
    let detail = (await s.office.client.get(`/inspections/${y.id}`)).body;
    expect(detail.defects.slice(0, 2).map((x: { status: string; quote: { id: string } }) => [x.status, x.quote.id])).toEqual([
      ['OPEN', q.body.quoteId],
      ['OPEN', q.body.quoteId],
    ]);
    // Aynı kusurdan ikinci teklif: uyarı (409), onaylanırsa açılır.
    const dup = await s.office.client.post(`/inspections/${y.id}/revision-quote`, { defectIds: [ids[0]] });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('DEFECT_ALREADY_QUOTED');
    // Teklif (fiyat girilip) gönderilince bağlı kusurlar "Teklif verildi".
    await owner.patch(`/quotes/${q.body.quoteId}`, { lines: [{ name: 'Revizyon işçiliği', quantity: '1', unitPrice: '1000' }], version: quote.version });
    expect((await owner.post(`/quotes/${q.body.quoteId}/send`)).status).toBe(201);
    detail = (await s.office.client.get(`/inspections/${y.id}`)).body;
    expect(detail.defects.map((x: { status: string }) => x.status)).toEqual(['QUOTED', 'QUOTED', 'OPEN']);
    // "Müşteri yaptırmıyor" gerekçe ister; giderildi işareti.
    expect((await s.office.client.patch(`/inspections/${y.id}/defects/${ids[2]}`, { status: 'DECLINED' })).status).toBe(422);
    const dec = await s.office.client.patch(`/inspections/${y.id}/defects/${ids[2]}`, { status: 'DECLINED', declineReason: 'Yönetim kabul etmedi' });
    expect(dec.body.defects[2]).toMatchObject({ status: 'DECLINED', declineReason: 'Yönetim kabul etmedi' });
    expect((await s.office.client.post(`/inspections/${y.id}/revision-quote`, { defectIds: [ids[2]] })).body.code).toBe('DEFECT_NOT_OPEN');

    // Takip denetimi: listede "takip bekliyor"; takip kaydı önceki sarı kayda bağlanır ve listeden çıkar.
    expect((await s.office.client.get('/inspections/overview?followUp=true')).body.items.map((x: { elevator: { id: string } }) => x.elevator.id)).toEqual([s.e.id]);
    expect((await multipart(s.office.client, '/inspections', { elevatorId: s.e2.id, kind: 'FOLLOW_UP', inspectedOn: TODAY, labelColor: 'GREEN' })).body.code).toBe('FOLLOW_UP_TARGET_INVALID');
    const f = await officeRecord(s.office.client, { elevatorId: s.e.id, kind: 'FOLLOW_UP', inspectedOn: TODAY, labelColor: 'GREEN' });
    expect(f).toMatchObject({ kind: 'FOLLOW_UP', followsInspection: { id: y.id, number: y.number } });
    expect((await s.office.client.get(`/inspections/${y.id}`)).body.followUps.map((x: { id: string }) => x.id)).toEqual([f.id]);
    expect((await s.office.client.get('/inspections/overview?followUp=true')).body.items).toHaveLength(0);
    expect((await owner.get(`/elevators/${s.e.id}`)).body.labelColor).toBe('GREEN');
  });

  it('K9: kırmızı etiket onaylanınca "kullanım dışı?" sorulur; evet denmedikçe çalışma durumu değişmez', async () => {
    const s = await setup();
    const r = await officeRecord(s.office.client, { elevatorId: s.e.id, inspectedOn: TODAY, labelColor: 'RED' });
    expect(r).toMatchObject({ askOutOfService: true, elevatorRunState: 'WORKING' });
    expect((await owner.get(`/elevators/${s.e.id}`)).body.runState).toBe('WORKING');
    const o = await s.office.client.post(`/inspections/${r.id}/out-of-service`, {});
    expect(o.body).toMatchObject({ askOutOfService: false, elevatorRunState: 'NOT_WORKING' });
    expect((await owner.get(`/elevators/${s.e.id}`)).body.runState).toBe('NOT_WORKING');
  });
});

describe('Aşama 9 — randevular', () => {
  it('randevu: SMS seçilirse bina yöneticisine gider; erteleme ve gerekçeli iptal; asansör başına tek açık randevu', async () => {
    const s = await setup();
    const prev = (await s.office.client.get(`/inspections/appointments/sms-preview?elevatorId=${s.e.id}`)).body;
    expect(prev).toMatchObject({ sms: true });
    const a = await s.office.client.post('/inspections/appointments', { elevatorId: s.e.id, plannedOn: addDays(TODAY, 3), timeWindow: '10:00-12:00', bodyName: 'Örnek', notifyManager: true });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ status: 'PLANNED', smsSent: true, plannedOn: addDays(TODAY, 3) });
    await flush(app);
    expect(sms(app).outbox.filter((m) => m.phone === '+905329998877' && m.text.includes('10:00-12:00'))).toHaveLength(1);
    expect((await s.office.client.post('/inspections/appointments', { elevatorId: s.e.id, plannedOn: addDays(TODAY, 4) })).body.code).toBe('APPOINTMENT_EXISTS');
    expect((await s.office.client.post('/inspections/appointments', { elevatorId: s.e2.id, plannedOn: addDays(TODAY, -1) })).status).toBe(422);
    expect((await s.tech.client.post('/inspections/appointments', { elevatorId: s.e2.id, plannedOn: TODAY })).status).toBe(403);
    const p = await s.office.client.post(`/inspections/appointments/${a.body.id}/postpone`, { plannedOn: addDays(TODAY, 10), version: a.body.version });
    expect(p.body).toMatchObject({ status: 'POSTPONED', plannedOn: addDays(TODAY, 10), postponedFrom: addDays(TODAY, 3), smsSent: false });
    // Erteleme tarihinden önceki kayıt randevuyu kapatmaz.
    await officeRecord(s.office.client, { elevatorId: s.e.id, inspectedOn: TODAY, labelColor: 'GREEN' });
    expect((await s.office.client.get(`/inspections/appointments/${a.body.id}`)).body.status).toBe('POSTPONED');
    expect((await s.office.client.post(`/inspections/appointments/${a.body.id}/cancel`, {})).status).toBe(422);
    const c = await s.office.client.post(`/inspections/appointments/${a.body.id}/cancel`, { reason: 'Kuruluş gelemedi' });
    expect(c.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Kuruluş gelemedi' });
    expect((await s.office.client.post(`/inspections/appointments/${a.body.id}/cancel`, { reason: 'tekrar iptal' })).body.code).toBe('APPOINTMENT_CLOSED');
    // Carinin SMS ayarı kapalıysa SMS gitmez.
    await owner.patch(`/customers/${s.c.id}`, { smsEnabled: false, version: (await owner.get(`/customers/${s.c.id}`)).body.version });
    const b = await s.office.client.post('/inspections/appointments', { elevatorId: s.e2.id, plannedOn: TODAY, notifyManager: true });
    expect(b.body.smsSent).toBe(false);
    expect((await s.office.client.get('/inspections/appointments?status=active')).body.map((x: { id: string }) => x.id)).toEqual([b.body.id]);
  });
});

describe('Aşama 9 — taramalar', () => {
  it('K1/K2/K11: eşik bildirimi bir kez ve toplu; müşteri SMS\'i yalnızca SMS açık ve randevusuzken; montajdaki ve arşivdeki asansör taranmaz', async () => {
    const s = await setup();
    const c2 = (await owner.post('/customers', { name: 'SMS Kapalı', phone: '0532 222 00 00', smsEnabled: false })).body;
    const b2 = (await owner.post('/buildings', { customerId: c2.id, name: 'B Blok', managerPhone: '0532 888 77 66' })).body;
    const e3 = (await owner.post('/elevators', { buildingId: b2.id, name: 'C' })).body;
    const e4 = (await owner.post('/elevators', { buildingId: s.b.id, name: 'Montajda' })).body;
    const e5 = (await owner.post('/elevators', { buildingId: s.b.id, name: 'Arşivde' })).body;
    const e6 = (await owner.post('/elevators', { buildingId: s.b.id, name: 'Randevulu' })).body;
    const rec = (elevatorId: string, days: number) => officeRecord(s.office.client, { elevatorId, inspectedOn: addDays(TODAY, -300), labelColor: 'GREEN', validUntil: addDays(TODAY, days) });
    await rec(s.e.id, 60);
    await rec(s.e2.id, 30);
    await rec(e3.id, 30);
    await rec(e4.id, 30);
    await rec(e5.id, 7);
    await rec(e6.id, 30);
    await sql(`UPDATE elevator SET lifecycle = 'INSTALLING' WHERE id = $1`, [e4.id]);
    await owner.post(`/elevators/${e5.id}/archive`);
    await s.office.client.post('/inspections/appointments', { elevatorId: e6.id, plannedOn: addDays(TODAY, 5), technicianId: s.tech.id });

    const r1 = await svc().scan();
    expect(r1).toMatchObject({ digests: 1, labelItems: 4, sms: 1 });
    const n = await notes(s.office.client, 'inspection.label_due');
    expect(n).toHaveLength(1);
    expect(n[0].data.count).toBe(4);
    const items = n[0].data.items as { elevatorId: string; kind: string; hasAppointment: boolean }[];
    expect(items.map((i) => i.elevatorId).sort()).toEqual([s.e.id, s.e2.id, e3.id, e6.id].sort());
    expect(items.find((i) => i.elevatorId === s.e.id)!.kind).toBe('D60');
    expect(items.find((i) => i.elevatorId === e6.id)).toMatchObject({ kind: 'D30', hasAppointment: true });
    // Yalnızca SMS'i açık ve randevusuz carinin yöneticisine.
    await flush(app);
    expect(sms(app).outbox.filter((m) => m.text.includes('etiket')).map((m) => m.phone)).toEqual(['+905329998877']);
    // Aynı gün tekrar: ikinci bildirim ve SMS yok.
    expect(await svc().scan()).toMatchObject({ digests: 0, labelItems: 0, sms: 0 });
    expect(await notes(s.office.client, 'inspection.label_due')).toHaveLength(1);
    // Ertesi gün yeni eşik yoksa bildirim yok; 30 güne inince (D30) yeniden.
    expect((await svc().scan(new Date(Date.now() + 86_400_000))).digests).toBe(0);
    const later = await svc().scan(new Date(Date.now() + 31 * 86_400_000));
    expect(later.digests).toBe(1);
    expect(await sql(`SELECT kind FROM inspection_reminder WHERE elevator_id = $1 ORDER BY kind`, [e4.id])).toHaveLength(0);
    expect(await sql(`SELECT kind FROM inspection_reminder WHERE elevator_id = $1 ORDER BY kind`, [e5.id])).toHaveLength(0);
  });

  it('kusur giderme son tarihi: 15 gün kala ve geçince ofise bir kez; randevu hatırlatması ve "sonuç girilmedi"; haftalık özet', async () => {
    const s = await setup();
    await officeRecord(s.office.client, { elevatorId: s.e.id, inspectedOn: addDays(TODAY, -50), labelColor: 'YELLOW', fixDeadline: addDays(TODAY, 10) });
    await officeRecord(s.office.client, { elevatorId: s.e2.id, inspectedOn: addDays(TODAY, -70), labelColor: 'RED', fixDeadline: addDays(TODAY, -1), validUntil: addDays(TODAY, -2) });
    const r = await svc().scan();
    expect(r).toMatchObject({ fixSoon: 1, fixOverdue: 1 });
    expect(await svc().scan()).toMatchObject({ fixSoon: 0, fixOverdue: 0 });
    expect(await notes(s.office.client, 'inspection.fix_due')).toHaveLength(1);
    expect(await notes(s.office.client, 'inspection.fix_overdue')).toHaveLength(1);

    const e7 = (await owner.post('/elevators', { buildingId: s.b.id, name: 'Yarın' })).body;
    const e8 = (await owner.post('/elevators', { buildingId: s.b.id, name: 'Geçti' })).body;
    await s.office.client.post('/inspections/appointments', { elevatorId: e7.id, plannedOn: addDays(TODAY, 1), technicianId: s.tech.id });
    const past = await s.office.client.post('/inspections/appointments', { elevatorId: e8.id, plannedOn: TODAY });
    await sql(`UPDATE inspection_appointment SET planned_on = $1 WHERE id = $2`, [addDays(TODAY, -3), past.body.id]);
    expect(await svc().scan()).toMatchObject({ appointmentReminders: 1, noResult: 1 });
    expect(await svc().scan()).toMatchObject({ appointmentReminders: 0, noResult: 0 });
    expect(await notes(s.tech.client, 'inspection.appointment_reminder')).toHaveLength(1);
    expect(await notes(s.office.client, 'inspection.no_result')).toHaveLength(1);

    // Haftalık özet (pazartesi): süresi geçmiş ve randevusuz asansörler.
    let monday = TODAY;
    while (new Date(`${monday}T12:00:00Z`).getUTCDay() !== 1) monday = addDays(monday, 1);
    const at = new Date(`${monday}T09:00:00+03:00`);
    expect((await svc().scan(at)).weekly).toBe(1);
    expect((await svc().scan(at)).weekly).toBe(0);
    const w = await notes(s.office.client, 'inspection.weekly_expired');
    expect(w[0].data.items.map((i: { elevatorId: string }) => i.elevatorId)).toContain(s.e2.id);
  });
});

describe('Aşama 9 — portal, başlangıç kaydı, iş emri, firma ayrımı', () => {
  it('K10: bina yöneticisi onaylı kayıtları, raporları ve kusurları iç bilgiler olmadan görür; görevli/sakin yalnızca etiketi', async () => {
    const s = await setup();
    const r = await officeRecord(s.office.client, { elevatorId: s.e.id, inspectedOn: TODAY, labelColor: 'YELLOW', note: 'Gizli iç not' });
    const d = await s.office.client.post(`/inspections/${r.id}/defects`, { defects: [{ title: 'Kapı kilidi', note: 'iç' }, { title: 'Aydınlatma', responsibility: 'CUSTOMER' }] });
    await s.office.client.patch(`/inspections/${r.id}/defects/${d.body.defects[1].id}`, { status: 'DECLINED', declineReason: 'Bütçe yok' });
    const pend = await multipart(s.tech.client, '/inspections/record', { clientId: uuid(), elevatorId: s.e.id, inspectedOn: TODAY, labelColor: 'GREEN' });
    expect(pend.status).toBe(201);
    await s.office.client.post('/inspections/appointments', { elevatorId: s.e2.id, plannedOn: addDays(TODAY, 5), timeWindow: 'Öğleden sonra' });

    const manager = await portalUser('BUILDING', s.b.id, 'building_manager', '0532 700 00 01');
    const staff = await portalUser('BUILDING', s.b.id, 'building_staff', '0532 700 00 02');
    const resident = await portalUser('BUILDING', s.b.id, 'resident', '0532 700 00 03');
    const list = await manager.get(`/portal/inspections?elevatorId=${s.e.id}`);
    expect(list.status).toBe(200);
    expect(list.body.map((x: { id: string }) => x.id)).toEqual([r.id]);
    const one = (await manager.get(`/portal/inspections/${r.id}`)).body;
    expect(one).toMatchObject({ number: r.number, labelColor: 'YELLOW', defects: [{ title: 'Kapı kilidi', status: 'OPEN' }, { title: 'Aydınlatma', status: 'DECLINED' }] });
    expect(hasKey(one, INTERNAL_KEYS)).toBeNull();
    expect(JSON.stringify(list.body)).not.toContain('Gizli iç not');
    expect(JSON.stringify(list.body)).not.toContain('Bütçe yok');
    expect((await manager.get(`/portal/inspections/${r.id}/files/${one.files[0].id}`)).status).toBe(200);
    expect((await manager.get(`/portal/inspections/${pend.body.id}`)).status).toBe(404);
    // Asansör sayfası: yönetici randevuyu da görür; görevli/sakin yalnızca renk, bitiş ve durum.
    const mEl = (await manager.get(`/portal/elevators/${s.e2.id}`)).body;
    expect(mEl.inspectionAppointment).toMatchObject({ plannedOn: addDays(TODAY, 5), timeWindow: 'Öğleden sonra' });
    const rEl = (await resident.get(`/portal/elevators/${s.e.id}`)).body;
    expect(rEl).toMatchObject({ labelColor: 'YELLOW', labelValidUntil: addYears(TODAY, 1), labelStatus: 'VALID' });
    expect('inspectionAppointment' in rEl).toBe(false);
    for (const c of [staff, resident]) {
      expect((await c.get('/portal/inspections')).status).toBe(403);
      expect((await c.get(`/portal/inspections/${r.id}`)).status).toBe(403);
      expect((await c.get(`/portal/inspections/${r.id}/files/${one.files[0].id}`)).status).toBe(403);
      expect((await c.get('/inspections')).status).toBe(403);
    }
    expect((await manager.get('/inspections')).status).toBe(403);
    // Kapsam dışı bina: 404.
    const c2 = (await owner.post('/customers', { name: 'Başka Site' })).body;
    const b2 = (await owner.post('/buildings', { customerId: c2.id, name: 'X Blok' })).body;
    const ex = (await owner.post('/elevators', { buildingId: b2.id, name: 'X' })).body;
    const rx = await officeRecord(s.office.client, { elevatorId: ex.id, inspectedOn: TODAY, labelColor: 'GREEN' });
    expect((await manager.get(`/portal/inspections/${rx.id}`)).status).toBe(404);
    expect((await manager.get(`/portal/inspections?elevatorId=${ex.id}`)).status).toBe(404);
  });

  it('K13: başlangıç kaydı kartta etiket bilgisi olan asansör için bir kez oluşur; tekrar çalıştırmak mükerrer açmaz', async () => {
    const s = await setup();
    const withLabel = (await owner.post('/elevators', { buildingId: s.b.id, name: 'Etiketli', labelColor: 'BLUE', labelDate: '2026-03-01', labelValidUntil: '2027-03-01' })).body;
    const base = await sql(`SELECT number, kind, source, status, label_color, inspected_on::text AS d, valid_until::text AS v FROM inspection WHERE elevator_id = $1`, [withLabel.id]);
    expect(base).toEqual([{ number: expect.stringMatching(/^DNT-/), kind: 'BASELINE', source: 'BASELINE', status: 'APPROVED', label_color: 'BLUE', d: '2026-03-01', v: '2027-03-01' }]);
    expect((await owner.get(`/elevators/${withLabel.id}`)).body).toMatchObject({ labelColor: 'BLUE', labelDate: '2026-03-01', labelValidUntil: '2027-03-01' });
    // Eski veriyle (Liftdesk) gelmiş etiket: aktarım bir kez kayıt açar.
    await sql(`UPDATE elevator SET label_color = 'GREEN', label_valid_until = '2027-05-05' WHERE id = $1`, [s.e2.id]);
    expect(await svc().baseline(tenantId)).toBe(1);
    expect(await svc().baseline(tenantId)).toBe(0);
    expect(await sql(`SELECT 1 FROM inspection WHERE elevator_id = $1`, [s.e2.id])).toHaveLength(1);
    const ov = (await owner.get(`/inspections?elevatorId=${s.e2.id}`)).body.items[0];
    expect(ov).toMatchObject({ kind: 'BASELINE', source: 'BASELINE', inspectedOn: null, validUntil: '2027-05-05', fileCount: 0 });
  });

  it('K12: iş emrindeki kuruluş muayenesi tek bir denetim kaydı yazar; tekrar kaydedilince aynı kayıt güncellenir', async () => {
    const s = await setup();
    await owner.patch(`/elevators/${s.e.id}`, { driveType: 'TRACTION_MR', version: (await owner.get(`/elevators/${s.e.id}`)).body.version });
    const w = (await owner.post('/work-orders', { type: 'REVISION', customerId: s.c.id, buildingId: s.b.id, elevatorIds: [s.e.id], title: 'Revizyon', reason: 'Denetim sonrası' })).body;
    expect((await owner.post(`/work-orders/${w.id}/inspection/start`, {})).status).toBe(201);
    const nb = await multipart(owner, `/work-orders/${w.id}/inspection/notified-body`, { date: TODAY, bodyName: 'Örnek Muayene', result: 'GREEN' }, 1, 'document');
    expect(nb.status).toBe(201);
    expect(nb.body.inspection.notifiedBody).toMatchObject({ bodyName: 'Örnek Muayene', result: 'GREEN', inspectionStatus: 'APPROVED' });
    const rows = await sql(`SELECT id, source, status, label_color FROM inspection WHERE work_order_id = $1`, [w.id]);
    expect(rows).toEqual([{ id: expect.any(String), source: 'WORK_ORDER', status: 'APPROVED', label_color: 'GREEN' }]);
    expect((await owner.get(`/elevators/${s.e.id}`)).body).toMatchObject({ labelColor: 'GREEN', labelValidUntil: addYears(TODAY, 1) });
    // Dosya iş emri ve denetim kaydından okunur.
    const fileId = nb.body.inspection.notifiedBody.documentFileId;
    expect((await owner.get(`/work-orders/${w.id}/files/${fileId}`)).status).toBe(200);
    expect((await owner.get(`/inspections/${rows[0].id}/files/${fileId}`)).status).toBe(200);
    const again = await multipart(owner, `/work-orders/${w.id}/inspection/notified-body`, { date: TODAY, bodyName: 'Örnek Muayene', result: 'BLUE' }, 0, 'document');
    expect(again.status).toBe(201);
    expect(await sql(`SELECT label_color FROM inspection WHERE work_order_id = $1`, [w.id])).toEqual([{ label_color: 'BLUE' }]);
    expect(await sql(`SELECT 1 FROM inspection WHERE elevator_id = $1`, [s.e.id])).toHaveLength(1);
    expect((await owner.get(`/inspections/${rows[0].id}`)).body).toMatchObject({ workOrder: { id: w.id }, labelColor: 'BLUE', correction: { count: 1 } });
  });

  it('firma ayrımı ve ayarlar: başka firma kaydı görmez; ayarları teknisyen değiştiremez', async () => {
    const s = await setup();
    const r = await officeRecord(s.office.client, { elevatorId: s.e.id, inspectedOn: TODAY, labelColor: 'GREEN' });
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/inspections/${r.id}`)).status).toBe(404);
    expect((await other.get('/inspections')).body.items).toHaveLength(0);
    expect((await other.get('/inspections/overview')).body.items).toHaveLength(0);
    const db = new pg.Client({ connectionString: process.env.APP_DATABASE_URL });
    await db.connect();
    try {
      const otherTenant = (await sql(`SELECT id FROM tenant WHERE slug = 'baska'`))[0].id;
      await db.query(`SELECT set_config('app.tenant_id', $1, false)`, [otherTenant]);
      expect((await db.query('SELECT id FROM inspection')).rows).toHaveLength(0);
      expect((await db.query('SELECT id FROM inspection_file')).rows).toHaveLength(0);
    } finally {
      await db.end();
    }

    const def = (await s.tech.client.get('/settings/inspections')).body;
    expect(def).toEqual({ reminderDays: [60, 30, 7], customerSmsDays: 30, yellowFixDays: 120, redFixDays: 60, followUpWarnDays: 15, bodies: [], districtBodies: {} });
    expect((await s.tech.client.put('/settings/inspections', def)).status).toBe(403);
    const upd = await s.office.client.put('/settings/inspections', { ...def, reminderDays: [7, 90, 30], bodies: ['Örnek Muayene A.Ş.'] });
    expect(upd.status).toBe(200);
    expect(upd.body.reminderDays).toEqual([90, 30, 7]);
    expect((await s.office.client.put('/settings/inspections', { ...def, yellowFixDays: 0 })).status).toBe(422);
    expect((await s.office.client.put('/settings/inspections', { ...def, redFixDays: 400 })).status).toBe(422);
    const portal = await portalUser('BUILDING', s.b.id, 'resident', '0532 700 00 09');
    expect((await portal.get('/settings/inspections')).status).toBe(403);
  });

  it('ilçe → muayene kuruluşu eşlemesi kaydedilir; listeden çıkan kuruluşun eşlemesi temizlenir; teknisyen değiştiremez', async () => {
    const s = await setup();
    const def = (await s.office.client.get('/settings/inspections')).body;
    const body = { ...def, bodies: ['Netaş Belgelendirme', 'RoyalCert Belgelendirme'], districtBodies: { Nilüfer: 'Netaş Belgelendirme', Kestel: 'RoyalCert Belgelendirme', Gemlik: '' } };
    // Teknisyende settings.manage / inspection.manage yok: kaydedemez, ayar değişmez.
    expect((await s.tech.client.put('/settings/inspections', body)).status).toBe(403);
    expect((await s.tech.client.get('/settings/inspections')).body.districtBodies).toEqual({});

    const upd = await s.office.client.put('/settings/inspections', body);
    expect(upd.status).toBe(200);
    expect(upd.body.districtBodies).toEqual({ Nilüfer: 'Netaş Belgelendirme', Kestel: 'RoyalCert Belgelendirme' });
    // Teknisyen okur (saha formunda kuruluş ilçeye göre gelir).
    expect((await s.tech.client.get('/settings/inspections')).body.districtBodies).toEqual({ Nilüfer: 'Netaş Belgelendirme', Kestel: 'RoyalCert Belgelendirme' });

    const removed = await s.office.client.put('/settings/inspections', { ...upd.body, bodies: ['Netaş Belgelendirme'] });
    expect(removed.status).toBe(200);
    expect(removed.body.districtBodies).toEqual({ Nilüfer: 'Netaş Belgelendirme' });
    expect((await s.office.client.put('/settings/inspections', { ...upd.body, districtBodies: { ['x'.repeat(61)]: 'Netaş Belgelendirme' } })).status).toBe(422);

    // Genel görünümde binanın ilçesi döner (randevu penceresinde kuruluş ilçeye göre seçilir).
    await sql(`UPDATE building SET district = 'Nilüfer' WHERE id = $1`, [s.b.id]);
    const ov = (await s.office.client.get('/inspections/overview')).body;
    expect(ov.items.find((r: { elevator: { id: string } }) => r.elevator.id === s.e.id).building.district).toBe('Nilüfer');
  });
});

describe('Mevzuat turu — kusur giderme süresi renge göre, kusurlu etiket önce', () => {
  type Row = { elevator: { id: string; labelColor: string; labelStatus: string; labelFixDeadline: string | null; fixDaysLeft: number | null }; fixDeadline: string | null };

  it('sarı 120, kırmızı 60 gün (ayrı ayar); ayar değişince yeni kayıtlara uygulanır; renk düzeltilince son tarih yeni renge göre', async () => {
    const s = await setup();
    const y = await officeRecord(s.office.client, { elevatorId: s.e.id, inspectedOn: addDays(TODAY, -10), labelColor: 'YELLOW' });
    expect(y.fixDeadline).toBe(addDays(TODAY, 110));
    const r = await officeRecord(s.office.client, { elevatorId: s.e2.id, inspectedOn: addDays(TODAY, -10), labelColor: 'RED' });
    expect(r.fixDeadline).toBe(addDays(TODAY, 50));
    // Asansör kartı: renk ve kusur giderme son tarihi (önbellek).
    expect((await owner.get(`/elevators/${s.e2.id}`)).body).toMatchObject({ labelColor: 'RED', labelFixDeadline: addDays(TODAY, 50) });

    const def = (await s.office.client.get('/settings/inspections')).body;
    // Teknisyen süreleri değiştiremez.
    expect((await s.tech.client.put('/settings/inspections', { ...def, redFixDays: 30 })).status).toBe(403);
    const upd = await s.office.client.put('/settings/inspections', { ...def, yellowFixDays: 90, redFixDays: 30 });
    expect(upd.body).toMatchObject({ yellowFixDays: 90, redFixDays: 30 });
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'settings.inspection' ORDER BY created_at DESC LIMIT 1`);
    expect(audit[0].after).toMatchObject({ yellowFixDays: 90, redFixDays: 30 });

    const e3 = (await owner.post('/elevators', { buildingId: s.b.id, name: 'C Asansör' })).body;
    expect((await officeRecord(s.office.client, { elevatorId: e3.id, inspectedOn: TODAY, labelColor: 'RED' })).fixDeadline).toBe(addDays(TODAY, 30));
    // Sarı kayıt kırmızıya düzeltilir: son tarih elle verilmediyse kırmızı süresiyle yeniden yazılır.
    const c = await s.office.client.post(`/inspections/${y.id}/correct`, { labelColor: 'RED', reason: 'Renk yanlış', version: y.version });
    expect(c.status).toBe(201);
    expect(c.body.fixDeadline).toBe(addDays(TODAY, 20));
    expect((await owner.get(`/elevators/${s.e.id}`)).body).toMatchObject({ labelColor: 'RED', labelFixDeadline: addDays(TODAY, 20) });
    // Yeşile düzeltilince karttaki son tarih kalkar.
    const g = await s.office.client.post(`/inspections/${y.id}/correct`, { labelColor: 'GREEN', reason: 'Takipte yeşil', version: c.body.version });
    expect(g.body.fixDeadline).toBeNull();
    expect((await owner.get(`/elevators/${s.e.id}`)).body.labelFixDeadline).toBeNull();
  });

  it('etiket listesi: kırmızı en üstte, sonra sarı, sonra bitişe göre; kırmızı "Geçerli" değil kusur son tarihiyle döner; sayfalama satır kaçırmaz', async () => {
    const s = await setup();
    const mk = async (name: string) => (await owner.post('/elevators', { buildingId: s.b.id, name })).body as { id: string };
    const green = s.e;
    const blueSoon = s.e2;
    const yellow = await mk('Sarı');
    const red = await mk('Kırmızı');
    const redOver = await mk('Kırmızı geçti');
    const none = await mk('Etiketsiz');
    await officeRecord(s.office.client, { elevatorId: green.id, inspectedOn: addDays(TODAY, -30), labelColor: 'GREEN' });
    await officeRecord(s.office.client, { elevatorId: blueSoon.id, inspectedOn: addDays(TODAY, -340), labelColor: 'BLUE' });
    await officeRecord(s.office.client, { elevatorId: yellow.id, inspectedOn: addDays(TODAY, -20), labelColor: 'YELLOW' });
    await officeRecord(s.office.client, { elevatorId: red.id, inspectedOn: addDays(TODAY, -2), labelColor: 'RED' });
    await officeRecord(s.office.client, { elevatorId: redOver.id, inspectedOn: addDays(TODAY, -70), labelColor: 'RED' });

    const ov = (await s.office.client.get('/inspections/overview')).body;
    const ids = ov.items.map((x: Row) => x.elevator.id);
    expect(ids).toEqual([redOver.id, red.id, yellow.id, blueSoon.id, green.id, none.id]);
    const byId = new Map<string, Row>(ov.items.map((x: Row) => [x.elevator.id, x]));
    expect(byId.get(red.id)!.elevator).toMatchObject({ labelColor: 'RED', labelFixDeadline: addDays(TODAY, 58), fixDaysLeft: 58 });
    expect(byId.get(redOver.id)!.elevator).toMatchObject({ labelFixDeadline: addDays(TODAY, -10), fixDaysLeft: -10 });
    expect(byId.get(yellow.id)!.elevator).toMatchObject({ labelFixDeadline: addDays(TODAY, 100), fixDaysLeft: 100 });
    expect(byId.get(green.id)!.elevator).toMatchObject({ labelFixDeadline: null, fixDaysLeft: null });

    // Küçük sayfalarla aynı sıra, mükerrersiz ve eksiksiz.
    const paged: string[] = [];
    let cursor = '';
    for (let i = 0; i < 10; i++) {
      const p = (await s.office.client.get(`/inspections/overview?limit=2${cursor ? `&cursor=${cursor}` : ''}`)).body;
      paged.push(...p.items.map((x: Row) => x.elevator.id));
      if (!p.nextCursor) break;
      cursor = p.nextCursor;
    }
    expect(paged).toEqual(ids);

    // Teknisyen yalnızca kendi kapsamını görür (sıra kuralı kapsamı genişletmez).
    expect((await s.tech.client.get('/inspections/overview')).body.items.map((x: Row) => x.elevator.id)).toEqual([green.id]);
    expect((await s.other.client.get('/inspections/overview')).body.items).toHaveLength(0);
  });

  it('başlangıç kaydı: kartta kırmızı etiket ve tarih varsa kusur son tarihi renge göre yazılır', async () => {
    const s = await setup();
    const labelDate = addDays(TODAY, -20);
    const e = await owner.post('/elevators', { buildingId: s.b.id, name: 'Aktarılan', labelColor: 'RED', labelDate, labelValidUntil: addYears(labelDate, 1) });
    expect(e.status).toBe(201);
    const rec = await sql(`SELECT kind, fix_deadline::text AS fix FROM inspection WHERE elevator_id = $1`, [e.body.id]);
    expect(rec).toEqual([{ kind: 'BASELINE', fix: addDays(labelDate, 60) }]);
    expect((await owner.get(`/elevators/${e.body.id}`)).body).toMatchObject({ labelColor: 'RED', labelFixDeadline: addDays(labelDate, 60) });
    const list = (await s.office.client.get('/inspections?fixDeadline=soon')).body.items;
    expect(list).toHaveLength(0);
    const y = await owner.post('/elevators', { buildingId: s.b.id, name: 'Aktarılan sarı', labelColor: 'YELLOW', labelDate });
    expect((await owner.get(`/elevators/${y.body.id}`)).body.labelFixDeadline).toBe(addDays(labelDate, 120));
  });

  it('migration: eski tek süre sarıya taşınır (eski varsayılan 60 ise 120), kırmızı 60 başlar', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const file = path.resolve(import.meta.dirname, '../prisma/migrations/20261229090000_kusur_giderme_suresi/migration.sql');
    const text = fs.readFileSync(file, 'utf8');
    const update = text.slice(text.indexOf('UPDATE tenant'), text.indexOf('-- 2)'));
    await sql(`UPDATE tenant SET settings = jsonb_set(settings, '{inspection}', '{"fixDeadlineDays": 90, "followUpWarnDays": 10}') WHERE id = $1`, [tenantId]);
    await sql(update);
    const s1 = (await owner.get('/settings/inspections')).body;
    expect(s1).toMatchObject({ yellowFixDays: 90, redFixDays: 60, followUpWarnDays: 10 });
    expect((await sql(`SELECT settings::jsonb #> '{inspection}' AS i FROM tenant WHERE id = $1`, [tenantId]))[0].i).not.toHaveProperty('fixDeadlineDays');
    await sql(`UPDATE tenant SET settings = jsonb_set(settings, '{inspection}', '{"fixDeadlineDays": 60}') WHERE id = $1`, [tenantId]);
    await sql(update);
    expect((await owner.get('/settings/inspections')).body).toMatchObject({ yellowFixDays: 120, redFixDays: 60 });
  });
});

describe('24.12.2026 denetim (ekran-masaustu-saha-01) — tarihi girilmemiş etiket "Etiket yok" sayılmaz', () => {
  it('rengi var, geçerlilik tarihi boş: NO_DATE; sayaçta ayrı; tarih düzeltmeyle girilince Geçerli olur', async () => {
    const s = await setup();
    // Kartla yeşil etiket girilir, geçerlilik tarihi boş bırakılır (başlangıç kaydı).
    const noDate = (await owner.post('/elevators', { buildingId: s.b.id, name: 'Tarihsiz yeşil', labelColor: 'GREEN' })).body as { id: string };
    const none = (await owner.post('/elevators', { buildingId: s.b.id, name: 'Etiketsiz' })).body as { id: string };
    type Ov = { items: { elevator: { id: string; labelStatus: string }; lastInspection: { id: string } | null }[]; counts: Record<string, number> };
    const ov = (await s.office.client.get('/inspections/overview')).body as Ov;
    const row = ov.items.find((r) => r.elevator.id === noDate.id)!;
    expect(row.elevator.labelStatus).toBe('NO_DATE');
    expect(ov.items.find((r) => r.elevator.id === none.id)!.elevator.labelStatus).toBe('NONE');
    expect(ov.counts.NO_DATE).toBe(1);
    // "Etiket yok" süzgeci tarihsiz yeşili getirmez; "tarihi girilmemiş" süzgeci yalnız onu getirir.
    const onlyNone = (await s.office.client.get('/inspections/overview?status=NONE')).body as Ov;
    expect(onlyNone.items.map((r) => r.elevator.id)).not.toContain(noDate.id);
    expect(onlyNone.items.map((r) => r.elevator.id)).toContain(none.id);
    const onlyNoDate = (await s.office.client.get('/inspections/overview?status=NO_DATE')).body as Ov;
    expect(onlyNoDate.items.map((r) => r.elevator.id)).toEqual([noDate.id]);
    // Tek pencereden tarih girme: son kayıtta gerekçeli düzeltme.
    const rec = (await s.office.client.get(`/inspections/${row.lastInspection!.id}`)).body as { version: number };
    const c = await s.office.client.post(`/inspections/${row.lastInspection!.id}/correct`, { validUntil: addDays(TODAY, 200), version: rec.version, reason: 'Geçerlilik tarihi sonradan girildi' });
    expect(c.status).toBe(201);
    const after = (await s.office.client.get('/inspections/overview')).body as Ov;
    expect(after.items.find((r) => r.elevator.id === noDate.id)!.elevator.labelStatus).toBe('VALID');
    expect(after.counts.NO_DATE).toBe(0);
  });
});
