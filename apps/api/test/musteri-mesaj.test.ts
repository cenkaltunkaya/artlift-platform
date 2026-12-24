import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MOBILE_PUSH_PROVIDER, type FakeMobilePushProvider } from '../src/messaging/mobile-push.js';
import { createStaff, flush, loginAs, OTHER_OWNER, OWNER, resetData, sms, startApp, type Client } from './helpers.js';
import { mobileLogin, portalUser, PORTAL_PASS, registerDevice } from './portal-kit.js';

/**
 * 22.12.2026 (Cenk): müşteri mesajları — müşteri konu açar (Yönetim / İdari işler / Teknik-usta), personel gelen
 * kutusundan yanıtlar. Görünürlük (sakin yalnız kendi konuşması, teknisyen yalnız kendisine/binasına yazılan), iç not,
 * bildirimler, çözüldü/yeniden açma, atama, yetki ve firma izolasyonu.
 */
let app: INestApplication;
let owner: Client;
const expo = () => app.get<FakeMobilePushProvider>(MOBILE_PUSH_PROVIDER);

beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  sms(app).outbox.length = 0;
  expo().outbox.length = 0;
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

async function setup() {
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const tech2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const c1 = (await owner.post('/customers', { name: 'Nilüfer Sitesi' })).body;
  const b1 = (await owner.post('/buildings', { customerId: c1.id, name: 'Nilüfer A Blok' })).body;
  const b1b = (await owner.post('/buildings', { customerId: c1.id, name: 'Nilüfer B Blok' })).body;
  await owner.post('/elevators', { buildingId: b1.id, name: 'A Asansör', maintenanceTechnicianId: tech.id });
  await owner.post('/elevators', { buildingId: b1b.id, name: 'B Asansör', maintenanceTechnicianId: tech2.id });
  const m1 = await portalUser(app, owner, 'CUSTOMER', c1.id, 'building_manager', '0532 700 00 01', 'Nurten');
  const r1 = await portalUser(app, owner, 'BUILDING', b1.id, 'resident', '0532 700 00 03', 'Sakin');
  return { office, tech, tech2, c1, b1, b1b, m1, r1 };
}

const types = async (c: Client) => ((await c.get('/notifications')).body.items as { type: string }[]).map((n) => n.type);

describe('Müşteri mesajları: açma ve alıcılar', () => {
  it('yeni mesaj penceresi binaları ve binaya bakan ustaları (kısaltılmış adla) verir; Teknik konusu yalnız o binanın ustasına', async () => {
    const s = await setup();
    const opt = await s.m1.web.get('/portal/conversations/options');
    expect(opt.status).toBe(200);
    const a = opt.body.buildings.find((b: { id: string }) => b.id === s.b1.id);
    expect(a.technicians).toEqual([{ id: s.tech.id, name: 'Test T.', photoUrl: null }]);
    // Birden çok binası olan yönetici bina seçmeli.
    const noB = await s.m1.web.post('/portal/conversations', { subject: 'Kapı', body: 'Kapı sesli kapanıyor', recipient: 'OFFICE' });
    expect(noB.status).toBe(400);
    expect(noB.body.code).toBe('CONVERSATION_BUILDING_REQUIRED');
    // Başka binanın ustası seçilemez.
    const wrong = await s.m1.web.post('/portal/conversations', { subject: 'Kapı', body: 'Kapı sesli kapanıyor', recipient: 'TECHNICIAN', technicianId: s.tech2.id, buildingId: s.b1.id });
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('CONVERSATION_TECHNICIAN_INVALID');
    expect((await s.m1.web.post('/portal/conversations', { subject: 'Kapı', body: 'x', recipient: 'TECHNICIAN', buildingId: s.b1.id })).status).toBe(422);

    const ok = await s.m1.web.post('/portal/conversations', { subject: 'Kapı sesi', body: 'A blok asansör kapısı sesli kapanıyor.', recipient: 'TECHNICIAN', technicianId: s.tech.id, buildingId: s.b1.id });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body).toMatchObject({ number: expect.stringMatching(/^MS-\d{4}-\d{4}$/), recipient: 'TECHNICIAN', technician: { name: 'Test T.' }, building: { name: 'Nilüfer A Blok' }, status: 'OPEN' });
    expect(JSON.stringify(ok.body)).not.toContain(s.tech.id);
    // Usta bildirim alır, ofis almaz (konu ustaya yazıldı).
    expect(await types(s.tech.client)).toContain('conversation.new');
    expect(await types(s.office.client)).not.toContain('conversation.new');
    expect(await types(s.tech2.client)).not.toContain('conversation.new');
    const audit = await owner.get(`/audit-logs?entityType=conversation&entityId=${ok.body.id}`);
    expect(JSON.stringify(audit.body)).toContain('conversation.create');
  });

  it('Yönetim → yetkililere, İdari işler → ofise bildirim; tek binalı sakin bina seçmeden yazar', async () => {
    const s = await setup();
    const mg = await s.r1.web.post('/portal/conversations', { subject: 'Aidat', body: 'Yönetimle görüşmek istiyorum', recipient: 'MANAGEMENT' });
    expect(mg.status, JSON.stringify(mg.body)).toBe(201);
    expect(mg.body.building).toMatchObject({ id: s.b1.id });
    expect(await types(owner)).toContain('conversation.new');
    expect(await types(s.office.client)).not.toContain('conversation.new');
    const of = await s.r1.web.post('/portal/conversations', { subject: 'Fatura', body: 'Fatura adresi değişti', recipient: 'OFFICE' });
    expect(of.status).toBe(201);
    expect(await types(s.office.client)).toContain('conversation.new');
  });
});

