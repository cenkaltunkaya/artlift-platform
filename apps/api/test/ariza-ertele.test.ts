import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_WORK_HOURS, istanbulDate, postponeStartMs } from '@artlift/shared';
import { FaultService } from '../src/faults/fault.service.js';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, sms, startApp, type Client } from './helpers.js';

/** Arıza erteleme (Cenk 23.12.2026). Kurallar docs/01 "Arıza erteleme"; teknik ayrıntı docs/02 aynı başlık. */

const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const ALWAYS_OPEN = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };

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

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}
const openedAgo = (id: string, minutes: number) => sql(`UPDATE fault SET created_at = now() - ($2 || ' minutes')::interval WHERE id = $1`, [id, String(minutes)]);

async function setup(c: Client) {
  await c.put('/settings/work-hours', ALWAYS_OPEN);
  const cu = await c.post('/customers', { name: 'Gençsa Sitesi' });
  const b = await c.post('/buildings', { customerId: cu.body.id, name: 'B Blok', latitude: HERE.latitude, longitude: HERE.longitude });
  const e = await c.post('/elevators', { buildingId: b.body.id, name: 'B Blok Asansör' });
  return e.body as { id: string; code: string };
}

const today = () => istanbulDate(new Date());
const notes = async (c: Client, type: string) => ((await c.get('/notifications')).body.items as { type: string; title: string; data: Record<string, unknown> }[]).filter((n) => n.type === type);

