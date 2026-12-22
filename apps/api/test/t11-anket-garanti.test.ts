import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_WORK_HOURS, istanbulDate } from '@artlift/shared';
import { WarrantyService } from '../src/registry/warranty.service.js';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, sentSms, sms, startApp, type Client } from './helpers.js';

/**
 * Ar-Ge tur 11 — memnuniyet anketi ve garanti takibi (docs/01 "Ar-Ge tur 11", "Anket:" ve "Garanti:" maddeleri).
 */
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const ALWAYS_OPEN = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };
const MANAGER = '+905329998877';

let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  sms(app).outbox.length = 0;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  await owner.put('/settings/work-hours', ALWAYS_OPEN);
});
afterAll(async () => {
  await app.close();
});

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows as T[];
  } finally {
    await db.end();
  }
}

async function surveyOn(on = true) {
  const cur = (await owner.get('/settings/messaging')).body;
  const { appManagerCount: _a, ...settings } = cur;
  const r = await owner.put('/settings/messaging', { ...settings, surveyEnabled: on });
  expect(r.status).toBe(200);
}

async function world(managerPhone: string | null = '0532 999 88 77') {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const c = (await owner.post('/customers', { name: 'TEST Anket Sitesi', phone: '0532 700 00 01' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'Anket Blok', managerName: 'Ceren', ...(managerPhone ? { managerPhone } : {}), latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'Yolcu' })).body;
  return { tech, c, b, e };
}

function complete(c: Client, id: string) {
  return c.agent
    .post(`/api/v1/faults/${id}/complete`)
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ completedAt: new Date().toISOString(), runState: 'WORKING', cause: 'ORDINARY', managerInformed: true }));
}

/** Arıza açılır, teknisyen üstlenir, sahaya varır. */
async function onSite(tech: Client, elevator: { id: string; code: string }) {
  const f = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı', reporterName: 'Sakin', reporterPhone: '0532 444 55 66' })).body;
  expect((await tech.post(`/faults/${f.id}/claim`)).status).toBe(201);
  expect((await tech.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE, faultId: f.id })).status).toBe(201);
  return f as { id: string; number: string };
}

/** Sahada kapatılan arıza. */
async function closedInField(tech: Client, elevator: { id: string; code: string }) {
  const f = await onSite(tech, elevator);
  expect((await complete(tech, f.id)).status).toBe(201);
  return f;
}