describe('Müşteri mesajları: görünürlük', () => {
  it('sakin yalnız kendi konuşmasını görür; yönetici sakinin konuşmasını görmez (en sıkı kural)', async () => {
    const s = await setup();
    const r = (await s.r1.web.post('/portal/conversations', { subject: 'Gürültü', body: 'Asansör gece ses yapıyor', recipient: 'OFFICE' })).body;
    const m = (await s.m1.web.post('/portal/conversations', { subject: 'Sözleşme', body: 'Sözleşme yenileme', recipient: 'OFFICE', buildingId: s.b1.id })).body;
    expect((await s.r1.web.get('/portal/conversations')).body.items.map((x: { id: string }) => x.id)).toEqual([r.id]);
    expect((await s.m1.web.get('/portal/conversations')).body.items.map((x: { id: string }) => x.id)).toEqual([m.id]);
    expect((await s.m1.web.get(`/portal/conversations/${r.id}`)).status).toBe(404);
    expect((await s.m1.web.post(`/portal/conversations/${r.id}/messages`, { body: 'ben de' })).status).toBe(404);
  });

  it('teknisyen yalnız kendisine yazılanı ve binasındaki Teknik konuşmaları görür; ofis hepsini görür', async () => {
    const s = await setup();
    const t1 = (await s.m1.web.post('/portal/conversations', { subject: 'Usta', body: 'Ustaya soru', recipient: 'TECHNICIAN', technicianId: s.tech.id, buildingId: s.b1.id })).body;
    const t2 = (await s.m1.web.post('/portal/conversations', { subject: 'B usta', body: 'B ustaya soru', recipient: 'TECHNICIAN', technicianId: s.tech2.id, buildingId: s.b1b.id })).body;
    const mg = (await s.m1.web.post('/portal/conversations', { subject: 'Yönetim', body: 'Yönetime', recipient: 'MANAGEMENT', buildingId: s.b1.id })).body;
    const ids = async (c: Client, f = 'all') => ((await c.get(`/conversations?filter=${f}`)).body.items as { id: string }[]).map((x) => x.id).sort();
    expect(await ids(s.tech.client)).toEqual([t1.id]);
    expect(await ids(s.tech2.client)).toEqual([t2.id]);
    expect((await s.tech.client.get(`/conversations/${mg.id}`)).status).toBe(404);
    expect((await s.tech.client.post(`/conversations/${t2.id}/messages`, { body: 'x' })).status).toBe(404);
    expect(await ids(s.office.client)).toEqual([t1.id, t2.id, mg.id].sort());
    expect(await ids(owner, 'unassigned')).toEqual([t1.id, t2.id, mg.id].sort());
    expect((await s.tech.client.get('/conversations/summary')).body).toMatchObject({ mine: 1, open: 1, unread: 1 });
    // Ofis cari süzgeci ve arama
    expect(await ids(s.office.client)).toEqual(((await s.office.client.get(`/conversations?filter=all&customerId=${s.c1.id}`)).body.items as { id: string }[]).map((x) => x.id).sort());
    expect(((await s.office.client.get('/conversations?filter=all&q=B%20usta')).body.items as { id: string }[]).map((x) => x.id)).toEqual([t2.id]);
  });
});

