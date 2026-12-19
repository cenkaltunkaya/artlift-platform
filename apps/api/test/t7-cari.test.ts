import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORK_HOURS, localParts } from '@artlift/shared';
import { client, createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Ar-Ge tur 7 (hızlı kazanımlar): gece / nöbet hattı ve cari kartındaki açık arızalar. */
const PASS = 'Portal2026x';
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

const allDay = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };
/** Bugünü (Türkiye günü) tatil yaparak "şu an mesai dışı" durumu kurulur. */
const todayOff = () => ({ ...DEFAULT_WORK_HOURS, holidays: [{ date: localParts(new Date()).date, name: 'Test' }] });

async function saveSettings(c: Client, patch: object) {
  const { logoFileId: _l, ...current } = (await owner.get('/settings')).body;
  return c.put('/settings', { ...current, ...patch });
}

async function portalUser() {
  const cu = (await owner.post('/customers', { name: 'Gençsa Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: cu.id, name: 'A Blok' })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Asansör' })).body;
  const phone = '0532 700 00 71';
  expect((await client(app).post('/public/portal/register', { firstName: 'Ayşe', lastName: 'Sakin', password: PASS, kvkk: true, code: e.code, phone, roleKey: 'resident' })).status).toBe(201);
  const id = (await owner.get(`/customer-users?q=7000071`)).body[0].id as string;
  expect((await owner.post(`/portal/approvals/${id}/approve`)).status).toBe(201);
  return loginAs(app, phone, PASS);
}

describe('Gece / nöbet hattı', () => {
  it('ayar kaydedilir, okunur ve işlem geçmişine yazılır', async () => {
    const res = await saveSettings(owner, { phone: '0224 111 22 33', nightPhone: '0532 999 88 77' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ phone: '0224 111 22 33', nightPhone: '0532 999 88 77' });
    expect((await owner.get('/settings')).body.nightPhone).toBe('0532 999 88 77');
    const audit = (await owner.get('/audit-logs?entityType=tenant')).body;
    const row = audit.items.find((a: { action: string }) => a.action === 'settings.update');
    expect(row.after.nightPhone).toBe('0532 999 88 77');
  });

  it('eski istemci alanı göndermese de ayarlar kaydedilir (boş kabul edilir)', async () => {
    const res = await owner.put('/settings', { companyName: 'Artlift', phone: '0224 111 22 33' });
    expect(res.status).toBe(200);
    expect(res.body.nightPhone).toBe('');
  });

  it('portal "Firmayı ara": mesai içinde firma telefonu, mesai dışında nöbet hattı; nöbet hattı yoksa firma telefonu', async () => {
    await saveSettings(owner, { phone: '0224 111 22 33', nightPhone: '0532 999 88 77' });
    const resident = await portalUser();

    expect((await owner.put('/settings/work-hours', allDay)).status).toBe(200);
    // 23:59 (Türkiye) dakikası mesai sayılmaz; o dakikada koşarsa bu adım anlamsız olur.
    if (localParts(new Date()).minutes < 23 * 60 + 59) {
      const me = (await resident.get('/me')).body.tenant;
      expect(me).toMatchObject({ phone: '0224 111 22 33', callPhone: '0224 111 22 33', outOfHours: false });
    }

    expect((await owner.put('/settings/work-hours', todayOff())).status).toBe(200);
    expect((await resident.get('/me')).body.tenant).toMatchObject({ phone: '0224 111 22 33', callPhone: '0532 999 88 77', outOfHours: true });

    await saveSettings(owner, { nightPhone: '' });
    expect((await resident.get('/me')).body.tenant).toMatchObject({ callPhone: '0224 111 22 33', outOfHours: true });

    // Firma telefonu da yoksa aranacak numara yok (ofise uyarı çıkar).
    await saveSettings(owner, { phone: '' });
    expect((await resident.get('/me')).body.tenant.callPhone).toBeNull();
  });

  it('ayar yetkisi olmayan (ofis personeli, portal kişisi) nöbet hattını değiştiremez', async () => {
    await saveSettings(owner, { phone: '0224 111 22 33', nightPhone: '0532 999 88 77' });
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 900 00 71');
    const { logoFileId: _l, ...current } = (await owner.get('/settings')).body;
    expect((await office.client.put('/settings', { ...current, nightPhone: '0555 000 00 00' })).status).toBe(403);
    const resident = await portalUser();
    expect((await resident.put('/settings', { ...current, nightPhone: '0555 000 00 00' })).status).toBe(403);
    expect((await owner.get('/settings')).body.nightPhone).toBe('0532 999 88 77');
  });
});

describe('Cari kartında açık arızalar', () => {
  async function setup() {
    const a = (await owner.post('/customers', { name: 'Yeşilvadi Sitesi' })).body;
    const x = (await owner.post('/customers', { name: 'Başka Apartman' })).body;
    const ba = (await owner.post('/buildings', { customerId: a.id, name: 'A Blok' })).body;
    const bx = (await owner.post('/buildings', { customerId: x.id, name: 'Başka Bina' })).body;
    const ea = (await owner.post('/elevators', { buildingId: ba.id, name: 'Yolcu 1' })).body;
    const ex = (await owner.post('/elevators', { buildingId: bx.id, name: 'Başka Asansör' })).body;
    return { a, x, ea, ex };
  }

  it('yalnız o carinin açık arızaları gelir: mahsur ve acil işaretiyle; iptal edilen ve başka carininki gelmez', async () => {
    const { a, ea, ex } = await setup();
    const open1 = (await owner.post('/faults', { elevatorId: ea.id, description: 'Kapı kapanmıyor' })).body;
    const trapped = (await owner.post('/faults', { elevatorId: ea.id, description: 'İçeride kişi var', trapped: true })).body;
    const cancelled = (await owner.post('/faults', { elevatorId: ea.id, description: 'Mükerrer' })).body;
    expect((await owner.post(`/faults/${cancelled.id}/cancel`, { reason: 'Mükerrer kayıt' })).status).toBe(201);
    const other = (await owner.post('/faults', { elevatorId: ex.id, description: 'Başka carinin arızası' })).body;

    const res = await owner.get(`/faults?tab=open&customerId=${a.id}&limit=20`);
    expect(res.status).toBe(200);
    const ids = res.body.items.map((f: { id: string }) => f.id);
    expect(ids.sort()).toEqual([open1.id, trapped.id].sort());
    expect(ids).not.toContain(other.id);
    expect(ids).not.toContain(cancelled.id);
    // Mahsur olan en üstte; satırda asansör, açılış zamanı ve işaret var.
    expect(res.body.items[0]).toMatchObject({ id: trapped.id, trapped: true, elevator: { name: 'Yolcu 1', building: { name: 'A Blok' } } });
    expect(res.body.items[0].createdAt).toBeTruthy();
  });

  it('arıza listesini görme yetkisi olmayan (teknisyen, portal kişisi) carinin arızalarını bu uçtan göremez', async () => {
    const { a, ea } = await setup();
    await owner.post('/faults', { elevatorId: ea.id, description: 'Kapı kapanmıyor' });
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 900 00 72');
    expect((await tech.client.get(`/faults?tab=open&customerId=${a.id}`)).status).toBe(403);
    const resident = await portalUser();
    expect((await resident.get(`/faults?tab=open&customerId=${a.id}`)).status).toBe(403);
  });
});