/** Bu çağrıdan önce gönderilen (yeni) anket SMS'leri; giden kutusu her okumada boşaltılır. */
const surveySms = async () => {
  const out = (await sentSms(app)).filter((m) => /\/anket\//.test(m.text));
  sms(app).outbox.length = 0;
  return out;
};
const tokenOf = (text: string) => /\/anket\/([\w-]+)/.exec(text)![1]!;
const pub = (token: string, tenant = 'artlift') => request(app.getHttpServer()).get(`/api/v1/public/surveys/${token}`).set('x-tenant', tenant);
const answer = (token: string, body: object, tenant = 'artlift') =>
  request(app.getHttpServer()).post(`/api/v1/public/surveys/${token}`).set({ 'x-tenant': tenant, 'x-requested-with': 'artlift' }).send(body);

describe('Anket: memnuniyet anketi', () => {
  it('ayar varsayılan kapalı: arıza sahada kapansa da anket gitmez', async () => {
    expect((await owner.get('/settings/messaging')).body.surveyEnabled).toBe(false);
    const { tech, e } = await world();
    const f = await closedInField(tech.client, e);
    expect(await surveySms()).toHaveLength(0);
    expect(await sql('SELECT id FROM fault_survey')).toHaveLength(0);
    expect((await owner.get(`/faults/${f.id}`)).body.survey).toBeNull();
  });

  it('açıkken bina yöneticisine bir kez gider; bağlantı oturumsuz açılır, tek kez yanıtlanır; arıza ayrıntısında puan ve yorum', async () => {
    await surveyOn();
    const { tech, e, b } = await world();
    const f = await closedInField(tech.client, e);
    const out = await surveySms();
    expect(out).toHaveLength(1);
    // Bildiren kişiye ya da cari telefonuna değil, yöneticinin telefonuna.
    expect(out[0]!.phone).toBe(MANAGER);
    expect(out[0]!.text).toContain(f.number);
    const token = tokenOf(out[0]!.text);

    const info = await pub(token);
    expect(info.status).toBe(200);
    expect(info.body).toMatchObject({ company: 'Artlift Asansör', building: b.name, number: f.number, answered: false, expired: false });
    expect(JSON.stringify(info.body)).not.toMatch(/\+90|0532/);

    expect((await owner.get(`/faults/${f.id}`)).body.survey).toMatchObject({ status: 'WAITING', rating: null });
    expect((await answer(token, { rating: 7 })).status).toBe(422);
    const r = await answer(token, { rating: 4, comment: 'Hızlı geldiler' });
    expect(r.status).toBe(200);
    const again = await answer(token, { rating: 1 });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('SURVEY_ALREADY_ANSWERED');
    expect((await pub(token)).body).toMatchObject({ answered: true, rating: 4 });

    const d = (await owner.get(`/faults/${f.id}`)).body;
    expect(d.survey).toMatchObject({ status: 'ANSWERED', rating: 4, comment: 'Hızlı geldiler' });
    expect(d.survey.phone).toBeUndefined();
    expect(d.survey.token).toBeUndefined();
    // Teknisyen (kendi arızası) anketin puanını/yorumunu görmez.
    expect((await tech.client.get(`/faults/${f.id}`)).body.survey).toBeNull();
    // Yanıt veritabanında da değiştirilemez.
    await expect(sql(`UPDATE fault_survey SET rating = 5`)).rejects.toThrow(/SURVEY_ANSWERED/);
    // İşlem geçmişi
    const actions = (await sql<{ action: string }>(`SELECT action FROM audit_log WHERE action LIKE 'fault.survey%' ORDER BY created_at`)).map((x) => x.action);
    expect(actions).toEqual(['fault.survey_sent', 'fault.survey_answer']);
  });

  it('aynı binaya en çok 30 günde bir; ofisten kapatılan ve iptal edilen arızada gitmez; yönetici telefonu yoksa gitmez', async () => {
    await surveyOn();
    const { tech, e, b } = await world();
    await closedInField(tech.client, e);
    expect(await surveySms()).toHaveLength(1);
    // Aynı binada ikinci arıza: 30 gün dolmadı.
    await closedInField(tech.client, e);
    expect(await surveySms()).toHaveLength(0);
    // Ofisten "Arızayı gider" ve iptal: anket yok (30 gün dolmuş olsa da).
    await sql(`UPDATE fault_survey SET sent_at = now() - interval '31 days'`);
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const a = (await owner.post('/faults', { elevatorId: e.id, description: 'Telefonla' })).body;
    expect((await office.client.post(`/faults/${a.id}/office-resolve`, { runState: 'WORKING', cause: 'ORDINARY', note: 'Ayar yapıldı' })).status).toBe(201);
    const x = (await owner.post('/faults', { elevatorId: e.id, description: 'Hatalı' })).body;
    expect((await office.client.post(`/faults/${x.id}/cancel`, { reason: 'Hatalı ihbar' })).status).toBe(201);
    expect(await surveySms()).toHaveLength(0);
    // 30 gün geçti: sahada kapanan arızada yeniden gider.
    await closedInField(tech.client, e);
    expect(await surveySms()).toHaveLength(1);
    expect((await sql(`SELECT id FROM fault_survey WHERE building_id = $1`, [b.id])).length).toBe(2);

    // Yönetici telefonu olmayan bina: gönderilmez (cari telefonuna düşmez).
    const b2 = (await owner.post('/buildings', { customerId: b.customerId, name: 'Telefonsuz Blok', latitude: HERE.latitude, longitude: HERE.longitude })).body;
    const e2 = (await owner.post('/elevators', { buildingId: b2.id, name: 'Yük' })).body;
    await closedInField(tech.client, e2);
    expect(await surveySms()).toHaveLength(0);
    expect((await sql(`SELECT id FROM fault_survey WHERE building_id = $1`, [b2.id])).length).toBe(0);
  });

  it('carinin SMS ayarı kapalıysa anket açılmaz (30 gün kuralını tüketmez)', async () => {
    await surveyOn();
    const { tech, e, c } = await world();
    const cur = (await owner.get(`/customers/${c.id}`)).body;
    expect((await owner.patch(`/customers/${c.id}`, { smsEnabled: false, version: cur.version })).status).toBe(200);
    await closedInField(tech.client, e);
    expect(await surveySms()).toHaveLength(0);
    expect(await sql('SELECT id FROM fault_survey')).toHaveLength(0);
  });

  it('bağlantı başka firmaya sızmaz, geçersiz/süresi dolmuş bağlantı yanıtlanmaz', async () => {
    await surveyOn();
    const { tech, e } = await world();
    await closedInField(tech.client, e);
    const token = tokenOf((await surveySms())[0]!.text);
    expect((await pub(token, 'baska')).status).toBe(404);
    expect((await answer(token, { rating: 5 }, 'baska')).status).toBe(404);
    expect((await pub('kisa')).status).toBe(404);
    expect((await pub(`${token}x`)).status).toBe(404);
    // Başka firma sahibinin oturumu da bir şey değiştirmez.
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get('/faults')).body.items).toHaveLength(0);

    await sql(`UPDATE fault_survey SET expires_at = now() - interval '1 minute'`);
    expect((await pub(token)).body).toMatchObject({ expired: true, answered: false });
    const late = await answer(token, { rating: 5 });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('SURVEY_EXPIRED');
  });

  it('puan ≤ 2: arıza atama yetkisi olanlara bir kez bildirim; teknisyene gitmez; karnede ortalama ve yanıt sayısı', async () => {
    await surveyOn();
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const { tech, e, c } = await world();
    const f = await closedInField(tech.client, e);
    const token = tokenOf((await surveySms())[0]!.text);
    expect((await answer(token, { rating: 2, comment: 'Geç geldiler' })).status).toBe(200);
    const low = (n: { type: string }) => n.type === 'fault.survey_low';
    const mine = (await office.client.get('/notifications')).body.items.filter(low);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: 'notifications.fault.survey_low', data: { faultId: f.id, number: f.number, rating: 2 } });
    expect((await owner.get('/notifications')).body.items.filter(low)).toHaveLength(1);
    expect((await tech.client.get('/notifications')).body.items.filter(low)).toHaveLength(0);
    expect((await answer(token, { rating: 1 })).status).toBe(409);
    expect((await office.client.get('/notifications')).body.items.filter(low)).toHaveLength(1);

    // Karne: ortalama puan ve yanıt sayısı (yorum karneye girmez).
    const card = (await owner.get(`/customers/${c.id}/scorecard`)).body;
    expect(card.totals).toMatchObject({ surveyResponses: 1, avgSurveyRating: 2 });
    expect(card.elevators[0]).toMatchObject({ surveyResponses: 1, avgSurveyRating: 2 });
    expect(JSON.stringify(card)).not.toContain('Geç geldiler');
    const pdf = await owner.get(`/customers/${c.id}/scorecard/pdf`);
    expect(pdf.status).toBe(200);
  });

  it('yetki: ayarı yalnız mesaj ayarı izni olan değiştirir', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const cur = (await owner.get('/settings/messaging')).body;
    const { appManagerCount: _a, ...settings } = cur;
    expect((await tech.client.put('/settings/messaging', { ...settings, surveyEnabled: true })).status).toBe(403);
    const officeCan = (await office.client.get('/me')).body.permissions.includes('message.settings');
    expect((await office.client.put('/settings/messaging', { ...settings, surveyEnabled: true })).status).toBe(officeCan ? 200 : 403);
  });
});

