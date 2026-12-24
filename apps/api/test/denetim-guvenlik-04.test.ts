import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SCOPED_SEARCH_DAILY_ALERT } from '@artlift/shared';
import { createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Denetim 24.12.2026, guvenlik-04: "yalnız kendi işleri" kapsamlı teknisyen aramayla müşteri rehberini toplayamaz. */
let app: INestApplication;
let owner: Client;
let tech: { id: string; client: Client };
let other: { id: string; client: Client };
let mine: { customer: { id: string }; elevator: { id: string; code: string } };
let foreign: { customer: { id: string }; elevator: { id: string; code: string } };
let poolFaultId: string;
let pool: { customer: { id: string }; elevator: { id: string; code: string } };

async function site(name: string, phone: string) {
  const customer = (await owner.post('/customers', { name, phone, taxNumber: '1234567890', contactName: 'Gizli Kişi', email: `${phone.slice(-4)}@example.com` })).body;
  const b = (await owner.post('/buildings', { customerId: customer.id, name: `${name} Blok`, managerName: 'Yönetici Bey', managerPhone: phone, latitude: 40.21, longitude: 28.97 })).body;
  const elevator = (await owner.post('/elevators', { buildingId: b.id, name: 'Asansör' })).body;
  return { customer, elevator };
}

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  tech = await createStaff(app, owner, 'Teknisyen', '0533 715 04 01');
  other = await createStaff(app, owner, 'Teknisyen', '0533 715 04 02');
  mine = await site('Araz Sitesi', '+905320000401');
  foreign = await site('Arda Apartmanı', '+905320000402');
  pool = await site('Aras Plaza', '+905320000403');
  // Kendi işi: teknisyene atanmış arıza. Başkasının işi: diğer teknisyene atanmış. Havuz: kimseye atanmamış.
  expect((await owner.post('/faults', { elevatorId: mine.elevator.id, description: 'Kendi işi', assigneeId: tech.id })).status).toBe(201);
  expect((await owner.post('/faults', { elevatorId: foreign.elevator.id, description: 'Başkasının işi', assigneeId: other.id })).status).toBe(201);
  const pf = await owner.post('/faults', { elevatorId: pool.elevator.id, description: 'Havuz işi' });
  expect(pf.status).toBe(201);
  poolFaultId = pf.body.id;
});
afterAll(async () => {
  await app?.close();
});

type Row = { id: string; name: string; phone: string | null; email: string | null; taxNumber: string | null; contactName: string | null; contact: unknown; limited: boolean };

describe('guvenlik-04: teknisyen araması', () => {
  it('başka teknisyenin işindeki cari aramada hiç çıkmaz', async () => {
    const r = await tech.client.get('/customers?q=ar');
    expect(r.status).toBe(200);
    const ids = (r.body.items as Row[]).map((c) => c.id);
    expect(ids).toContain(mine.customer.id);
    expect(ids).not.toContain(foreign.customer.id);
    expect((await tech.client.get(`/customers/${foreign.customer.id}`)).status).toBe(404);
    expect((await tech.client.get(`/elevators?q=${foreign.elevator.code}`)).body.items).toEqual([]);
  });

  it('havuzdaki arıza yüzünden görünen caride yalnız ad döner: telefon, e-posta, vergi no, yetkili kişi dönmez', async () => {
    const items = (await tech.client.get('/customers?q=ar')).body.items as Row[];
    const p = items.find((c) => c.id === pool.customer.id)!;
    expect(p).toMatchObject({ name: 'Aras Plaza', limited: true, phone: null, email: null, taxNumber: null, contactName: null, contact: null });
    const one = (await tech.client.get(`/customers/${pool.customer.id}`)).body as Row;
    expect(one).toMatchObject({ name: 'Aras Plaza', limited: true, phone: null, taxNumber: null });
    expect(JSON.stringify([p, one])).not.toMatch(/905320000403|1234567890|Gizli Kişi|0403@example/);
    // Mükerrer denetimi ucu da sızdırmaz.
    const dup = (await tech.client.get('/customers/duplicates?name=Aras%20Plaza')).body as Row[];
    if (Array.isArray(dup)) expect(JSON.stringify(dup)).not.toMatch(/905320000403|1234567890/);
  });

  it('kendi işindeki caride bilgiler eskisi gibi tam; işi üstlenince havuzdaki cari de açılır', async () => {
    const own = (await tech.client.get(`/customers/${mine.customer.id}`)).body as Row;
    expect(own).toMatchObject({ limited: false, phone: '+905320000401', taxNumber: '1234567890', contactName: 'Gizli Kişi' });
    expect((await tech.client.post(`/faults/${poolFaultId}/claim`)).status).toBeLessThan(300);
    expect((await tech.client.get(`/customers/${pool.customer.id}`)).body).toMatchObject({ limited: false, phone: '+905320000403', taxNumber: '1234567890' });
  });

  it('ofis ve yetkili etkilenmez', async () => {
    expect((await owner.get(`/customers/${pool.customer.id}`)).body).toMatchObject({ limited: false, phone: '+905320000403' });
    const items = (await owner.get('/customers?q=ar')).body.items as Row[];
    expect(items).toHaveLength(3);
    expect(items.every((c) => c.limited === false && c.phone)).toBe(true);
  });
});

