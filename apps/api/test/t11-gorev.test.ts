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

describe('Görevler Todoist düzeni (24.12.2026)', () => {
  it('tarihsiz görev ve öncelik: tarihsizler en sonda, aynı zamanda Acil önce; tarihsize bildirim gitmez', async () => {
    const svc = app.get(TasksService);
    const at = inMinutes(60);
    const meId = (await owner.get('/me')).body.user.id as string;
    await owner.post('/tasks', { title: 'Tarihsiz', assigneeId: meId, dueAt: null });
    await owner.post('/tasks', { title: 'Normal', assigneeId: meId, dueAt: at });
    await owner.post('/tasks', { title: 'Acil', assigneeId: meId, dueAt: at, priority: 'URGENT' });
    await owner.post('/tasks', { title: 'Çok acil', assigneeId: meId, dueAt: inMinutes(120), priority: 'VERY_URGENT' });
    await owner.post('/tasks', { title: 'Önce', assigneeId: meId, dueAt: inMinutes(10), priority: 'NORMAL' });
    expect((await owner.post('/tasks', { title: 'x', assigneeId: meId, priority: 'P1' })).status).toBe(422);
    const list = (await owner.get('/tasks?view=mine')).body;
    // Aynı gün içinde öncelik saatten önce gelir (Çok acil 2 saat sonra olsa da en üstte).
    const titles = list.items.map((x: { title: string }) => x.title);
    if (new Date(inMinutes(120)).toLocaleDateString('tr', { timeZone: 'Europe/Istanbul' }) === new Date().toLocaleDateString('tr', { timeZone: 'Europe/Istanbul' }))
      expect(titles).toEqual(['Çok acil', 'Acil', 'Önce', 'Normal', 'Tarihsiz']);
    expect(titles.at(-1)).toBe('Tarihsiz');
    const nodate = list.items.find((x: { title: string }) => x.title === 'Tarihsiz');
    expect(nodate).toMatchObject({ dueAt: null, overdue: false, priority: 'NORMAL' });
    // Tarih kaldırılabilir, sonra yeniden verilebilir.
    const acil = list.items.find((x: { title: string }) => x.title === 'Acil');
    const cleared = await owner.patch(`/tasks/${acil.id}`, { version: acil.version, dueAt: null, priority: 'IMPORTANT' });
    expect(cleared.body).toMatchObject({ dueAt: null, priority: 'IMPORTANT' });
    expect(await svc.dueAlerts(new Date(Date.now() + 365 * 86_400_000))).toBe(0);
  });

  it('çentik: tamamla → geri aç; teknisyen kendi görevini erteler, başkasınınkini erteleyemez/açamaz', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const tech2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const svc = app.get(TasksService);
    const mine = (await office.client.post('/tasks', { title: 'Buton siparişi', assigneeId: tech.id, dueAt: inMinutes(-1) })).body;
    const other = (await office.client.post('/tasks', { title: 'Başkasının', assigneeId: tech2.id, dueAt: inMinutes(30) })).body;

    // Geri aç yalnız tamamlanmışta.
    expect((await tech.client.post(`/tasks/${mine.id}/reopen`)).body.code).toBe('TASK_NOT_DONE');
    expect((await tech.client.post(`/tasks/${mine.id}/complete`, { note: 'Sipariş geçildi' })).status).toBe(201);
    const reopened = await tech.client.post(`/tasks/${mine.id}/reopen`);
    expect(reopened.status).toBe(201);
    expect(reopened.body).toMatchObject({ status: 'OPEN', completedAt: null, completionNote: null, completedByName: null });

    // Erteleme: yeni zaman, bildirim yeniden kurulur.
    await office.client.post(`/tasks/${other.id}/complete`);
    expect(await svc.dueAlerts()).toBe(1);
    const later = inMinutes(90);
    const sn = await tech.client.post(`/tasks/${mine.id}/snooze`, { dueAt: later });
    expect(sn.status).toBe(201);
    expect(new Date(sn.body.dueAt).toISOString()).toBe(later);
    expect(await svc.dueAlerts(new Date(Date.now() + 91 * 60_000))).toBe(1);
    expect((await tech.client.post(`/tasks/${mine.id}/snooze`, { dueAt: '2026-12-25T09:00' })).status).toBe(422);

    // Başkasının görevi teknisyene "bulunamadı".
    expect((await tech.client.post(`/tasks/${other.id}/snooze`, { dueAt: later })).status).toBe(404);
    expect((await tech.client.post(`/tasks/${other.id}/reopen`)).status).toBe(404);

    const audit = await sql(`SELECT action FROM audit_log WHERE entity_type = 'task' AND entity_id = $1 ORDER BY created_at`, [mine.id]);
    expect(audit.map((a) => a.action)).toEqual(['task.create', 'task.complete', 'task.reopen', 'task.snooze']);
  });

  it('Sil: yalnız görev yöneticisi; listeden kalkar, Silinenler\'de görünür, geri getirilir; silinene bildirim gitmez', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const svc = app.get(TasksService);
    const task = (await office.client.post('/tasks', { title: 'Silinecek', assigneeId: tech.id, dueAt: inMinutes(-1) })).body;

    // Teknisyen kendi görevini de silemez.
    expect((await tech.client.post(`/tasks/${task.id}/delete`, {})).status).toBe(403);
    expect((await office.client.post(`/tasks/${task.id}/delete`, { reason: 'Yanlış açıldı' })).status).toBe(201);
    expect((await office.client.post(`/tasks/${task.id}/delete`, {})).body.code).toBe('RECORD_ALREADY_DELETED');
    expect((await tech.client.get('/tasks?view=mine')).body.items).toHaveLength(0);
    expect((await office.client.get('/tasks?view=all&status=done')).body.items).toHaveLength(0);
    expect(await svc.dueAlerts()).toBe(0);
    // Tamamlama / erteleme silinmiş görevde "bulunamadı".
    expect((await tech.client.post(`/tasks/${task.id}/complete`)).status).toBe(404);

    const deleted = (await owner.get('/deleted-records?type=task')).body.items;
    expect(deleted).toMatchObject([{ type: 'task', id: task.id, number: 'Silinecek', canRestore: true }]);
    // Ayrıntı açılır (silindi işaretiyle).
    expect((await office.client.get(`/tasks/${task.id}`)).body.deletedAt).not.toBeNull();

    expect((await tech.client.post(`/tasks/${task.id}/restore`)).status).toBe(403);
    expect((await office.client.post(`/tasks/${task.id}/restore`)).status).toBe(201);
    expect((await office.client.post(`/tasks/${task.id}/restore`)).body.code).toBe('RECORD_NOT_DELETED');
    expect((await tech.client.get('/tasks?view=mine')).body.items).toHaveLength(1);
    const audit = await sql(`SELECT action FROM audit_log WHERE entity_type = 'task' AND entity_id = $1 ORDER BY created_at`, [task.id]);
    expect(audit.map((a) => a.action)).toEqual(['task.create', 'task.delete', 'task.restore']);
    // Kayıt hiçbir zaman gerçekten silinmez.
    expect((await sql(`SELECT count(*)::int AS n FROM task WHERE id = $1`, [task.id]))[0].n).toBe(1);
  });

  it('Tamamlananlar arşivi: iptal edilenler de görünür, en yeni önce, başlık/notta aranır; başka firmanın göremez', async () => {
    const meId = (await owner.get('/me')).body.user.id as string;
    const a = (await owner.post('/tasks', { title: 'Ametal buton siparişi', note: 'Efe Plaza', assigneeId: meId, dueAt: inMinutes(5) })).body;
    const b = (await owner.post('/tasks', { title: 'Yükseliş fiyat', assigneeId: meId, dueAt: inMinutes(5) })).body;
    const c = (await owner.post('/tasks', { title: 'Eski iptal', assigneeId: meId, dueAt: inMinutes(5) })).body;
    await owner.post(`/tasks/${a.id}/complete`);
    await owner.post(`/tasks/${c.id}/cancel`);
    await owner.post(`/tasks/${b.id}/complete`);
    const done = (await owner.get('/tasks?view=all&status=done')).body.items.map((x: { title: string }) => x.title);
    expect(done).toEqual(['Yükseliş fiyat', 'Ametal buton siparişi', 'Eski iptal']);
    expect((await owner.get(`/tasks?view=all&status=done&q=${encodeURIComponent('efe plaza')}`)).body.items.map((x: { id: string }) => x.id)).toEqual([a.id]);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get('/tasks?view=all&status=done')).body.items).toHaveLength(0);
    expect((await other.post(`/tasks/${a.id}/reopen`)).status).toBe(404);
    expect((await other.post(`/tasks/${a.id}/delete`, {})).status).toBe(404);
  });
});