describe('Garanti: garanti takibi', () => {
  const today = istanbulDate();

  it('teslim tarihi girilince bitiş = teslim + 24 ay (ayar); elle bitiş korunur; teknisyen değiştiremez', async () => {
    const { tech, b } = await world();
    const e = (await owner.post('/elevators', { buildingId: b.id, name: 'Yeni montaj', handoverDate: '2026-12-01' })).body;
    expect(e).toMatchObject({ handoverDate: '2026-12-01', warrantyUntil: '2028-12-01', warranty: { active: true, until: '2028-12-01' } });
    const wo = (await owner.get('/settings/work-orders')).body;
    expect((await owner.put('/settings/work-orders', { ...wo, warrantyMonths: 12 })).status).toBe(200);
    const e2 = (await owner.post('/elevators', { buildingId: b.id, name: 'Yeni montaj 2', handoverDate: '2026-12-01' })).body;
    expect(e2.warrantyUntil).toBe('2027-12-01');
    const e3 = (await owner.post('/elevators', { buildingId: b.id, name: 'Elle', handoverDate: '2026-12-01', warrantyUntil: '2027-06-30' })).body;
    expect(e3.warrantyUntil).toBe('2027-06-30');
    expect((await tech.client.patch(`/elevators/${e.id}`, { handoverDate: '2025-01-01', version: e.version })).status).toBe(403);
  });

  it('garantideki asansörde arıza ayrıntısı, parça talebi ve tamir teklifinde uyarı (engellemez); garanti dışında uyarı yok', async () => {
    const { tech, b, c } = await world();
    const e = (await owner.post('/elevators', { buildingId: b.id, name: 'Garantili', warrantyUntil: addDays(today, 100) })).body;
    const f = await onSite(tech.client, e);
    expect((await owner.get(`/faults/${f.id}`)).body.warranty).toMatchObject({ active: true, daysLeft: 100 });
    expect((await tech.client.get(`/faults/${f.id}`)).body.warranty.active).toBe(true);

    const pr = await tech.client.agent
      .post(`/api/v1/faults/${f.id}/part-requests`)
      .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ clientId: randomUUID(), lines: [{ name: 'Kapı kontağı', quantity: 1 }] }));
    expect(pr.status).toBe(201);
    const detail = (await owner.get(`/fault-part-requests/${pr.body.id}`)).body;
    expect(detail.warnings).toContain('IN_WARRANTY');
    expect(detail.elevator.warranty.active).toBe(true);

    const line = { name: 'İşçilik', unit: 'HOUR', quantity: '1', unitPrice: '400' };
    const q = await owner.post('/quotes', { type: 'REPAIR', customerId: c.id, buildingId: b.id, elevatorIds: [e.id], lines: [line] });
    expect(q.status).toBe(201);
    expect((await owner.get(`/quotes/${q.body.id}`)).body.warrantyWarning).toBe(true);
    // Bakım teklifinde uyarı yok (bakım ücretlidir).
    const mq = await owner.post('/quotes', { type: 'MAINTENANCE', customerId: c.id, buildingId: b.id, lines: [{ elevatorId: e.id, quantity: '1', unit: 'MONTH', unitPrice: '1000' }] });
    expect(mq.status).toBe(201);
    expect((await owner.get(`/quotes/${mq.body.id}`)).body.warrantyWarning).toBe(false);

    const old = (await owner.post('/elevators', { buildingId: b.id, name: 'Eski', warrantyUntil: addDays(today, -1) })).body;
    expect(old.warranty.active).toBe(false);
    const q2 = await owner.post('/quotes', { type: 'REPAIR', customerId: c.id, buildingId: b.id, elevatorIds: [old.id], lines: [line] });
    expect((await owner.get(`/quotes/${q2.body.id}`)).body.warrantyWarning).toBe(false);
    // "Garanti dışı" seçimi tarihten önce gelir.
    const out = (await owner.post('/elevators', { buildingId: b.id, name: 'Dışı', warrantyStatus: 'OUT_OF_WARRANTY', warrantyUntil: addDays(today, 100) })).body;
    expect(out.warranty.active).toBe(false);
  });

  it('bitişe 60 gün kala ofise bir kez bildirim; bitiş değişirse yeniden; teknisyene gitmez; süzgeç; başka firma karışmaz', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const { tech, b } = await world();
    const soon = (await owner.post('/elevators', { buildingId: b.id, name: 'Yakında', warrantyUntil: addDays(today, 30) })).body;
    const edge = (await owner.post('/elevators', { buildingId: b.id, name: 'Sınırda', warrantyUntil: addDays(today, 60) })).body;
    const far = (await owner.post('/elevators', { buildingId: b.id, name: 'Uzak', warrantyUntil: addDays(today, 61) })).body;
    await owner.post('/elevators', { buildingId: b.id, name: 'Bitmiş', warrantyUntil: addDays(today, -5) });
    await owner.post('/elevators', { buildingId: b.id, name: 'Dışı', warrantyStatus: 'OUT_OF_WARRANTY', warrantyUntil: addDays(today, 10) });
    // Başka firmada da garantisi biten asansör.
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const oc = (await other.post('/customers', { name: 'Başka Cari' })).body;
    const ob = (await other.post('/buildings', { customerId: oc.id, name: 'Başka Blok' })).body;
    await other.post('/elevators', { buildingId: ob.id, name: 'Başka', warrantyUntil: addDays(today, 20) });

    const svc = app.get(WarrantyService);
    expect(await svc.scan()).toBe(3);
    expect(await svc.scan()).toBe(0);
    const kind = (n: { type: string }) => n.type === 'elevator.warranty_expiring';
    const got = (await office.client.get('/notifications')).body.items.filter(kind);
    expect(got).toHaveLength(2);
    expect(got.map((n: { data: { code: string } }) => n.data.code).sort()).toEqual([soon.code, edge.code].sort());
    expect(got[0].title).toBe('notifications.elevator.warranty_expiring');
    expect((await tech.client.get('/notifications')).body.items.filter(kind)).toHaveLength(0);
    expect((await other.get('/notifications')).body.items.filter(kind)).toHaveLength(1);

    // Bitiş uzatılıp yeniden yaklaşınca yine bir kez.
    expect((await owner.patch(`/elevators/${soon.id}`, { warrantyUntil: addDays(today, 45), version: soon.version })).status).toBe(200);
    expect(await svc.scan()).toBe(1);
    expect(await svc.scan()).toBe(0);

    // Süzgeç: "Garantisi bitenler (60 gün)"
    const list = (await owner.get('/elevators?warranty=EXPIRING')).body.items.map((x: { id: string }) => x.id).sort();
    expect(list).toEqual([soon.id, edge.id].sort());
    expect(list).not.toContain(far.id);
    expect((await owner.get('/elevators?warranty=BAD')).status).toBe(422);
    expect((await other.get('/elevators?warranty=EXPIRING')).body.items).toHaveLength(1);
    // Teknisyen (kendi işleri) listeye aramasız göz atamaz.
    expect((await tech.client.get('/elevators?warranty=EXPIRING')).status).toBe(400);
  });
});