describe('Arıza erteleme', () => {
  it('ofis açık arızayı takvimden seçilen güne erteler, rozet bilgisi listede ve ayrıntıda döner, kaldırılır; işlem geçmişine yazılır', async () => {
    const elevator = await setup(owner);
    const f = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Kapı kapanmıyor' })).body as { id: string; number: string };
    const day = addDays(today(), 3);

    const r = await owner.post(`/faults/${f.id}/postpone`, { until: day, reason: 'Yönetici pazartesi binada' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ok: true, postponedUntil: day });

    const list = (await owner.get('/faults')).body.items as { id: string; postponedUntil: string | null; postponeReason: string }[];
    // Gizlenmez: listede kendi sırasında kalır.
    expect(list.find((x) => x.id === f.id)).toMatchObject({ postponedUntil: day, postponeReason: 'Yönetici pazartesi binada' });
    expect((await owner.get(`/faults/${f.id}`)).body).toMatchObject({ postponedUntil: day, postponeReason: 'Yönetici pazartesi binada' });

    // Yeniden erteleme tarihi değiştirir.
    const later = addDays(today(), 10);
    expect((await owner.post(`/faults/${f.id}/postpone`, { until: later })).status).toBe(201);
    expect((await owner.get(`/faults/${f.id}`)).body).toMatchObject({ postponedUntil: later, postponeReason: '' });

    expect((await owner.post(`/faults/${f.id}/unpostpone`)).status).toBe(201);
    expect((await owner.get(`/faults/${f.id}`)).body.postponedUntil).toBeNull();

    const audit = await sql(`SELECT action, before, after FROM audit_log WHERE entity_id = $1 AND action LIKE 'fault.%postpone' ORDER BY created_at`, [f.id]);
    expect(audit.map((a) => a.action)).toEqual(['fault.postpone', 'fault.postpone', 'fault.unpostpone']);
    expect(audit[0].after).toMatchObject({ number: f.number, postponedUntil: day, reason: 'Yönetici pazartesi binada' });
    expect(audit[1].before).toMatchObject({ postponedUntil: day });
    expect(audit[2].before).toMatchObject({ postponedUntil: later });
  });

  it('tarih yarından 90 gün sonrasına kadar; bugün, geçmiş ve 91. gün reddedilir', async () => {
    const elevator = await setup(owner);
    const f = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Ses var' })).body as { id: string };
    for (const bad of [today(), addDays(today(), -1), addDays(today(), 91)]) {
      const r = await owner.post(`/faults/${f.id}/postpone`, { until: bad });
      expect(r.status).toBe(400);
      expect(r.body.code).toBe('FAULT_POSTPONE_RANGE');
    }
    expect((await owner.post(`/faults/${f.id}/postpone`, { until: '2026-02-30' })).status).toBe(422);
    expect((await owner.post(`/faults/${f.id}/postpone`, { until: addDays(today(), 1) })).status).toBe(201);
    expect((await owner.post(`/faults/${f.id}/postpone`, { until: addDays(today(), 90) })).status).toBe(201);
  });

  it('mahsur kalma olan arıza ertelenemez (400); sahada ya da kapanmış arıza ertelenemez', async () => {
    const elevator = await setup(owner);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const day = addDays(today(), 2);
    const trapped = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Mahsur', trapped: true })).body as { id: string };
    const r = await owner.post(`/faults/${trapped.id}/postpone`, { until: day });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('FAULT_TRAPPED_POSTPONE');

    const onSite = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Arıza', assigneeId: tech.id })).body as { id: string };
    expect((await tech.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE, faultId: onSite.id })).status).toBe(201);
    expect((await owner.post(`/faults/${onSite.id}/postpone`, { until: day })).body.code).toBe('FAULT_POSTPONE_STARTED');

    const cancelled = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Arıza 2' })).body as { id: string };
    await owner.post(`/faults/${cancelled.id}/cancel`, { reason: 'Hatalı ihbar' });
    expect((await owner.post(`/faults/${cancelled.id}/postpone`, { until: day })).body.code).toBe('FAULT_CLOSED');
    expect(await sql(`SELECT 1 FROM fault WHERE postponed_until IS NOT NULL`)).toHaveLength(0);
  });

  it('yetki: teknisyen (fault.assign yok) erteleyemez ve kaldıramaz; başka firma göremez', async () => {
    const elevator = await setup(owner);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const f = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Arıza', assigneeId: tech.id })).body as { id: string };
    const day = addDays(today(), 2);
    expect((await tech.client.post(`/faults/${f.id}/postpone`, { until: day })).status).toBe(403);
    expect((await office.client.post(`/faults/${f.id}/postpone`, { until: day })).status).toBe(201);
    expect((await tech.client.post(`/faults/${f.id}/unpostpone`)).status).toBe(403);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.post(`/faults/${f.id}/postpone`, { until: day })).status).toBe(404);
    expect((await other.post(`/faults/${f.id}/unpostpone`)).status).toBe(404);
    expect((await owner.get(`/faults/${f.id}`)).body.postponedUntil).toBe(day);
  });

  it('ertelenen arıza o günün 09:00una kadar Gecikenler ve hedef aşıldı bildirimine girmez; sonra süre o andan sayılır', async () => {
    const elevator = await setup(owner);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const f = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Arıza', assigneeId: tech.id })).body as { id: string };
    const control = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Arıza 2' })).body as { id: string };
    await openedAgo(f.id, 481);
    await openedAgo(control.id, 481);
    const overdueIds = async () => ((await owner.get('/faults?overdue=true')).body.items as { id: string }[]).map((x) => x.id);
    expect((await overdueIds()).sort()).toEqual([f.id, control.id].sort());

    const tomorrow = addDays(today(), 1);
    expect((await owner.post(`/faults/${f.id}/postpone`, { until: tomorrow })).status).toBe(201);
    expect(await overdueIds()).toEqual([control.id]);

    const svc = app.get(FaultService);
    // Şimdi: yalnız ertelenmemiş arızaya uyarı gider.
    expect(await svc.targetAlerts(new Date())).toBe(1);
    const start = postponeStartMs(tomorrow);
    // Ertelenen gün 09:00 + 8 saat dolmadan uyarı yok; dolunca bir kez.
    expect(await svc.targetAlerts(new Date(start + 479 * 60_000))).toBe(0);
    expect(await svc.targetAlerts(new Date(start + 481 * 60_000))).toBe(1);
    expect(await svc.targetAlerts(new Date(start + 500 * 60_000))).toBe(0);
    const n = (await notes(tech.client, 'fault.overdue')).filter((x) => x.data.faultId === f.id);
    expect(n).toHaveLength(1);
  });

  it('erteleme önceden gitmiş hedef aşıldı işaretini sıfırlar; kaldırınca süre açılıştan sayılır', async () => {
    const elevator = await setup(owner);
    const f = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Arıza' })).body as { id: string };
    await openedAgo(f.id, 481);
    const svc = app.get(FaultService);
    expect(await svc.targetAlerts(new Date())).toBe(1);
    await owner.post(`/faults/${f.id}/postpone`, { until: addDays(today(), 1) });
    expect((await sql(`SELECT target_alert_at FROM fault WHERE id = $1`, [f.id]))[0].target_alert_at).toBeNull();
    await owner.post(`/faults/${f.id}/unpostpone`);
    expect(((await owner.get('/faults?overdue=true')).body.items as { id: string }[]).map((x) => x.id)).toEqual([f.id]);
  });

  it('gün gelince (09:00) atanmış teknisyene ve ofise BİR KEZ bildirim; SMS yok; sahaya gidilmiş arızaya gitmez', async () => {
    const elevator = await setup(owner);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const other = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    const f = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Arıza', assigneeId: tech.id })).body as { id: string; number: string };
    const g = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Arıza 2', assigneeId: other.id })).body as { id: string };
    const day = addDays(today(), 2);
    await owner.post(`/faults/${f.id}/postpone`, { until: day });
    await owner.post(`/faults/${g.id}/postpone`, { until: day });
    // İkinci arızaya teknisyen erken gitti: hatırlatma gerekmez.
    expect((await other.client.post('/faults/arrive', { code: elevator.code, method: 'QR', location: HERE, faultId: g.id })).status).toBe(201);
    const svc = app.get(FaultService);
    const smsBefore = sms(app).outbox.length;
    const start = postponeStartMs(day);

    expect(await svc.postponedDue(new Date(start - 60_000))).toBe(0);
    expect(await svc.postponedDue(new Date(start + 60_000))).toBe(1);
    expect(await svc.postponedDue(new Date(start + 120_000))).toBe(0);

    const n = await notes(tech.client, 'fault.postponed_due');
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ title: 'notifications.fault.postponed_due', data: { faultId: f.id, number: f.number } });
    expect(await notes(office.client, 'fault.postponed_due')).toHaveLength(1);
    expect(await notes(owner, 'fault.postponed_due')).toHaveLength(1);
    expect(await notes(other.client, 'fault.postponed_due')).toHaveLength(0);
    expect(sms(app).outbox.length).toBe(smsBefore);

    // Yeniden erteleme hatırlatmayı yeniden kurar.
    const next = addDays(today(), 5);
    await owner.post(`/faults/${f.id}/postpone`, { until: next });
    expect(await svc.postponedDue(new Date(postponeStartMs(next) + 60_000))).toBe(1);
  });

  it('teknisyenin listesi ve saha paketi ertelenen günü taşır, nedeni taşımaz', async () => {
    const elevator = await setup(owner);
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const f = (await owner.post('/faults', { elevatorId: elevator.id, description: 'Arıza', assigneeId: tech.id })).body as { id: string };
    const day = addDays(today(), 4);
    await owner.post(`/faults/${f.id}/postpone`, { until: day, reason: 'İç not' });
    const mine = (await tech.client.get('/faults/mine')).body;
    expect(mine.mine.find((x: { id: string }) => x.id === f.id)).toMatchObject({ postponedUntil: day });
    const pkg = (await tech.client.get('/field/sync')).body;
    const row = pkg.faults.find((x: { id: string }) => x.id === f.id);
    expect(row.postponedUntil).toBe(day);
    expect(row.postponeReason).toBeUndefined();
  });
});