describe('Alt görevler (24.12.2026)', () => {
  it('alt görev üst görevin kişisini taşır, ana listede görünmez; üst görev tamamlanınca alt görevler de tamamlanır', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const { customerId } = await customer(owner);
    const parent = (await office.client.post('/tasks', { title: 'Buton siparişi', assigneeId: tech.id, dueAt: inMinutes(60), ref: { type: 'CUSTOMER', id: customerId } })).body;
    const s1 = await office.client.post('/tasks', { title: 'Fiyat al', note: 'Ametal', assigneeId: office.id, parentId: parent.id });
    expect(s1.status).toBe(201);
    expect(s1.body).toMatchObject({ parentId: parent.id, assignee: { id: tech.id }, customer: { id: customerId } });
    const s2 = (await office.client.post('/tasks', { title: 'Sipariş geç', assigneeId: office.id, parentId: parent.id })).body;
    // Alt görevin altına görev olmaz; alt göreve ayrı kayıt bağlanmaz; teknisyen alt görev açamaz.
    expect((await office.client.post('/tasks', { title: 'x', assigneeId: office.id, parentId: s2.id })).body.code).toBe('TASK_PARENT_IS_SUBTASK');
    expect((await office.client.post('/tasks', { title: 'x', assigneeId: office.id, parentId: parent.id, ref: { type: 'CUSTOMER', id: customerId } })).body.code).toBe('TASK_SUBTASK_REF');
    expect((await tech.client.post('/tasks', { title: 'x', assigneeId: tech.id, parentId: parent.id })).status).toBe(403);

    const list = (await tech.client.get('/tasks?view=mine')).body;
    expect(list.items.map((x: { id: string }) => x.id)).toEqual([parent.id]);
    expect(list.counts.open).toBe(1);
    expect(list.items[0].subtaskCount).toEqual({ done: 0, total: 2 });
    // Teknisyen kendi alt görevini çentikler.
    expect((await tech.client.post(`/tasks/${s1.body.id}/complete`)).status).toBe(201);
    expect((await tech.client.get(`/tasks/${parent.id}`)).body.subtaskCount).toEqual({ done: 1, total: 2 });
    // Kişi üst görevde değişir, alt görevler de geçer; alt görevde elle değişmez.
    const cur = (await office.client.get(`/tasks/${parent.id}`)).body;
    await office.client.patch(`/tasks/${parent.id}`, { version: cur.version, assigneeId: office.id });
    expect((await office.client.get(`/tasks/${s2.id}`)).body.assignee.id).toBe(office.id);
    const s2now = (await office.client.get(`/tasks/${s2.id}`)).body;
    expect((await office.client.patch(`/tasks/${s2.id}`, { version: s2now.version, assigneeId: tech.id })).body.code).toBe('TASK_SUBTASK_ASSIGNEE');

    await office.client.post(`/tasks/${parent.id}/complete`);
    expect((await office.client.get(`/tasks/${s2.id}`)).body.status).toBe('DONE');
  });

  it('sürükle-bırak: görev başka görevin altına taşınır ve çıkarılır; alt görevi olan taşınmaz; silme alt görevleriyle', async () => {
    const meId = (await owner.get('/me')).body.user.id as string;
    const a = (await owner.post('/tasks', { title: 'Efe Plaza işleri', assigneeId: meId, dueAt: inMinutes(60) })).body;
    const b = (await owner.post('/tasks', { title: 'Kapı kontağı al', assigneeId: meId, dueAt: inMinutes(90) })).body;
    const c = (await owner.post('/tasks', { title: 'Başka iş', assigneeId: meId, dueAt: null })).body;
    const moved = await owner.patch(`/tasks/${b.id}`, { version: b.version, parentId: a.id });
    expect(moved.status).toBe(200);
    expect(moved.body.parentId).toBe(a.id);
    expect((await owner.get('/tasks?view=mine')).body.items.map((x: { id: string }) => x.id)).toEqual([a.id, c.id]);
    // Kendi altına ya da alt görevi olan görev taşınamaz.
    const aNow = (await owner.get(`/tasks/${a.id}`)).body;
    expect((await owner.patch(`/tasks/${a.id}`, { version: aNow.version, parentId: c.id })).body.code).toBe('TASK_HAS_SUBTASKS');
    expect((await owner.patch(`/tasks/${c.id}`, { version: c.version, parentId: c.id })).body.code).toBe('TASK_PARENT');
    expect((await owner.patch(`/tasks/${c.id}`, { version: c.version, parentId: b.id })).body.code).toBe('TASK_PARENT_IS_SUBTASK');
    // Alt görevden çıkar.
    const out = await owner.patch(`/tasks/${b.id}`, { version: moved.body.version, parentId: null });
    expect(out.body.parentId).toBeNull();
    await owner.patch(`/tasks/${b.id}`, { version: out.body.version, parentId: a.id });

    // Üst görev silinince alt görevler de gizlenir; Silinenler'de yalnız üst görev; geri getirince birlikte gelir.
    await owner.post(`/tasks/${a.id}/delete`, {});
    expect((await owner.get(`/tasks/${b.id}`)).body.deletedAt).not.toBeNull();
    expect((await owner.get('/deleted-records?type=task')).body.items.map((x: { id: string }) => x.id)).toEqual([a.id]);
    await owner.post(`/tasks/${a.id}/restore`);
    expect((await owner.get(`/tasks/${a.id}`)).body.subtaskCount.total).toBe(1);
  });
});

