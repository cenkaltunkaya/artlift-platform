import type { INestApplication } from '@nestjs/common';
import { dataCleanupScanSchema, type DataCleanupScan } from '@artlift/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, roleId, startApp, type Client } from './helpers.js';

/**
 * Aşama 15 — test verisi tarama listesi (gereksinimler B.5, Karar 6; mimari 15.9). Tarama yalnız okur: sonunda kayıt
 * sayıları aynı kalır.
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

async function scan(c: Client = owner): Promise<DataCleanupScan> {
  const res = await c.get('/system/data-cleanup/scan');
  expect(res.status).toBe(200);
  return dataCleanupScanSchema.parse(res.body);
}

async function seedData() {
  // Test carisi: bina + asansör + arıza + teklif bağlı
  const tc = (await owner.post('/customers', { name: 'TEST Cari Sitesi', code: 'E2E-01' })).body;
  const tb = (await owner.post('/buildings', { customerId: tc.id, name: 'A Blok' })).body;
  const te = (await owner.post('/elevators', { buildingId: tb.id, name: 'Yolcu' })).body;
  expect((await owner.post('/faults', { elevatorId: te.id, description: 'Kapı kapanmıyor' })).status).toBe(201);
  const m = (await owner.post('/materials', { name: 'Kapı kontağı', unit: 'PIECE', salePrice: 150, vatRate: 20, purchasePrice: 100 })).body;
  const q = await owner.post('/quotes', { type: 'REPAIR', customerId: tc.id, buildingId: tb.id, title: 'Kapı tamiri', lines: [{ materialId: m.id, quantity: 1 }] });
  expect(q.status).toBe(201);

  // Sahte telefonlu cari (adı gerçek görünse de)
  const pc = (await owner.post('/customers', { name: 'Kardelen Apartmanı', phone: '0500 000 00 07' })).body;

  // Gerçek görünen cari: "Testere" ve "Yük testi" eşleşmemeli; telefonu gerçek 0539 hattı
  const rc = (await owner.post('/customers', { name: 'Testere Sanayi Sitesi', phone: '0539 123 45 67' })).body;
  const rb = (await owner.post('/buildings', { customerId: rc.id, name: 'Merkez Blok' })).body;
  const re = (await owner.post('/elevators', { buildingId: rb.id, name: 'Yük' })).body;
  expect((await owner.post('/faults', { elevatorId: re.id, description: 'Yük testi sonrası kabin sarsıntı' })).status).toBe(201);
  // Gerçek carinin altında metni eşleşen arıza ve bina
  const tf = (await owner.post('/faults', { elevatorId: re.id, description: 'Deneme arızası, dikkate almayın' })).body;
  const db = (await owner.post('/buildings', { customerId: rc.id, name: 'Deneme Blok' })).body;
  const de = (await owner.post('/elevators', { buildingId: db.id, name: 'Yolcu' })).body;
  const em = (await owner.post('/elevators', { buildingId: rb.id, name: 'E2E Asansör' })).body;
  const tm = (await owner.post('/materials', { name: 'Test malzemesi', unit: 'PIECE' })).body;
  await owner.post('/materials', { name: 'Testere ağzı', unit: 'PIECE' });

  // Personel: adı "Test" olan teknisyen ve sahte telefonlu ofis personeli; gerçek görünen personel
  const t1 = await createStaff(app, owner, 'Teknisyen', '+905321230001');
  const t2 = await createStaff(app, owner, 'Ofis Personeli', '0539 000 00 42');
  // createStaff ad olarak "Test" verir: gerçek görünen kişi elle eklenir
  const real = await owner.post('/users', { firstName: 'Mehmet', lastName: 'Kaya', phone: '0539 777 66 55', roleAssignments: [{ roleId: await roleId(owner, 'Teknisyen') }] });
  expect(real.status).toBe(201);

  // Başka firma: kendi TEST carisi bu firmada görünmemeli
  const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
  expect((await other.post('/customers', { name: 'TEST Başka Firma Carisi' })).status).toBe(201);

  return { tc, tb, te, pc, rc, rb, re, tf, db, de, em, tm, t1, t2, realId: real.body.user.id as string };
}

describe('Veri temizliği taraması — yetki', () => {
  it('teknisyen ve ofis personeli 403; başka firmanın sahibi 403', async () => {
    for (const [role, phone] of [
      ['Teknisyen', '+905301110001'],
      ['Ofis Personeli', '+905301110002'],
    ] as const) {
      const { client: c } = await createStaff(app, owner, role, phone);
      expect((await c.get('/system/data-cleanup/scan')).status).toBe(403);
    }
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get('/system/data-cleanup/scan')).status).toBe(403);
  });
});

describe('Veri temizliği taraması — ölçütler', () => {
  it('sahip listeyi görür; test carisi, sahte telefon ve metni eşleşen kayıtlar yakalanır, gerçek görünenler yakalanmaz', async () => {
    const s = await seedData();
    const r = await scan();

    // Cariler
    const ids = r.customers.map((c) => c.id);
    expect(ids).toContain(s.tc.id);
    expect(ids).toContain(s.pc.id);
    expect(ids).not.toContain(s.rc.id);
    expect(r.customers.some((c) => c.name.includes('Başka Firma'))).toBe(false);
    const tc = r.customers.find((c) => c.id === s.tc.id)!;
    expect(tc.reasons).toEqual(
      expect.arrayContaining([
        { code: 'TEXT_START', field: 'name', word: 'test' },
        { code: 'TEXT_START', field: 'code', word: 'e2e' },
      ]),
    );
    expect(tc.counts).toMatchObject({ buildings: 1, elevators: 1, faults: 1, quotes: 1, maintenances: 0, payments: 0 });
    expect(tc.balance).toBe('0.00');
    expect(r.customers.find((c) => c.id === s.pc.id)!.reasons).toEqual([{ code: 'FAKE_PHONE', field: 'phone' }]);

    // Test carisine bağlı olmayan bina ve asansörler
    expect(r.buildings.map((b) => b.id)).toEqual([s.db.id]);
    expect(r.buildings[0]!.counts.elevators).toBe(1);
    expect(r.buildings[0]!.customerName).toBe('Testere Sanayi Sitesi');
    // Deneme Blok'un asansörü binayla gelir, ayrıca listelenmez; E2E adlı asansör listelenir
    expect(r.elevators.map((e) => e.id)).toEqual([s.em.id]);

    // Arıza: gerçek carinin "Deneme" arızası yakalanır, "Yük testi" yakalanmaz; test carisinin arızası cari sayısında
    expect(r.faults.map((f) => f.id)).toEqual([s.tf.id]);
    expect(r.faults[0]!.reasons).toEqual([{ code: 'TEXT_START', field: 'description', word: 'deneme' }]);
    expect(r.quotes).toEqual([]);

    // Malzeme: "Test malzemesi" var, "Testere ağzı" yok
    expect(r.materials.map((m) => m.id)).toEqual([s.tm.id]);

    // Kullanıcılar: "Test" adlı iki personel; ikincisi ayrıca sahte telefonlu; gerçek kişi ve sahip yok
    const users = new Map(r.users.map((u) => [u.id, u]));
    expect(users.has(s.t1.id)).toBe(true);
    expect(users.get(s.t2.id)!.reasons).toEqual(
      expect.arrayContaining([
        { code: 'TEXT_START', field: 'firstName', word: 'test' },
        { code: 'FAKE_PHONE', field: 'phone' },
      ]),
    );
    expect(users.get(s.t2.id)!.phone).toBe('+90 539 *** ** 42');
    expect(users.get(s.t1.id)!.roles).toEqual(['Teknisyen']);
    expect(users.has(s.realId)).toBe(false);
    expect([...users.values()].some((u) => u.self)).toBe(false);

    // Özet: eşleşen sayılar ve gerçek görünen iş kayıtları
    expect(r.summary.matched).toMatchObject({ customers: 2, buildings: 1, elevators: 1, faults: 1, materials: 1, users: 2 });
    // Gerçek: Testere Sanayi carisi; "Yük testi" arızası (Deneme arızası ve test carisinin arızası hariç)
    expect(r.summary.real).toEqual({ customers: 1, faults: 1, maintenances: 0, quotes: 0, payments: 0 });
  });

  it('sahte telefonlu sahip "siz" olarak işaretlenir', async () => {
    const me = (await owner.get('/me')).body;
    // Sahibin telefonu sahte aralığa alınır (canlıdaki tohum hesabı 0500 000 00 00 gibi)
    const { Client: PgClient } = (await import('pg')).default;
    const db = new PgClient({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
    await db.connect();
    await db.query(`UPDATE app_user SET phone = '+905000000000' WHERE id = $1`, [me.id ?? me.user?.id]);
    await db.end();
    const r = await scan();
    const self = r.users.find((u) => u.self);
    expect(self?.reasons).toEqual([{ code: 'FAKE_PHONE', field: 'phone' }]);
  });

  it('tarama hiçbir şey silmez veya değiştirmez', async () => {
    await seedData();
    const before = (await owner.get('/customers?pageSize=100')).body;
    const a = await scan();
    const b = await scan();
    expect(b.summary).toEqual(a.summary);
    expect((await owner.get('/customers?pageSize=100')).body).toEqual(before);
  });
});