describe('backend-saha-17: mesajı kimin okuduğu kişi kişi tutulur', () => {
  it('ofisin okuması yetkiliyi "okudu" yapmaz; okuyanlar görünür; yanıtlanınca kimseye okunmamış görünmez; müşteri okuyanları görmez', async () => {
    const s = await setup();
    const c = (await s.m1.web.post('/portal/conversations', { subject: 'Kapı', body: 'Kapı ses yapıyor', recipient: 'OFFICE', buildingId: s.b1.id })).body;
    const unread = async (x: Client) => [(await x.get('/conversations/summary')).body.unread, ((await x.get('/conversations?filter=all')).body.items as { unread: boolean }[])[0]!.unread];
    const read = await s.office.client.get(`/conversations/${c.id}`);
    expect((read.body.readers as { id: string }[]).map((r) => r.id)).toEqual([s.office.id]);
    expect(await unread(s.office.client)).toEqual([0, false]);
    expect(await unread(owner)).toEqual([1, true]);

    const byOwner = await owner.get(`/conversations/${c.id}`);
    expect(byOwner.body.readers).toHaveLength(2);
    expect(await unread(owner)).toEqual([0, false]);

    // Müşteri yeniden yazınca herkes için yeniden okunmamış; ofis yanıtlayınca yetkiliye de okunmamış görünmez.
    await s.m1.web.post(`/portal/conversations/${c.id}/messages`, { body: 'Hâlâ bekliyorum' });
    expect(await unread(s.office.client)).toEqual([1, true]);
    expect(await unread(owner)).toEqual([1, true]);
    expect((await s.office.client.post(`/conversations/${c.id}/messages`, { body: 'Yarın geliyoruz', internal: false })).status).toBe(201);
    expect(await unread(owner)).toEqual([0, false]);

    const portal = (await s.m1.web.get(`/portal/conversations/${c.id}`)).body;
    expect(portal.readers).toBeUndefined();
    expect((await s.tech2.client.get(`/conversations/${c.id}`)).status).toBe(404);
  });
});