describe('Saatsiz görev (24.12.2026)', () => {
  it('yalnız gün verilen görev 09:00\'da değil gün bitince gecikir; saat verilince saatli olur', async () => {
    const meId = (await owner.get('/me')).body.user.id as string;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
    const yesterday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() - 86_400_000));
    const a = (await owner.post('/tasks', { title: 'Bugün saatsiz', assigneeId: meId, dueAt: `${today}T09:00:00+03:00`, allDay: true })).body;
    const b = (await owner.post('/tasks', { title: 'Dün saatsiz', assigneeId: meId, dueAt: `${yesterday}T09:00:00+03:00`, allDay: true })).body;
    expect(a).toMatchObject({ allDay: true });
    const list = (await owner.get('/tasks?view=mine')).body;
    const byTitle = (t: string) => list.items.find((x: { title: string }) => x.title === t);
    expect(byTitle('Bugün saatsiz').overdue).toBe(false);
    expect(byTitle('Dün saatsiz').overdue).toBe(true);
    expect(list.counts.overdue).toBe(1);
    expect(list.counts.today).toBe(1);
    expect((await owner.get('/tasks?view=mine&due=overdue')).body.items.map((x: { id: string }) => x.id)).toEqual([b.id]);
    // Saat verilince saatli olur; tarih kaldırılınca saatsiz işareti de kalkar.
    const timed = await owner.patch(`/tasks/${a.id}`, { version: a.version, dueAt: `${today}T23:30:00+03:00`, allDay: false });
    expect(timed.body.allDay).toBe(false);
    const cleared = await owner.patch(`/tasks/${b.id}`, { version: b.version, dueAt: null });
    expect(cleared.body).toMatchObject({ dueAt: null, allDay: false });
    // Ertelemede saatsiz seçilebilir.
    const sn = await owner.post(`/tasks/${a.id}/snooze`, { dueAt: `${today}T09:00:00+03:00`, allDay: true });
    expect(sn.body.allDay).toBe(true);
  });
});

