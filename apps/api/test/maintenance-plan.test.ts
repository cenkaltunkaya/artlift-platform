import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, istanbulDate, periodOf } from '@artlift/shared';
import pg from 'pg';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Bakım planlama (18.12.2026, kullanıcı denemesi): planlanan gün, teknisyen yükü, toplu gün/teknisyen verme. */
const TODAY = istanbulDate();
const PERIOD = periodOf(new Date());
/** Bu ay içinde kalan bir gün (ayın ilk günü ise dünü yoktur; o zaman gecikme testi atlanır). */
const inMonth = (d: string) => d.slice(0, 7) === PERIOD;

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

const notes = async (c: Client, type: string) => (await c.get('/notifications')).body.items.filter((n: { type: string }) => n.type === type);

async function world() {
  const t1 = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const c = await owner.post('/customers', { name: 'Gençsa Sitesi' });
  const b = await owner.post('/buildings', { customerId: c.body.id, name: 'A Blok', region: 'Nilüfer' });
  const day = Number(TODAY.slice(8, 10));
  // e1: varsayılan bakım günü bugün (28'den büyükse gün verilmez); e2, e3: günsüz.
  const e1 = (await owner.post('/elevators', { buildingId: b.body.id, name: 'Yolcu 1', maintenanceTechnicianId: t1.id, maintenanceDay: day <= 28 ? day : null })).body;
  const e2 = (await owner.post('/elevators', { buildingId: b.body.id, name: 'Yolcu 2', maintenanceTechnicianId: t1.id })).body;
  const e3 = (await owner.post('/elevators', { buildingId: b.body.id, name: 'Yük 3', maintenanceTechnicianId: t2.id })).body;
  const list = (await owner.get('/maintenance')).body;
  const byElevator = (id: string) => list.items.find((m: { elevator: { id: string } }) => m.elevator.id === id);
  return { t1, t2, e1, e2, e3, day, list, m1: byElevator(e1.id), m2: byElevator(e2.id), m3: byElevator(e3.id) };
}

