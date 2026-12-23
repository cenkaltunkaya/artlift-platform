import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TasksService } from '../src/tasks/tasks.service.js';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Ar-Ge tur 11 — görev ve hatırlatma. Kurallar docs/01 "Ar-Ge tur 11" → "Görev:" maddeleri; teknik ayrıntı docs/02 aynı başlık.
 */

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

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}

const inMinutes = (m: number, from = Date.now()) => new Date(from + m * 60_000).toISOString();
const dueNotes = async (c: Client) => ((await c.get('/notifications')).body.items as { type: string; data: Record<string, unknown> }[]).filter((n) => n.type === 'task.due');

async function customer(c: Client, name = 'Gençsa Sitesi') {
  const cu = (await c.post('/customers', { name })).body as { id: string };
  const b = (await c.post('/buildings', { customerId: cu.id, name: 'A Blok' })).body as { id: string };
  const e = (await c.post('/elevators', { buildingId: b.id, name: 'A Blok Asansör' })).body as { id: string };
  return { customerId: cu.id, buildingId: b.id, elevatorId: e.id };
}

describe('Ar-Ge tur 11: görev açma ve yetki', () => {
  it('ofis görev açar, düzenler, iptal eder; iz kaydı yazılır', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const { customerId } = await customer(owner);
    const created = await office.client.post('/tasks', { title: 'Teklifi sor', note: 'Fiyat sorusu vardı', assigneeId: office.id, dueAt: inMinutes(60), ref: { type: 'CUSTOMER', id: customerId } });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ title: 'Teklifi sor', status: 'OPEN', overdue: false, ref: { type: 'CUSTOMER', id: customerId, label: 'Gençsa Sitesi' }, customer: { id: customerId } });
    // Boş başlık / saat dilimsiz tarih 422.
    expect((await office.client.post('/tasks', { title: ' ', assigneeId: office.id, dueAt: inMinutes(60) })).status).toBe(422);
    expect((await office.client.post('/tasks', { title: 'x', assigneeId: office.id, dueAt: '2026-12-23T09:00' })).status).toBe(422);

    const id = created.body.id as string;
    // Eski sürümle düzenleme reddedilir.
    expect((await office.client.patch(`/tasks/${id}`, { version: 99, title: 'Yeni' })).status).toBe(409);
    const upd = await office.client.patch(`/tasks/${id}`, { version: created.body.version, title: 'Teklifi telefonla sor' });
    expect(upd.status).toBe(200);
    expect(upd.body.title).toBe('Teklifi telefonla sor');
    expect((await office.client.post(`/tasks/${id}/cancel`)).status).toBe(201);
    expect((await office.client.get(`/tasks/${id}`)).body.status).toBe('CANCELLED');
    // Kapalı görev düzenlenemez / tamamlanamaz.
    expect((await office.client.patch(`/tasks/${id}`, { version: upd.body.version + 1, title: 'x' })).body.code).toBe('TASK_NOT_OPEN');
    expect((await office.client.post(`/tasks/${id}/complete`)).body.code).toBe('TASK_NOT_OPEN');
    const audit = await sql(`SELECT action FROM audit_log WHERE entity_type = 'task' AND entity_id = $1 ORDER BY created_at`, [id]);
    expect(audit.map((a) => a.action)).toEqual(['task.create', 'task.update', 'task.cancel']);
    // Silinmez: satır duruyor.
    expect((await sql(`SELECT count(*)::int AS n FROM task WHERE id = $1`, [id]))[0].n).toBe(1);
  });

  it('teknisyen yalnız kendisine atananı görür ve tamamlar; başkasınınkini göremez ve değiştiremez; görev açamaz', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const tech2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const mine = (await office.client.post('/tasks', { title: 'Yönetici ile görüş', assigneeId: tech.id, dueAt: inMinutes(30) })).body;
    const others = (await office.client.post('/tasks', { title: 'Ofisin işi', assigneeId: office.id, dueAt: inMinutes(30) })).body;
    const tech2s = (await office.client.post('/tasks', { title: 'Diğer teknisyenin işi', assigneeId: tech2.id, dueAt: inMinutes(30) })).body;

    // Her görünümde yalnız kendi görevi.
    for (const view of ['mine', 'created', 'all']) {
      const l = await tech.client.get(`/tasks?view=${view}`);
      expect(l.status).toBe(200);
      expect(l.body.items.map((x: { id: string }) => x.id)).toEqual(view === 'created' ? [] : [mine.id]);
    }
    expect((await tech.client.get(`/tasks/${mine.id}`)).status).toBe(200);
    for (const id of [others.id, tech2s.id]) {
      expect((await tech.client.get(`/tasks/${id}`)).status).toBe(404);
      expect((await tech.client.post(`/tasks/${id}/complete`)).status).toBe(404);
      expect((await tech.client.patch(`/tasks/${id}`, { version: 1, title: 'Değişti' })).status).toBe(403);
      expect((await tech.client.post(`/tasks/${id}/cancel`)).status).toBe(403);
    }
    expect((await tech.client.post('/tasks', { title: 'Kendime', assigneeId: tech.id, dueAt: inMinutes(30) })).status).toBe(403);
    expect((await tech.client.get('/tasks/assignees')).status).toBe(403);
    // Kendi görevini de düzenleyemez; yalnız tamamlar.
    expect((await tech.client.patch(`/tasks/${mine.id}`, { version: 1, title: 'x' })).status).toBe(403);
    // Kayda göre liste için kaydın okuma izni gerekir (teknisyende arıza listesi yok).
    expect((await tech.client.get(`/tasks?view=all&refType=FAULT&refId=${mine.id}`)).status).toBe(403);

    const done = await tech.client.post(`/tasks/${mine.id}/complete`, { note: 'Görüştüm, salı gelecekler' });
    expect(done.status).toBe(201);
    expect(done.body).toMatchObject({ status: 'DONE', completionNote: 'Görüştüm, salı gelecekler', completedByName: 'Test Teknisyen' });
    const audit = await sql(`SELECT user_id, after FROM audit_log WHERE action = 'task.complete' AND entity_id = $1`, [mine.id]);
    expect(audit).toHaveLength(1);
    expect(audit[0].user_id).toBe(tech.id);
    expect(audit[0].after.note).toBe('Görüştüm, salı gelecekler');
    // Başkasının görevi değişmedi.
    expect((await office.client.get(`/tasks/${others.id}`)).body.status).toBe('OPEN');
    expect((await office.client.get(`/tasks/${tech2s.id}`)).body.status).toBe('OPEN');
  });

  it('görev yalnız görevleri görebilen aktif personele verilir; liste görünümleri ve sayılar', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const wh = await createStaff(app, owner, 'Depo / Satın alma', '0533 555 55 55');
    const people = (await office.client.get('/tasks/assignees')).body.map((u: { id: string }) => u.id);
    expect(people).toEqual(expect.arrayContaining([office.id, tech.id]));
    expect(people).not.toContain(wh.id);
    expect((await office.client.post('/tasks', { title: 'Depo', assigneeId: wh.id, dueAt: inMinutes(30) })).body.code).toBe('TASK_ASSIGNEE');
    // Depo rolünde görev izni yok.
    expect((await wh.client.get('/tasks')).status).toBe(403);

    await office.client.post('/tasks', { title: 'Geciken', assigneeId: tech.id, dueAt: inMinutes(-30) });
    await office.client.post('/tasks', { title: 'Yarın', assigneeId: tech.id, dueAt: inMinutes(60 * 30) });
    await owner.post('/tasks', { title: 'Yetkilinin', assigneeId: office.id, dueAt: inMinutes(60 * 30) });
    const mine = (await tech.client.get('/tasks?view=mine')).body;
    expect(mine.items.map((x: { title: string }) => x.title)).toEqual(['Geciken', 'Yarın']);
    expect(mine.items[0].overdue).toBe(true);
    expect(mine.counts.open).toBe(2);
    expect(mine.counts.overdue).toBe(1);
    expect((await tech.client.get('/tasks?view=mine&due=overdue')).body.items.map((x: { title: string }) => x.title)).toEqual(['Geciken']);
    expect((await tech.client.get('/tasks?view=mine&due=today')).body.items.map((x: { title: string }) => x.title)).toContain('Geciken');
    expect((await office.client.get('/tasks?view=created')).body.items).toHaveLength(2);
    expect((await office.client.get('/tasks?view=all')).body.items).toHaveLength(3);
    expect((await office.client.get('/tasks?view=mine')).body.items.map((x: { title: string }) => x.title)).toEqual(['Yetkilinin']);
  });

  it('başka firmanın görevi 404; başka firmanın kaydına ya da personeline görev bağlanamaz', async () => {
    const { customerId } = await customer(owner);
    const t = (await owner.post('/tasks', { title: 'Bizim görev', assigneeId: (await owner.get('/me')).body.user.id, dueAt: inMinutes(30), ref: { type: 'CUSTOMER', id: customerId } })).body;
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/tasks/${t.id}`)).status).toBe(404);
    expect((await other.post(`/tasks/${t.id}/complete`)).status).toBe(404);
    expect((await other.post(`/tasks/${t.id}/cancel`)).status).toBe(404);
    expect((await other.patch(`/tasks/${t.id}`, { version: 1, title: 'x' })).status).toBe(404);
    expect((await other.get('/tasks?view=all')).body.items).toHaveLength(0);
    const otherId = (await other.get('/me')).body.user.id;
    expect((await other.post('/tasks', { title: 'x', assigneeId: otherId, dueAt: inMinutes(30), ref: { type: 'CUSTOMER', id: customerId } })).body.code).toBe('TASK_REF');
    expect((await owner.post('/tasks', { title: 'x', assigneeId: otherId, dueAt: inMinutes(30) })).body.code).toBe('TASK_ASSIGNEE');
    expect((await owner.get(`/tasks/${t.id}`)).body.status).toBe('OPEN');
  });

  it('arızaya bağlı görev carisini kayıttan alır; cari kartı ve kayıt süzgeci', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const { customerId, elevatorId } = await customer(owner);
    const f = (await owner.post('/faults', { elevatorId, description: 'Kapı açılmıyor' })).body as { id: string; number: string };
    const t = await office.client.post('/tasks', { title: 'Parça fiyatını sor', assigneeId: office.id, dueAt: inMinutes(60), ref: { type: 'FAULT', id: f.id } });
    expect(t.status).toBe(201);
    expect(t.body).toMatchObject({ ref: { type: 'FAULT', label: f.number }, customer: { id: customerId } });
    await office.client.post('/tasks', { title: 'Cariye doğrudan', assigneeId: office.id, dueAt: inMinutes(90), ref: { type: 'CUSTOMER', id: customerId } });
    await office.client.post('/tasks', { title: 'Bağsız', assigneeId: office.id, dueAt: inMinutes(90) });
    expect((await office.client.get(`/tasks?view=all&refType=FAULT&refId=${f.id}`)).body.items.map((x: { title: string }) => x.title)).toEqual(['Parça fiyatını sor']);
    expect((await office.client.get(`/tasks?view=all&customerId=${customerId}`)).body.items.map((x: { title: string }) => x.title)).toEqual(['Parça fiyatını sor', 'Cariye doğrudan']);
    // Olmayan kayıt.
    expect((await office.client.post('/tasks', { title: 'x', assigneeId: office.id, dueAt: inMinutes(60), ref: { type: 'QUOTE', id: customerId } })).body.code).toBe('TASK_REF');
  });
});

describe('Ar-Ge tur 11: son zaman bildirimi', () => {
  it('zamanı gelince atanana bir kez; son zaman değişince yeniden; 24 saatten eski, tamamlanmış ve iptal atlanır', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const svc = app.get(TasksService);
    const due = (await owner.post('/tasks', { title: 'Yöneticiyi ara', assigneeId: tech.id, dueAt: inMinutes(-1) })).body;
    const future = (await owner.post('/tasks', { title: 'İleride', assigneeId: tech.id, dueAt: inMinutes(120) })).body;
    const old = (await owner.post('/tasks', { title: 'Çok eski', assigneeId: tech.id, dueAt: inMinutes(-25 * 60) })).body;
    const done = (await owner.post('/tasks', { title: 'Bitti', assigneeId: tech.id, dueAt: inMinutes(-5) })).body;
    await owner.post(`/tasks/${done.id}/complete`);
    const cancelled = (await owner.post('/tasks', { title: 'İptal', assigneeId: tech.id, dueAt: inMinutes(-5) })).body;
    await owner.post(`/tasks/${cancelled.id}/cancel`);

    expect(await svc.dueAlerts()).toBe(1);
    expect(await svc.dueAlerts()).toBe(0);
    let notes = await dueNotes(tech.client);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.data).toMatchObject({ taskId: due.id, title: 'Yöneticiyi ara', url: '/tasks?view=mine' });
    // Yetkiliye (görevi açan) gitmez.
    expect(await dueNotes(owner)).toHaveLength(0);
    // Anlık bildirim metni başlığı içermez.
    const push = await sql(`SELECT body FROM message WHERE kind = 'NOTIFICATION' AND recipient_user_id = $1`, [tech.id]);
    for (const m of push) expect(m.body).not.toContain('Yöneticiyi ara');

    // İleri tarihli görev zamanı gelince (2 saat sonra) bir kez.
    expect(await svc.dueAlerts(new Date(Date.now() + 121 * 60_000))).toBe(1);
    // Son zaman ileri alınınca yeni zamanda yeniden bir kez.
    const cur = (await owner.get(`/tasks/${due.id}`)).body;
    await owner.patch(`/tasks/${due.id}`, { version: cur.version, dueAt: inMinutes(10) });
    expect(await svc.dueAlerts()).toBe(0);
    expect(await svc.dueAlerts(new Date(Date.now() + 11 * 60_000))).toBe(1);
    notes = await dueNotes(tech.client);
    expect(notes.filter((n) => n.data.taskId === due.id)).toHaveLength(2);
    expect(notes.filter((n) => n.data.taskId === future.id)).toHaveLength(1);
    expect(notes.some((n) => [old.id, done.id, cancelled.id].includes(n.data.taskId as string))).toBe(false);
  });

  it('bildirim tercihlerinde "Görev hatırlatmaları" yalnız görevleri görene listelenir', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const wh = await createStaff(app, owner, 'Depo / Satın alma', '0533 555 55 55');
    const cats = async (c: Client) => ((await c.get('/me/notification-preferences')).body.items as { category: string; locked: boolean }[]).map((i) => i.category);
    expect(await cats(tech.client)).toContain('TASK_REMINDERS');
    expect(await cats(wh.client)).not.toContain('TASK_REMINDERS');
  });
});

describe('Ar-Ge tur 11: görüşme notuyla tek kavram', () => {
  it('görüşmeye bağlı görev tamamlanınca görüşme "Geri dönüldü" olur; görüşme kapanınca görev de tamamlanır', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const { customerId } = await customer(owner);
    const n1 = (await office.client.post('/calls', { customerId, note: 'Bakım günü soruldu', callback: true })).body;
    const t1 = await office.client.post('/tasks', { title: 'Geri dön', assigneeId: office.id, dueAt: inMinutes(30), ref: { type: 'CALL', id: n1.id } });
    expect(t1.status).toBe(201);
    expect(t1.body).toMatchObject({ ref: { type: 'CALL', label: 'Gençsa Sitesi' }, customer: { id: customerId } });
    await office.client.post(`/tasks/${t1.body.id}/complete`, { note: 'Salı dendi' });
    const call1 = (await office.client.get(`/calls?customerId=${customerId}`)).body.items.find((x: { id: string }) => x.id === n1.id);
    expect(call1.callbackDoneAt).not.toBeNull();
    expect(call1.callbackResult).toBe('Salı dendi');
    expect((await sql(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'call.done' AND entity_id = $1`, [n1.id]))[0].n).toBe(1);

    const n2 = (await office.client.post('/calls', { customerId, note: 'Fatura sorusu', callback: true })).body;
    const t2 = (await office.client.post('/tasks', { title: 'Fatura için dön', assigneeId: office.id, dueAt: inMinutes(30), ref: { type: 'CALL', id: n2.id } })).body;
    expect((await office.client.post(`/calls/${n2.id}/done`, { result: 'Kopya gönderildi' })).status).toBe(201);
    const after = (await office.client.get(`/tasks/${t2.id}`)).body;
    expect(after).toMatchObject({ status: 'DONE', completionNote: 'Kopya gönderildi' });
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'task.complete' AND entity_id = $1`, [t2.id]);
    expect(audit[0].after.via).toBe('call');
  });
});