describe('Nerede / kimin için ve çözüm ortağı (24.12.2026)', () => {
  it('görevde cari ya da serbest yazı, çözüm ortağı; hızlı ekleme; aramada bulunur; firma kartında görünür', async () => {
    const meId = (await owner.get('/me')).body.user.id as string;
    const { customerId } = await customer(owner);
    // Hızlı ekleme: yalnız ad; aynı ad ikinci kez açılmaz, aynı kart döner.
    const p1 = await owner.post('/partners', { name: 'Ametal  Asansör' });
    expect(p1.status).toBe(201);
    expect(p1.body).toMatchObject({ name: 'Ametal Asansör', kind: 'SUPPLIER' });
    expect((await owner.post('/partners', { name: 'ametal asansör' })).body.id).toBe(p1.body.id);
    expect((await owner.get('/partners?q=amet')).body.items.map((x: { id: string }) => x.id)).toEqual([p1.body.id]);

    const a = await owner.post('/tasks', { title: 'Kapı kontağı fiyatı', assigneeId: meId, customerId, partnerId: p1.body.id, placeText: 'yok sayılır' });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ customer: { id: customerId, name: 'Gençsa Sitesi' }, placeText: null, partner: { id: p1.body.id, name: 'Ametal Asansör' } });
    const b = await owner.post('/tasks', { title: 'Halat ölçüsü', assigneeId: meId, placeText: 'Efe Plaza' });
    expect(b.body).toMatchObject({ customer: null, placeText: 'Efe Plaza', partner: null });
    // Arama: cari adı, serbest yazı ve firma adı.
    const search = async (q: string) => ((await owner.get(`/tasks?view=mine&status=all&q=${encodeURIComponent(q)}`)).body.items as { id: string }[]).map((x) => x.id);
    expect(await search('Gençsa')).toEqual([a.body.id]);
    expect(await search('efe pla')).toEqual([b.body.id]);
    expect(await search('Ametal')).toEqual([a.body.id]);
    // Serbest yazıdan cariye geçince yazı silinir; cari kaldırılabilir; firma değişir.
    const p2 = (await owner.post('/partners', { name: 'Yükseliş Asansör' })).body;
    const u = await owner.patch(`/tasks/${b.body.id}`, { version: b.body.version, customerId, partnerId: p2.id });
    expect(u.body).toMatchObject({ customer: { id: customerId }, placeText: null, partner: { id: p2.id } });
    const u2 = await owner.patch(`/tasks/${b.body.id}`, { version: u.body.version, customerId: null, placeText: 'Depo', partnerId: null });
    expect(u2.body).toMatchObject({ customer: null, placeText: 'Depo', partner: null });
    // Bağlı kayıtlı görevde cari elle değişmez.
    const other = await customer(owner, 'Başka Site');
    const r = (await owner.post('/tasks', { title: 'Bağlı', assigneeId: meId, ref: { type: 'CUSTOMER', id: customerId } })).body;
    expect((await owner.patch(`/tasks/${r.id}`, { version: r.version, customerId: other.customerId })).status).toBe(400);
    // Arşivdeki firma seçilemez; olmayan cari seçilemez.
    await owner.post(`/stock/suppliers/${p2.id}/archive`, {});
    expect((await owner.post('/tasks', { title: 'x', assigneeId: meId, partnerId: p2.id })).status).toBe(400);
    expect((await owner.post('/tasks', { title: 'x', assigneeId: meId, customerId: '0190a000-0000-7000-8000-000000000000' })).status).toBe(400);
    // Firma kartında görev ve kişiler.
    const card = (await owner.get(`/stock/suppliers/${p1.body.id}`)).body;
    expect(card.tasks.map((x: { id: string }) => x.id)).toEqual([a.body.id]);
  });

  it('teknisyen firma arar ama ekleyemez; görevi kendisine ait değilse göremez', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 555 55 01');
    await owner.post('/partners', { name: 'Bursa Asansör Market' });
    expect((await tech.client.get('/partners?q=bursa')).body.items).toHaveLength(1);
    expect((await tech.client.post('/partners', { name: 'Yeni Firma' })).status).toBe(403);
    // Firma kartı (vergi, IBAN) stok görme izni ister.
    const id = (await tech.client.get('/partners?q=bursa')).body.items[0].id;
    expect((await tech.client.get(`/stock/suppliers/${id}`)).status).toBe(403);
    expect(Object.keys((await tech.client.get('/partners?q=bursa')).body.items[0]).sort()).toEqual(['id', 'kind', 'name', 'phone']);
  });
});