describe('Müşteri mesajları: yanıt, iç not, çözüldü, atama', () => {
  it('personel yanıtı müşteriye bildirim + uygulama bildirimi; iç not müşteriye görünmez; müşteri yanıtı çözülmüşü yeniden açar', async () => {
    const s = await setup();
    await registerDevice(await mobileLogin(app, s.r1.phone, PORTAL_PASS));
    const c = (await s.r1.web.post('/portal/conversations', { subject: 'Gürültü', body: 'Asansör gece ses yapıyor', recipient: 'OFFICE' })).body;
    expect((await s.office.client.get('/conversations/summary')).body.unread).toBe(1);
    const d = await s.office.client.get(`/conversations/${c.id}`);
    expect(d.status).toBe(200);
    expect(d.body).toMatchObject({ createdBy: { name: 'Sakin resident', phone: expect.stringContaining('***') }, createdByRole: { key: 'resident' } });
    expect((await s.office.client.get('/conversations/summary')).body.unread).toBe(0);

    expect((await s.office.client.post(`/conversations/${c.id}/messages`, { body: 'Bakımda kontrol edeceğiz, ustaya not', internal: true })).status).toBe(201);
    await flush(app);
    expect(expo().outbox).toHaveLength(0);
    expect(await types(s.r1.web)).not.toContain('portal.message_reply');
    // İç not sahibe atama yapmaz.
    expect((await s.office.client.get(`/conversations/${c.id}`)).body.assignee).toBeNull();

    expect((await s.office.client.post(`/conversations/${c.id}/messages`, { body: 'Merhaba, yarın ekip uğrayacak.' })).status).toBe(201);
    await flush(app);
    expect(await types(s.r1.web)).toContain('portal.message_reply');
    const thread = await s.r1.web.get(`/portal/conversations/${c.id}`);
    expect(thread.body.messages.map((m: { body: string }) => m.body)).toEqual(['Asansör gece ses yapıyor', 'Merhaba, yarın ekip uğrayacak.']);
    expect(thread.body.messages[1]).toMatchObject({ side: 'STAFF', author: 'Test O. P.', mine: false });
    expect(JSON.stringify(thread.body)).not.toContain('ustaya not');
    expect(JSON.stringify(thread.body)).not.toContain('assignee');
    expect((await s.office.client.get(`/conversations/${c.id}`)).body.assignee).toMatchObject({ id: s.office.id });

    expect((await s.office.client.post(`/conversations/${c.id}/resolve`)).body.status).toBe('RESOLVED');
    expect(((await s.office.client.get('/conversations?filter=resolved')).body.items as { id: string }[]).map((x) => x.id)).toEqual([c.id]);
    expect((await s.r1.web.get('/portal/conversations')).body.items[0].status).toBe('RESOLVED');
    expect((await s.r1.web.post(`/portal/conversations/${c.id}/messages`, { body: 'Hâlâ ses var' })).status).toBe(201);
    const back = (await s.office.client.get(`/conversations/${c.id}`)).body;
    expect(back.status).toBe('OPEN');
    expect(back.messages.map((m: { internal: boolean }) => m.internal)).toEqual([false, true, false, false]);
    // Atanmış konuşmada müşteri yanıtı yalnız atanana bildirim gider.
    expect(await types(s.office.client)).toContain('conversation.reply');
    const audit = JSON.stringify((await owner.get(`/audit-logs?entityType=conversation&entityId=${c.id}`)).body);
    for (const a of ['conversation.create', 'conversation.note', 'conversation.reply', 'conversation.resolve', 'conversation.customer_reply']) expect(audit).toContain(a);
  });

  it('atama: yönetici teknisyene atar (bildirim, teknisyen görür); teknisyen atayamaz; müşteri tarafı yetkisi yok', async () => {
    const s = await setup();
    const c = (await s.m1.web.post('/portal/conversations', { subject: 'Yönetim', body: 'Yönetime', recipient: 'MANAGEMENT', buildingId: s.b1.id })).body;
    expect((await s.tech2.client.get(`/conversations/${c.id}`)).status).toBe(404);
    const as = (await owner.get('/conversations/assignees')).body as { id: string }[];
    expect(as.map((x) => x.id)).toEqual(expect.arrayContaining([s.office.id, s.tech.id, s.tech2.id]));
    const r = await owner.post(`/conversations/${c.id}/assign`, { assigneeId: s.tech2.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await types(s.tech2.client)).toContain('conversation.assigned');
    expect((await s.tech2.client.get(`/conversations/${c.id}`)).status).toBe(200);
    expect(((await s.tech2.client.get('/conversations?filter=mine')).body.items as { id: string }[]).map((x) => x.id)).toEqual([c.id]);
    expect((await owner.post(`/conversations/${c.id}/assign`, { assigneeId: s.m1.id })).body.code).toBe('CONVERSATION_ASSIGNEE_INVALID');

    expect((await s.tech2.client.post(`/conversations/${c.id}/assign`, { assigneeId: s.tech.id })).status).toBe(403);
    expect((await s.tech2.client.get('/conversations/assignees')).status).toBe(403);
    for (const u of [s.m1.web, s.r1.web]) {
      expect((await u.get('/conversations')).status).toBe(403);
      expect((await u.get(`/conversations/${c.id}`)).status).toBe(403);
      expect((await u.post(`/conversations/${c.id}/messages`, { body: 'x' })).status).toBe(403);
      expect((await u.post(`/conversations/${c.id}/resolve`)).status).toBe(403);
    }
    // Personel müşteri ucunu kullanmaz.
    expect((await s.office.client.post('/portal/conversations', { subject: 'x', body: 'y', recipient: 'OFFICE' })).status).toBe(403);
  });
});

describe('Müşteri mesajları: firma izolasyonu', () => {
  it('başka firma konuşmayı göremez, yanıtlayamaz; kendi müşterisinin konuşması bu firmaya düşmez', async () => {
    const s = await setup();
    const c = (await s.r1.web.post('/portal/conversations', { subject: 'Gürültü', body: 'Ses var', recipient: 'OFFICE' })).body;
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/conversations/${c.id}`)).status).toBe(404);
    expect((await other.post(`/conversations/${c.id}/messages`, { body: 'x' })).status).toBe(404);
    expect((await other.get('/conversations?filter=all')).body.items).toHaveLength(0);
    const oc = (await other.post('/customers', { name: 'Başka Cari' })).body;
    const ob = (await other.post('/buildings', { customerId: oc.id, name: 'Başka Bina' })).body;
    const om = await portalUser(app, other, 'BUILDING', ob.id, 'building_manager', '0532 800 00 01', 'Başka');
    expect((await om.web.get(`/portal/conversations/${c.id}`)).status).toBe(404);
    const o = await om.web.post('/portal/conversations', { subject: 'Başka', body: 'Başka firma mesajı', recipient: 'OFFICE' });
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    expect(((await owner.get('/conversations?filter=all')).body.items as { id: string }[]).map((x) => x.id)).toEqual([c.id]);
  });
});