describe('Bakım planlama', () => {
  it('asansörün bakım günü ay listesi açılınca planlanan güne yazılır; günsüzler "gün verilmemiş" sayılır', async () => {
    const w = await world();
    expect(w.e1.maintenanceDay).toBe(w.day <= 28 ? w.day : null);
    if (w.day <= 28) {
      expect(w.m1.plannedDate).toBe(TODAY);
      expect(w.list.when).toMatchObject({ TODAY: 1, UNPLANNED: 2, OVERDUE: 0 });
      // Bugüne planlı olan önce gelir.
      expect(w.list.items[0].id).toBe(w.m1.id);
    }
    expect(w.m2.plannedDate).toBeNull();
    expect(w.m2.responsible.id).toBe(w.t1.id);
    // 29-31 gün olarak verilemez (her ayda yok).
    expect((await owner.patch(`/elevators/${w.e2.id}`, { maintenanceDay: 30, version: w.e2.version })).status).toBe(422);
  });

  it('toplu gün ve teknisyen verme: süzgeçler, yük tablosu, bildirim ve işlem geçmişi', async () => {
    const w = await world();
    // Gün bakımın kendi ayı dışında olamaz.
    const nextMonth = `${addDays(`${PERIOD}-28`, 7).slice(0, 7)}-05`;
    expect((await owner.post('/maintenance/plan', { ids: [w.m2.id], plannedDate: nextMonth })).status).toBe(400);
    // Hiçbir şey verilmeden istek geçersiz.
    expect((await owner.post('/maintenance/plan', { ids: [w.m2.id] })).status).toBe(422);

    const lastDay = addDays(`${addDays(`${PERIOD}-28`, 7).slice(0, 7)}-01`, -1);
    const r = await owner.post('/maintenance/plan', { ids: [w.m2.id, w.m3.id], plannedDate: lastDay, technicianId: w.t2.id });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ updated: 2, skipped: 0 });

    // Teknisyen süzgeci o ayki sorumluya göre: m2 artık t2'de, t1'de yalnız m1 kaldı.
    const ofT1 = (await owner.get(`/maintenance?technicianId=${w.t1.id}`)).body.items.map((m: { id: string }) => m.id);
    expect(ofT1).toEqual([w.m1.id]);
    const ofT2 = (await owner.get(`/maintenance?technicianId=${w.t2.id}`)).body.items;
    expect(ofT2.map((m: { id: string }) => m.id).sort()).toEqual([w.m2.id, w.m3.id].sort());
    expect(ofT2[0].plannedDate).toBe(lastDay);
    expect(ofT2[0].responsible.id).toBe(w.t2.id);
    // Asansör kartındaki kalıcı teknisyen değişmedi.
    expect((await owner.get(`/elevators/${w.e2.id}`)).body.maintenanceTechnicianId).toBe(w.t1.id);
    // Yeni teknisyen bildirimi alır ve "Bakımlarım"da gün sırasıyla görür.
    expect(await notes(w.t2.client, 'maintenance.reassigned')).toHaveLength(1);
    expect((await w.t2.client.get('/maintenance/mine')).body.items).toHaveLength(2);

    const load = (await owner.get('/maintenance/workload')).body.items;
    const row = (id: string) => load.find((x: { technician: { id: string } | null }) => x.technician?.id === id);
    expect(row(w.t2.id)).toMatchObject({ total: 2, done: 0 });
    expect(row(w.t1.id)).toMatchObject({ total: 1 });

    // Günü kaldırma.
    expect((await owner.post('/maintenance/plan', { ids: [w.m3.id], plannedDate: null })).body.updated).toBe(1);
    expect((await owner.get(`/maintenance?when=UNPLANNED`)).body.items.map((m: { id: string }) => m.id)).toContain(w.m3.id);

    const audit = await sql(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'maintenance.plan'`);
    expect(audit[0].n).toBe(2);
  });

  it('geçmiş güne planlı ve bitmemiş bakım "Gecikti" olur', async () => {
    const w = await world();
    const yesterday = addDays(TODAY, -1);
    if (!inMonth(yesterday)) return;
    await owner.post('/maintenance/plan', { ids: [w.m2.id], plannedDate: yesterday });
    const overdue = (await owner.get('/maintenance?when=OVERDUE')).body;
    expect(overdue.items.map((m: { id: string }) => m.id)).toEqual([w.m2.id]);
    expect(overdue.items[0].overdue).toBe(true);
    expect(overdue.when.OVERDUE).toBe(1);
    const load = (await owner.get('/maintenance/workload')).body.items;
    expect(load.find((x: { technician: { id: string } | null }) => x.technician?.id === w.t1.id).overdue).toBe(1);
  });

  it('yetki: teknisyen planlayamaz ve yük tablosunu göremez; başlamış bakım planlamada atlanır', async () => {
    const w = await world();
    expect((await w.t1.client.post('/maintenance/plan', { ids: [w.m2.id], plannedDate: TODAY })).status).toBe(403);
    expect((await w.t1.client.get('/maintenance/workload')).status).toBe(403);
    // Ofis personeli planlayabilir. Başlamış bakım atlanır (yalnız "bekliyor" olanlar değişir).
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 333 33 33');
    expect((await office.client.get('/maintenance/workload')).status).toBe(200);
    await sql(`UPDATE maintenance SET status = 'IN_PROGRESS' WHERE id = $1`, [w.m1.id]);
    const r = await office.client.post('/maintenance/plan', { ids: [w.m1.id, w.m2.id], plannedDate: TODAY });
    expect(r.body).toEqual({ updated: 1, skipped: 1 });
    // Bilinmeyen personele verilemez.
    expect((await owner.post('/maintenance/plan', { ids: [w.m2.id], technicianId: crypto.randomUUID() })).status).toBe(400);
  });
});

/** Saha taraması 19.12 (hata 11): ay dönümünde geciken bakım kaybolmaz; sonraki ay önceden planlanır. */
describe('Ay dönümü ve sonraki ay', () => {
  const prevPeriod = addDays(`${PERIOD}-01`, -1).slice(0, 7);
  const nextPeriod = addDays(`${PERIOD}-28`, 7).slice(0, 7);
  const HERE = { latitude: 40.2219, longitude: 28.9667, accuracyM: 10 };
  /** Önceki ayın bakımını elle oluşturur (geçen ay hiç yapılmamış gibi). */
  async function leftover(elevatorId: string, status = 'PLANNED') {
    const id = crypto.randomUUID();
    const t = await sql(`SELECT tenant_id FROM elevator WHERE id = $1`, [elevatorId]);
    await sql(`INSERT INTO maintenance (id, tenant_id, elevator_id, period, status, updated_at) VALUES ($1, $2, $3, $4::date, $5::"MaintenanceStatus", now())`, [id, t[0].tenant_id, elevatorId, `${prevPeriod}-01`, status]);
    return id;
  }
  const ids = (b: { items: { id: string }[] }) => b.items.map((m) => m.id);

  it('önceki aydan kalan yapılmamış bakım bu ayın listesinde "Gecikti" olarak kalır; bitmiş olan gelmez', async () => {
    const w = await world();
    const late = await leftover(w.e2.id);
    const done = await leftover(w.e3.id, 'COMPLETED');
    const list = (await owner.get('/maintenance')).body;
    expect(ids(list)).toContain(late);
    expect(ids(list)).not.toContain(done);
    const row = list.items.find((m: { id: string }) => m.id === late);
    expect(row).toMatchObject({ period: prevPeriod, overdue: true, carriedOver: true });
    // Gecikti süzgecinde ve sayısında; "gün verilmemiş"te ikinci kez sayılmaz.
    const overdue = (await owner.get('/maintenance?when=OVERDUE')).body;
    expect(ids(overdue)).toContain(late);
    expect(overdue.when.OVERDUE).toBeGreaterThanOrEqual(1);
    expect(ids((await owner.get('/maintenance?when=UNPLANNED')).body)).not.toContain(late);
    // Teknisyen yükü ve "Bakımlarım": geciken t1'de sayılır.
    const load = (await owner.get('/maintenance/workload')).body.items;
    expect(load.find((x: { technician: { id: string } | null }) => x.technician?.id === w.t1.id).overdue).toBeGreaterThanOrEqual(1);
    expect(ids((await w.t1.client.get('/maintenance/mine')).body)).toContain(late);
    // Geçen ay seçilince kendi ayında da görünür; raporun ay sayısı geçen aydan kalanı bu aya katmaz.
    expect(ids((await owner.get(`/maintenance?period=${prevPeriod}`)).body)).toContain(late);
    // Bu aydan gün verilebilir (geçen ayın günü de olur), sonraki aydan verilemez.
    expect((await owner.post('/maintenance/plan', { ids: [late], plannedDate: TODAY })).status).toBe(201);
    expect((await owner.post('/maintenance/plan', { ids: [late], plannedDate: `${nextPeriod}-03` })).status).toBe(400);
  });

  it('QR ile başlatınca önce önceki aydan kalan bakım yapılır; bu ayın bakımı bekler', async () => {
    const w = await world();
    const late = await leftover(w.e2.id);
    // Konumsuz binada önce ilk konum kaydedilir (19.12 "İlk işlemde konum kaydı").
    const loc = await w.t1.client.post(`/field/buildings/${w.e2.buildingId}/location`, { latitude: HERE.latitude, longitude: HERE.longitude, accuracy: 10, ref: { type: 'maintenance', id: late } });
    expect(loc.status).toBe(201);
    const start = await w.t1.client.post('/maintenance/start', { code: w.e2.code, method: 'QR', location: HERE });
    expect(start.status).toBe(201);
    expect(start.body.id).toBe(late);
    expect((await owner.get(`/maintenance/${w.m2.id}`)).body.status).toBe('PLANNED');
  });

  it('sonraki ay açılır ve planlanır; daha ilerisi açılmaz', async () => {
    const w = await world();
    const next = (await owner.get(`/maintenance?period=${nextPeriod}`)).body;
    expect(next.items).toHaveLength(3);
    const m = next.items.find((x: { elevator: { id: string } }) => x.elevator.id === w.e2.id);
    expect(m.period).toBe(nextPeriod);
    expect(m.carriedOver).toBe(false);
    expect((await owner.post('/maintenance/plan', { ids: [m.id], plannedDate: `${nextPeriod}-05`, technicianId: w.t2.id })).status).toBe(201);
    expect((await owner.post('/maintenance/plan', { ids: [m.id], plannedDate: TODAY })).status).toBe(400);
    // Bu ayın listesine sonraki ayın kaydı karışmaz.
    expect(ids((await owner.get('/maintenance')).body)).not.toContain(m.id);
    const later = addDays(`${nextPeriod}-28`, 7).slice(0, 7);
    expect((await owner.get(`/maintenance?period=${later}`)).body.items).toHaveLength(0);
    // Teknisyen planlayamaz.
    expect((await w.t1.client.post('/maintenance/plan', { ids: [m.id], plannedDate: `${nextPeriod}-06` })).status).toBe(403);
  });
});

/** Saha taraması 19.12 (hata 18): listedeki "Konum/QR zorunlu" anahtarları firma ayarıdır; yalnız ayar yetkisi değiştirir. */
describe('Bakım listesindeki firma ayarı anahtarları', () => {
  it('ofis personeli ve teknisyen değiştiremez; yetkili değiştirir ve işlem geçmişine yazılır', async () => {
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 333 33 33');
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 444 44 44');
    const cfg = (await owner.get('/settings/maintenance')).body;
    for (const c of [office.client, tech.client]) expect((await c.put('/settings/maintenance', { ...cfg, qrRequired: !cfg.qrRequired })).status).toBe(403);
    expect((await owner.get('/settings/maintenance')).body.qrRequired).toBe(cfg.qrRequired);
    expect((await owner.put('/settings/maintenance', { ...cfg, qrRequired: !cfg.qrRequired })).status).toBe(200);
    const audit = await sql(`SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'settings%'`);
    expect(audit[0].n).toBeGreaterThanOrEqual(1);
  });
});
