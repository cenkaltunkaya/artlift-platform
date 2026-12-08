import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORK_HOURS } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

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

describe('Mesai saatleri', () => {
  it('varsayılan hafta içi 09:00–19:00; yetkili değiştirir, diğer ayarlar korunur', async () => {
    const def = await owner.get('/settings/work-hours');
    expect(def.body).toEqual(DEFAULT_WORK_HOURS);

    const days = DEFAULT_WORK_HOURS.days.map((d, i) => (i === 5 ? { open: true, start: '09:00', end: '13:00' } : d));
    const res = await owner.put('/settings/work-hours', { days, holidays: [{ date: '2027-10-29', name: 'Cumhuriyet Bayramı' }, { date: '2027-01-01', name: '' }], handoverTime: '08:30' });
    expect(res.status).toBe(200);
    expect(res.body.days[5]).toEqual({ open: true, start: '09:00', end: '13:00' });
    expect(res.body.holidays.map((h: { date: string }) => h.date)).toEqual(['2027-01-01', '2027-10-29']);

    // Genel ayarları kaydetmek mesai saatlerini silmez.
    const s = await owner.get('/settings');
    const { logoFileId: _l, ...general } = s.body;
    expect((await owner.put('/settings', { ...general, phone: '0224 000 00 00' })).status).toBe(200);
    expect((await owner.get('/settings/work-hours')).body.handoverTime).toBe('08:30');

    const log = await owner.get('/audit-logs?entityType=tenant');
    expect(log.body.items.some((i: { action: string }) => i.action === 'settings.work_hours')).toBe(true);
  });

  it('geçersiz saat ve tekrar eden tatil reddedilir; teknisyen değiştiremez ama okuyabilir', async () => {
    const bad = DEFAULT_WORK_HOURS.days.map((d, i) => (i === 0 ? { open: true, start: '19:00', end: '09:00' } : d));
    const r1 = await owner.put('/settings/work-hours', { ...DEFAULT_WORK_HOURS, days: bad });
    expect(r1.status).toBe(422);
    const r2 = await owner.put('/settings/work-hours', { ...DEFAULT_WORK_HOURS, holidays: [{ date: '2027-01-01' }, { date: '2027-01-01' }] });
    expect(r2.status).toBe(422);
    const r3 = await owner.put('/settings/work-hours', { ...DEFAULT_WORK_HOURS, handoverTime: '25:00' });
    expect(r3.status).toBe(422);

    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    expect((await tech.client.get('/settings/work-hours')).status).toBe(200);
    expect((await tech.client.put('/settings/work-hours', DEFAULT_WORK_HOURS)).status).toBe(403);
  });
});

describe('Nöbet takvimi', () => {
  it('hafta atanır, boşaltılır, değişiklik denetime yazılır; pazartesi olmayan tarih reddedilir', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const set = await owner.put('/on-call/2027-01-04', { userId: tech.id, note: 'Yılbaşı sonrası' });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ weekStart: '2027-01-04', weekEnd: '2027-01-10', note: 'Yılbaşı sonrası', version: 1 });
    expect(set.body.user.id).toBe(tech.id);

    const list = await owner.get('/on-call?from=2026-12-28&weeks=3');
    expect(list.body.weeks.map((w: { weekStart: string }) => w.weekStart)).toEqual(['2026-12-28', '2027-01-04', '2027-01-11']);
    expect(list.body.weeks[0].user).toBeNull();
    expect(list.body.weeks[1].user.phone).toBe('+905332222222');

    const clear = await owner.put('/on-call/2027-01-04', { userId: null });
    expect(clear.body).toMatchObject({ user: null, version: 2 });
    expect((await owner.put('/on-call/2027-01-05', { userId: null })).status).toBe(400);
    expect((await owner.get('/on-call?from=2027-01-05')).status).toBe(422);

    const log = await owner.get('/audit-logs?entityType=on_call_week');
    expect(log.body.items.filter((i: { action: string }) => i.action === 'oncall.update')).toHaveLength(2);
  });

  it('dönüşümlü liste sırayla doldurur, dolu haftalara dokunmaz (istenirse üzerine yazar)', async () => {
    const a = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const b = await createStaff(app, owner, 'Teknisyen', '0533 333 33 33');
    await owner.put('/on-call/2027-01-11', { userId: a.id });

    const r = await owner.post('/on-call/rotate', { startWeek: '2027-01-04', weeks: 4, userIds: [b.id, a.id] });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ created: 3, updated: 0, skipped: 1 });
    const ids = (await owner.get('/on-call?from=2027-01-04&weeks=4')).body.weeks.map((w: { user: { id: string } | null }) => w.user?.id);
    expect(ids).toEqual([b.id, a.id, b.id, a.id]);

    const o = await owner.post('/on-call/rotate', { startWeek: '2027-01-04', weeks: 2, userIds: [a.id], overwrite: true });
    expect(o.body).toEqual({ created: 0, updated: 1, skipped: 0 });

    expect((await owner.post('/on-call/rotate', { startWeek: '2027-01-04', weeks: 2, userIds: [a.id, a.id] })).status).toBe(422);
    expect((await owner.post('/on-call/rotate', { startWeek: '2027-01-06', weeks: 2, userIds: [a.id] })).status).toBe(422);
  });

  it('şu anki durum: mesai bilgisi ve o haftanın nöbetçisi döner', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const now = await owner.get('/on-call/now');
    expect(now.status).toBe(200);
    expect(typeof now.body.inWorkHours).toBe('boolean');
    expect(now.body.user).toBeNull();
    await owner.put(`/on-call/${now.body.weekStart}`, { userId: tech.id });
    expect((await owner.get('/on-call/now')).body.user.id).toBe(tech.id);
  });

  it('yetki: teknisyen nöbet listesini görür ama değiştiremez; ofis personeli değiştirir', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    expect((await tech.client.get('/on-call')).status).toBe(200);
    expect((await tech.client.get('/on-call/staff')).status).toBe(200);
    expect((await tech.client.put('/on-call/2027-01-04', { userId: tech.id })).status).toBe(403);
    expect((await tech.client.post('/on-call/rotate', { startWeek: '2027-01-04', weeks: 1, userIds: [tech.id] })).status).toBe(403);

    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
    expect((await office.client.put('/on-call/2027-01-04', { userId: tech.id })).status).toBe(200);
  });

  it('başka firmanın personeli veya müşteri tarafı kişi nöbetçi yapılamaz; liste firmalar arası sızmaz', async () => {
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const otherTech = await createStaff(app, other, 'Teknisyen', '0533 777 77 77');
    const r = await owner.put('/on-call/2027-01-04', { userId: otherTech.id });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('STAFF_NOT_FOUND');

    await other.put('/on-call/2027-01-04', { userId: otherTech.id });
    const mine = await owner.get('/on-call?from=2027-01-04&weeks=1');
    expect(mine.body.weeks[0].user).toBeNull();
    const staff = await owner.get('/on-call/staff');
    expect(staff.body.map((s: { id: string }) => s.id)).not.toContain(otherTech.id);
  });
});