type UpFile = { field: string; name: string; type: string; data: Buffer };
async function upload(c: Client, url: string, files: UpFile[]) {
  let r = c.agent.post(`/api/v1${url}`).set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' });
  for (const f of files) r = r.attach(f.field, f.data, { filename: f.name, contentType: f.type });
  return r;
}

describe('Tekrarlayan görev ve ekler (24.12.2026, 3. adım)', () => {
  it('her hafta tekrarlayan görev tamamlanınca sonraki açılır (alt görevleriyle); Geri al sonrakini kaldırır', async () => {
    const meId = (await owner.get('/me')).body.user.id as string;
    // Tarihsiz tekrar olmaz.
    expect((await owner.post('/tasks', { title: 'x', assigneeId: meId, recurrence: 'WEEKLY' })).status).toBe(400);
    const due = new Date(Math.ceil((Date.now() + 3_600_000) / 60_000) * 60_000).toISOString();
    const t = (await owner.post('/tasks', { title: 'Haftalık kasa sayımı', assigneeId: meId, dueAt: due, recurrence: 'WEEKLY', priority: 'IMPORTANT', placeText: 'Ofis' })).body;
    expect(t.recurrence).toBe('WEEKLY');
    await owner.post('/tasks', { title: 'Çekmece', assigneeId: meId, parentId: t.id });
    // Alt görev tekrarlanamaz.
    expect((await owner.post('/tasks', { title: 'y', assigneeId: meId, parentId: t.id, dueAt: due, recurrence: 'DAILY' })).status).toBe(400);
    const done = await owner.post(`/tasks/${t.id}/complete`, {});
    expect(done.status).toBe(201);
    expect(done.body.next).toBeTruthy();
    expect(new Date(done.body.next.dueAt).getTime() - new Date(due).getTime()).toBe(7 * 86_400_000);
    const next = (await owner.get(`/tasks/${done.body.next.id}`)).body;
    expect(next).toMatchObject({ title: 'Haftalık kasa sayımı', recurrence: 'WEEKLY', priority: 'IMPORTANT', placeText: 'Ofis', status: 'OPEN' });
    expect(next.subtasks.map((x: { title: string; status: string }) => [x.title, x.status])).toEqual([['Çekmece', 'OPEN']]);
    // Geri al: sonraki görev (dokunulmamış) kaldırılır.
    await owner.post(`/tasks/${t.id}/reopen`, {});
    expect((await owner.get(`/tasks/${done.body.next.id}`)).body.deletedAt).not.toBeNull();
    const open = (await owner.get('/tasks?view=mine')).body.items.filter((x: { title: string }) => x.title === 'Haftalık kasa sayımı');
    expect(open).toHaveLength(1);
    // Tarih kaldırılınca tekrar da kalkar.
    const cur = (await owner.get(`/tasks/${t.id}`)).body;
    const u = await owner.patch(`/tasks/${t.id}`, { version: cur.version, dueAt: null });
    expect(u.body.recurrence).toBeNull();
  });

  it('fotoğraf / PDF eki eklenir, indirilir, kaldırılır; başka dosya türü ve başkasının görevi reddedilir', async () => {
    const meId = (await owner.get('/me')).body.user.id as string;
    const t = (await owner.post('/tasks', { title: 'Ekli görev', assigneeId: meId })).body;
    const pdf = Buffer.from('%PDF-1.4\n%test\n');
    const up = await upload(owner, `/tasks/${t.id}/files`, [{ field: 'files', name: 'teklif.pdf', type: 'application/pdf', data: pdf }]);
    expect(up.status).toBe(201);
    expect(up.body.files).toHaveLength(1);
    expect(up.body.files[0]).toMatchObject({ name: 'teklif.pdf', mime: 'application/pdf' });
    const fid = up.body.files[0].id as string;
    const dl = await owner.get(`/tasks/${t.id}/files/${fid}`);
    expect(dl.status).toBe(200);
    expect((await upload(owner, `/tasks/${t.id}/files`, [{ field: 'files', name: 'a.txt', type: 'text/plain', data: Buffer.from('merhaba') }])).status).toBe(400);
    // Teknisyen kendisine atanmamış görevi görmez, ek ekleyemez.
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 555 55 09');
    expect((await upload(tech.client, `/tasks/${t.id}/files`, [{ field: 'files', name: 'b.pdf', type: 'application/pdf', data: pdf }])).status).toBe(404);
    expect((await tech.client.get(`/tasks/${t.id}/files/${fid}`)).status).toBe(404);
    const rm = await owner.post(`/tasks/${t.id}/files/${fid}/remove`, {});
    expect(rm.body.files).toHaveLength(0);
    expect((await owner.get(`/tasks/${t.id}/files/${fid}`)).status).toBe(404);
  });
});