/** guvenlik-04 (kalan): çok sayıda farklı arama sayılır, yetkili bir kez uyarılır; arama engellenmez. */
describe('guvenlik-04: çok arama uyarısı', () => {
  const bursts = async (c: Client) => ((await c.get('/notifications')).body.items as { type: string; data: Record<string, unknown> }[]).filter((n) => n.type === 'field.search_burst');
  const rows = async (userId: string) => {
    const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
    await db.connect();
    try {
      return (await db.query('SELECT count, alerted_at FROM scoped_search_day WHERE user_id = $1', [userId])).rows as { count: number; alerted_at: Date | null }[];
    } finally {
      await db.end();
    }
  };

  it('yazarken uzayan kelime ve aynı anda birden çok listede aranan kelime tek arama; ofis hiç sayılmaz', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 715 04 03');
    for (const q of ['ye', 'yeş', 'Yeşil']) expect((await t.client.get(`/customers?q=${encodeURIComponent(q)}`)).status).toBe(200);
    await Promise.all([t.client.get('/elevators?q=ye%C5%9Fil'), t.client.get('/search?q=ye%C5%9Fil'), t.client.get('/customers?q=ye%C5%9Fil')]);
    expect(await rows(t.id)).toMatchObject([{ count: 1, alerted_at: null }]);
    await t.client.get('/customers?q=mavi');
    expect(await rows(t.id)).toMatchObject([{ count: 2 }]);
    const office = await createStaff(app, owner, 'Ofis Personeli', '0533 715 04 04');
    expect((await office.client.get('/customers?q=ar')).status).toBe(200);
    expect(await rows(office.id)).toEqual([]);
  });

  it('sınır aşılınca yetkiliye günde bir kez bildirim; arama çalışmaya devam eder; teknisyen ve ofis uyarıyı görmez', async () => {
    const t = await createStaff(app, owner, 'Teknisyen', '0533 715 04 05');
    const letters = 'abcdefgh';
    const terms = [...letters].flatMap((a) => [...letters].map((b) => `${a}${b}x`));
    for (const q of terms.slice(0, SCOPED_SEARCH_DAILY_ALERT)) await t.client.get(`/customers?q=${q}`);
    expect(await bursts(owner)).toHaveLength(0);
    for (const q of terms.slice(SCOPED_SEARCH_DAILY_ALERT)) expect((await t.client.get(`/customers?q=${q}`)).status).toBe(200);
    const got = await bursts(owner);
    expect(got).toHaveLength(1);
    expect(got[0]!.data).toMatchObject({ url: `/users/${t.id}`, count: SCOPED_SEARCH_DAILY_ALERT + 1 });
    expect(JSON.stringify(got[0]!.data)).not.toContain('abx');
    expect(await bursts(t.client)).toHaveLength(0);
  });
});
