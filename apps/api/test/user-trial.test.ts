import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CHECKLIST, DEFAULT_WORK_HOURS, istanbulDate } from '@artlift/shared';
import { QuotePdfService } from '../src/quotes/quote-pdf.service.js';
import { contentDisposition } from '../src/common/send-file.js';
import { client, createStaff, loginAs, OWNER, resetData, sentSms, sms, startApp, type Client, workOrderOf } from './helpers.js';

/**
 * 18.12.2026 kullanıcı denemesinde (8 kişi) bulunan sunucu hatalarının regresyon testleri.
 * Raporlar: kullanici-testi/{yetkili-derya, ofis-burak, ofis-elif, yetkili-selim, yonetici-nurten, kapici-sakin, teknisyen-hakan}.md
 */

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
/** Binadan ~7 km uzak bir nokta */
const FAR = { latitude: 40.2849, longitude: 28.9667, accuracy: 10 };
const ALL_OK = Object.fromEntries(DEFAULT_CHECKLIST.flatMap((g) => g.items.map((i) => [i.id, 'OK'])));
const ALWAYS_OPEN = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) };
const ALWAYS_CLOSED = { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map((d) => ({ ...d, open: false })) };
const PASS = 'Portal2026x';
const TODAY = istanbulDate();
const MONTH_START = `${TODAY.slice(0, 7)}-01`;
const COST_KEYS = ['unitCost', 'laborCost', 'cost', 'profit', 'profitRate', 'costTotal'];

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

function hasKey(value: unknown, keys: string[]): string | null {
  if (Array.isArray(value)) {
    for (const v of value) {
      const k = hasKey(v, keys);
      if (k) return k;
    }
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (keys.includes(k)) return k;
      const inner = hasKey(v, keys);
      if (inner) return inner;
    }
  }
  return null;
}

async function setup(name = 'Yeşilvadi Sitesi Yönetimi') {
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c = (await owner.post('/customers', { name, phone: '0532 111 00 00' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Nurten', managerPhone: '0532 999 88 77', latitude: HERE.latitude, longitude: HERE.longitude })).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A Blok Yolcu 1', maintenanceTechnicianId: tech.id })).body;
  return { tech, office, c, b, e };
}

async function portalUser(scopeType: 'BUILDING' | 'CUSTOMER', scopeId: string, roleKey: string, phone: string) {
  const inv = await owner.post('/invite-codes', { scopeType, scopeId, roleKey });
  if (inv.status !== 201) throw new Error(JSON.stringify(inv.body));
  const r = await client(app).post('/public/portal/register', { code: inv.body.code, firstName: 'Portal', lastName: roleKey, phone, password: PASS, kvkk: true });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
  await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
  const c = client(app);
  await c.post('/auth/login', { phone, password: PASS });
  return c;
}

function getBinary(c: Client, url: string) {
  return c.agent
    .get(`/api/v1${url}`)
    .set({ 'x-tenant': c.tenant })
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (x: Buffer) => chunks.push(x));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
}

function completeMaintenance(c: Client, id: string) {
  return c.agent
    .post(`/api/v1/maintenance/${id}/complete`)
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ completedAt: new Date().toISOString(), managerInformed: true, answers: ALL_OK, signerName: 'Ayşe' }))
    .attach('signature', PNG, { filename: 'imza.png', contentType: 'image/png' });
}

describe('(4) Teklif: işçilik maliyeti birim başına; iç maliyet müşteriye girmez', () => {
  it('24 saat × 900 ₺ işçilik, saatlik maliyet 450 ₺ → maliyet 10.800 ₺ (eskiden 450 ₺ sayılıp kâr şişiyordu)', async () => {
    const { c, b, office } = await setup();
    const q = await owner.post('/quotes', {
      type: 'REVISION',
      customerId: c.id,
      buildingId: b.id,
      title: 'EN81-20 uygunluk',
      lines: [
        { name: 'İşçilik', unit: 'HOUR', quantity: '24', unitPrice: '900', laborCost: '450' },
        { name: 'Kumanda kartı', unit: 'PIECE', quantity: '2', unitPrice: '10000', unitCost: '6000', laborCost: '500' },
      ],
    });
    expect(q.status).toBe(201);
    expect(q.body.lines.map((l: { cost: string; profit: string }) => [l.cost, l.profit])).toEqual([
      ['10800.00', '10800.00'],
      ['13000.00', '7000.00'],
    ]);
    expect(q.body.totals).toMatchObject({ net: '41600.00', cost: '23800.00', profit: '17800.00', profitRate: '42.79' });
    // Liste ve rapor için saklanan maliyet toplamı da aynı hesapla.
    expect((await owner.get('/quotes')).body.items[0]).toMatchObject({ costTotal: '23800.00', profit: '17800.00' });

    // Maliyet yetkisi olmayan ofis, PDF ve portal: iç maliyet/kâr hiç yok.
    expect(hasKey((await office.client.get(`/quotes/${q.body.id}`)).body, COST_KEYS)).toBeNull();
    const tenantId = (await sql(`SELECT tenant_id FROM quote WHERE id = $1`, [q.body.id]))[0].tenant_id;
    const pdf = await app.get(QuotePdfService).data(tenantId, q.body.id);
    expect(hasKey(pdf, COST_KEYS)).toBeNull();
    expect(JSON.stringify(pdf)).not.toMatch(/10800|23800|17800/);
    await owner.post(`/quotes/${q.body.id}/send`);
    const manager = await portalUser('BUILDING', b.id, 'building_manager', '0532 700 00 01');
    const seen = await manager.get(`/portal/quotes/${q.body.id}`);
    expect(seen.status).toBe(200);
    expect(hasKey(seen.body, COST_KEYS)).toBeNull();
    expect(JSON.stringify(seen.body)).not.toMatch(/10800|23800|17800/);
  });
});

describe('(5) EN81-20 maddesi silinen kalemle düşer; tekliften açılan iş emrinin teklifi görünür', () => {
  async function revision(s: Awaited<ReturnType<typeof setup>>) {
    const q = await owner.post('/quotes', {
      type: 'REVISION',
      customerId: s.c.id,
      buildingId: s.b.id,
      elevatorIds: [s.e.id],
      title: 'Kabin revizyonu',
      lines: [
        { name: 'Kumanda kartı', unit: 'PIECE', quantity: '1', unitPrice: '20000' },
        { name: 'Kabin kapısı', unit: 'PIECE', quantity: '1', unitPrice: '30000' },
        { name: 'Işık perdesi', unit: 'PIECE', quantity: '1', unitPrice: '5000' },
      ],
      en81Items: [
        { title: 'Kumanda panosu topraklama', color: 'RED', linePosition: 1 },
        { title: 'Kabin kapısı kontağı', color: 'RED', linePosition: 2 },
        { title: 'Engel algılama yok', color: 'YELLOW', linePosition: 2 },
        { title: 'Işık perdesi yok', color: 'YELLOW', linePosition: 3 },
      ],
    });
    expect(q.status).toBe(201);
    return q.body;
  }

  it('kalemler kimlikle gönderilip madde listesi gönderilmezse: silinen kaleme bağlı maddeler düşer, diğerleri yeni sıraya taşınır', async () => {
    const s = await setup();
    const q = await revision(s);
    expect(q.en81Items.map((i: { lineId: string }) => i.lineId)).toEqual([q.lines[0].id, q.lines[1].id, q.lines[1].id, q.lines[2].id]);
    const r = await owner.patch(`/quotes/${q.id}`, {
      version: q.version,
      lines: [
        { id: q.lines[0].id, name: 'Kumanda kartı', unit: 'PIECE', quantity: '1', unitPrice: '20000' },
        { id: q.lines[2].id, name: 'Işık perdesi', unit: 'PIECE', quantity: '1', unitPrice: '5000' },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body.en81Items.map((i: { title: string; linePosition: number; lineId: string }) => [i.title, i.linePosition, i.lineId])).toEqual([
      ['Kumanda panosu topraklama', 1, r.body.lines[0].id],
      ['Işık perdesi yok', 2, r.body.lines[1].id],
    ]);
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'quote.update' AND entity_id = $1`, [q.id]);
    expect(audit[0].after.droppedEn81).toBe(2);
  });

  it('madde listesi kalem kimliğiyle gönderilirse silinen kaleme bağlı madde düşer; iş emrine yalnız kalan maddeler adım olur; iş emri teklifini görür', async () => {
    const s = await setup();
    const q = await revision(s);
    const items = q.en81Items.map((i: { title: string; color: string; lineId: string }) => ({ title: i.title, color: i.color, lineId: i.lineId }));
    const r = await owner.patch(`/quotes/${q.id}`, {
      version: q.version,
      lines: [
        { id: q.lines[0].id, name: 'Kumanda kartı', unit: 'PIECE', quantity: '1', unitPrice: '20000' },
        { id: q.lines[2].id, name: 'Işık perdesi', unit: 'PIECE', quantity: '1', unitPrice: '5000' },
      ],
      en81Items: [...items, { title: 'Kuyu aydınlatması', color: 'BLUE' }],
    });
    expect(r.status).toBe(200);
    expect(r.body.en81Items.map((i: { title: string; linePosition: number | null }) => [i.title, i.linePosition])).toEqual([
      ['Kumanda panosu topraklama', 1],
      ['Işık perdesi yok', 2],
      ['Kuyu aydınlatması', null],
    ]);
    // Bilinmeyen kalem kimliği reddedilir.
    const bad = await owner.patch(`/quotes/${q.id}`, { version: r.body.version, en81Items: [{ title: 'X', lineId: crypto.randomUUID() }] });
    expect(bad.body.code).toBe('QUOTE_LINE_NOT_FOUND');

    await owner.post(`/quotes/${q.id}/send`);
    await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
    // 24.12.2026: onayla birlikte iş emri kendiliğinden açılır.
    const w = await workOrderOf(owner, q.id);
    expect(w.status).toBe(200);
    const en81Steps = w.body.steps.filter((x: { source: string }) => x.source === 'EN81').map((x: { title: string }) => x.title);
    expect(en81Steps).toEqual(['Kumanda panosu topraklama', 'Işık perdesi yok', 'Kuyu aydınlatması']);

    // İş emri borç kartı (ofis-burak): durum NONE iken de iş emri bulunur ve teklifi görünür.
    const none = await s.office.client.get('/account/work-orders?status=NONE');
    expect(none.status).toBe(200);
    expect(none.body.find((x: { id: string }) => x.id === w.body.id)).toMatchObject({ hasQuote: true, billingStatus: 'NONE' });
    const one = await s.office.client.get(`/account/work-orders/${w.body.id}`);
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({ id: w.body.id, hasQuote: true, quote: { id: q.id, number: q.number }, total: { net: '25000.00' } });
    // Yetki: teknisyen cari özetini göremez; başka kimlik 404.
    expect((await s.tech.client.get(`/account/work-orders/${w.body.id}`)).status).toBe(403);
    expect((await owner.get(`/account/work-orders/${crypto.randomUUID()}`)).status).toBe(404);
  });
});

describe('(6) Cari: ekstre PDF ve mükerrer bakım borcu', () => {
  it('ekstre PDF Türkçe harfli cari adında 500 vermez (dosya adı başlığa ASCII + UTF-8 olarak yazılır)', async () => {
    const s = await setup('Yeşilvadi Sitesi Yönetimi — Gül Apartmanı İşletmesi');
    await owner.post('/account/entries', { customerId: s.c.id, direction: 'DEBIT', amount: '1750', description: 'Denetim ücreti', reason: 'Deneme' });
    const pdf = await getBinary(s.office.client, `/account/customers/${s.c.id}/statement.pdf`);
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const cd = String(pdf.headers['content-disposition']);
    expect(cd).toMatch(/^inline; filename="ekstre-Yesilvadi-Sitesi-Yonetimi-Gul-Apar[^"]*\.pdf"; filename\*=UTF-8''ekstre-Ye%C5%9Filvadi/);
    expect(/^[\x20-\x7e]*$/.test(cd)).toBe(true);
    expect(contentDisposition('attachment', 'İşçilik "özet".xlsx')).toBe(`attachment; filename="Iscilik _ozet_.xlsx"; filename*=UTF-8''%C4%B0%C5%9F%C3%A7ilik%20%22%C3%B6zet%22.xlsx`);
    // Yetki: teknisyen ekstre alamaz.
    expect((await s.tech.client.get(`/account/customers/${s.c.id}/statement.pdf`)).status).toBe(403);
  });

  it('bakımla yazılmış aylık borç varken "Elle borç" ile aynı ayın bakım ücreti uyarısız yazılamaz; dönemli elle bakım borcu tekildir; clientId tekrarı ikinci satır yazmaz', async () => {
    const s = await setup();
    const ct = await owner.post('/contracts', { customerId: s.c.id, startDate: MONTH_START, elevators: [{ elevatorId: s.e.id, monthlyPrice: '1750' }] });
    await owner.post(`/contracts/${ct.body.id}/activate`);
    await s.tech.client.get('/maintenance/mine');
    const start = await s.tech.client.post('/maintenance/start', { code: s.e.code, method: 'QR', location: HERE });
    expect(start.status).toBe(201);
    expect((await completeMaintenance(s.tech.client, start.body.id)).status).toBe(201);
    const auto = (await owner.get(`/account/entries?customerId=${s.c.id}`)).body.items;
    expect(auto).toHaveLength(1);

    const body = { customerId: s.c.id, direction: 'DEBIT', amount: '5250', description: 'Aralık bakım ücreti (3 asansör × 1.750 TL)', reason: 'Aylık bakım' };
    const dup = await s.office.client.post('/account/entries', body);
    expect(dup.status).toBe(409);
    expect(dup.body).toMatchObject({ code: 'MAINTENANCE_ALREADY_CHARGED', meta: { period: TODAY.slice(0, 7), entries: auto[0].number, count: 1 } });
    // Dönem açıkça verilip asansör seçilince de aynı uyarı.
    expect((await s.office.client.post('/account/entries', { ...body, description: 'Aylık ücret', elevatorId: s.e.id, maintenancePeriod: TODAY.slice(0, 7) })).body.code).toBe('MAINTENANCE_ALREADY_CHARGED');
    // Başka ay / bakımla ilgisiz elle borç serbest.
    expect((await s.office.client.post('/account/entries', { ...body, description: 'Nakliye' })).status).toBe(201);

    // Onaylanırsa yazılır; aynı dönem için ikinci elle bakım borcu onayla bile yazılmaz (veritabanı da reddeder).
    const nextMonth = new Date(`${MONTH_START}T00:00:00Z`);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    const period = nextMonth.toISOString().slice(0, 7);
    const p1 = await s.office.client.post('/account/entries', { ...body, maintenancePeriod: period });
    expect(p1.status).toBe(201);
    const p2 = await s.office.client.post('/account/entries', { ...body, maintenancePeriod: period, confirmDuplicate: true });
    expect(p2.body.code).toBe('MAINTENANCE_PERIOD_ALREADY_CHARGED');
    await expect(
      sql(`INSERT INTO account_entry (id, tenant_id, number, customer_id, entry_date, due_date, kind, direction, net_amount, vat_amount, withholding_amount, total_amount, description, ref_type, ref_id, invoice_status)
           SELECT gen_random_uuid(), tenant_id, 'X-1', customer_id, entry_date, due_date, kind, direction, net_amount, vat_amount, withholding_amount, total_amount, description, ref_type, ref_id, invoice_status FROM account_entry WHERE id = $1`, [p1.body.id]),
    ).rejects.toThrow(/account_entry_ref_active/);
    // Ters kaydedilince düzeltilmiş borç yazılabilir.
    expect((await owner.post(`/account/entries/${p1.body.id}/reverse`, { reason: 'Tutar yanlış' })).status).toBe(201);
    expect((await s.office.client.post('/account/entries', { ...body, amount: '5000', maintenancePeriod: period })).status).toBe(201);

    const confirmed = await s.office.client.post('/account/entries', { ...body, confirmDuplicate: true });
    expect(confirmed.status).toBe(201);

    // Tekrar gönderim anahtarı: aynı clientId ikinci satır yazmaz.
    const clientId = crypto.randomUUID();
    const a = await s.office.client.post('/account/entries', { ...body, description: 'Denetim ücreti', clientId });
    const b = await s.office.client.post('/account/entries', { ...body, description: 'Denetim ücreti', clientId });
    expect(a.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);
    expect((await sql(`SELECT count(*)::int AS n FROM account_entry WHERE ref_type = 'MANUAL' AND ref_id = $1`, [clientId]))[0].n).toBe(1);
    // Yetki: teknisyen elle borç yazamaz.
    expect((await s.tech.client.post('/account/entries', { ...body, confirmDuplicate: true })).status).toBe(403);
  });
});

describe('(8) Müşteri bildirimleri portal sayfasına gider', () => {
  it('"arızanız alındı", "ekip yolda", "giderildi" ve teklif bildirimleri portal adresini taşır; zil yanıtında personel kayıt kimliği yok', async () => {
    const s = await setup();
    await owner.put('/settings/work-hours', ALWAYS_OPEN);
    const manager = await portalUser('BUILDING', s.b.id, 'building_manager', '0532 700 00 01');
    const caretaker = await portalUser('BUILDING', s.b.id, 'building_staff', '0532 700 00 02');
    const f = await caretaker.post('/portal/faults', { elevatorId: s.e.id, description: 'Kabin kapısı kapanmıyor', trapped: true });
    expect(f.status).toBe(201);
    await s.tech.client.post(`/faults/${f.body.id}/claim`);

    const q = await owner.post('/quotes', { type: 'REPAIR', customerId: s.c.id, buildingId: s.b.id, lines: [{ name: 'Kapı kilidi', quantity: '1', unitPrice: '1000' }] });
    await owner.post(`/quotes/${q.body.id}/send`);

    const mine = (await caretaker.get('/notifications')).body.items as { type: string; data: Record<string, unknown> }[];
    expect(mine.map((n) => n.type)).toEqual(expect.arrayContaining(['portal.fault_received', 'portal.fault_on_the_way']));
    for (const n of mine) {
      expect(String(n.data.url)).toMatch(/^\/portal/);
      expect(hasKey(n.data, ['faultId', 'quoteId', 'workOrderId', 'maintenanceId'])).toBeNull();
    }
    expect(mine.find((n) => n.type === 'portal.fault_received')!.data).toMatchObject({ url: `/portal/elevators/${s.e.id}`, elevatorId: s.e.id });
    const mgr = (await manager.get('/notifications')).body.items as { type: string; data: Record<string, unknown> }[];
    expect(mgr.find((n) => n.type === 'portal.quote_sent')!.data.url).toBe(`/portal/quotes/${q.body.id}`);
    expect(mgr.find((n) => n.type === 'portal.fault_on_the_way')!.data.url).toBe(`/portal/elevators/${s.e.id}`);
    // Adres gerçekten açılır (yetkiniz yok değil).
    expect((await manager.get(`/portal/elevators/${s.e.id}`)).status).toBe(200);
    expect((await manager.get(`/portal/quotes/${q.body.id}`)).status).toBe(200);

    // Personelin zilinde kayıt kimliği durur (ekranı açmak için).
    const tech = (await s.tech.client.get('/notifications')).body.items as { type: string; data: Record<string, unknown> }[];
    expect(tech.find((n) => n.type === 'fault.trapped')!.data.faultId).toBe(f.body.id);
  });
});

describe('(9) Mahsur kalma: ofis ve yetkili zili, "ekip yolda" yola çıkınca', () => {
  it('mahsur arıza ofis (fault.assign) ve seçili yetkililerin zilinde görünür; açan kişiye kendi kaydı için gitmez', async () => {
    const s = await setup();
    await owner.put('/settings/work-hours', ALWAYS_OPEN);
    const boss = await createStaff(app, owner, 'Yetkili', '0533 555 55 55');
    const cfg = (await owner.get('/settings/faults')).body;
    await owner.put('/settings/faults', { ...cfg, alertUserIds: [boss.id] });
    const f = await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kabinde 2 kişi', trapped: true, reporterName: 'Nurten' });
    expect(f.status).toBe(201);
    const trapped = async (c: Client) => ((await c.get('/notifications')).body.items as { type: string; data: { faultId?: string } }[]).filter((n) => n.type === 'fault.trapped' && n.data.faultId === f.body.id);
    expect(await trapped(boss.client)).toHaveLength(1);
    expect(await trapped(owner)).toHaveLength(1);
    expect(await trapped(s.tech.client)).toHaveLength(1);
    expect(await trapped(s.office.client)).toHaveLength(0);
    // Mahsur olmayan arıza ofisin ziline düşmez (kapsam yalnız mahsur).
    await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kat ekranı yanmıyor' });
    expect(((await boss.client.get('/notifications')).body.items as { type: string }[]).filter((n) => n.type.startsWith('fault.'))).toHaveLength(1);
  });

  it('nöbetçiye kendiliğinden atanan mahsur arızada "ekip yolda" teknisyen yola çıkınca bir kez gider (gece, sessiz saat beklemeden)', async () => {
    const s = await setup();
    await owner.put('/settings/work-hours', ALWAYS_CLOSED);
    const now = (await owner.get('/on-call/now')).body;
    await owner.put(`/on-call/${now.weekStart}`, { userId: s.tech.id });
    const f = await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kabinde kişi var', trapped: true });
    expect(f.body).toMatchObject({ status: 'ASSIGNED', assigneeId: s.tech.id });
    const onTheWay = async () => (await sentSms(app)).filter((m) => m.phone === '+905329998877' && /yola çıktı/.test(m.text));
    expect(await onTheWay()).toHaveLength(0);
    expect((await s.tech.client.post(`/faults/${f.body.id}/depart`)).status).toBe(201);
    expect(await onTheWay()).toHaveLength(1);
    // Tekrar basılırsa ikinci SMS yok.
    await s.tech.client.post(`/faults/${f.body.id}/depart`);
    expect(await onTheWay()).toHaveLength(1);
    // Mahsur olmayan arızada "yola çıktım" müşteriye SMS göndermez (gereksinim: SMS yalnız mahsurda).
    const g = await s.office.client.post('/faults', { elevatorId: s.e.id, description: 'Kapı gıcırdıyor' });
    await s.tech.client.post(`/faults/${g.body.id}/depart`);
    expect(await onTheWay()).toHaveLength(1);
  });
});

describe('(10) Müşteri rolü personel uçlarını ve iç notu görmez', () => {
  it('sakin, görevli ve yönetici: /me personel uçları, firma ayarları, saha ve personel kayıtları kapalı', async () => {
    const s = await setup();
    const resident = await portalUser('BUILDING', s.b.id, 'resident', '0532 700 00 03');
    const manager = await portalUser('BUILDING', s.b.id, 'building_manager', '0532 700 00 01');
    const f = await owner.post('/faults', { elevatorId: s.e.id, description: 'Kapı arızası' });
    for (const who of [resident, manager]) {
      for (const url of ['/me/leave', '/me/assets', '/me/documents', '/me/account', '/me/timesheet', '/advances', '/expenses', '/leave', '/staff/approvals', '/field/sync', '/field/unprocessed', '/stock/my', '/work-orders', '/payments', '/inspections', '/reports/catalog'])
        expect((await who.get(url)).status, url).toBe(403);
      for (const url of ['/settings/contracts', '/settings/faults', '/settings/maintenance', '/settings/quotes', '/settings/staff', '/settings/stock', '/settings/work-hours', '/settings/work-orders', '/settings/inspections', '/settings/messaging'])
        expect((await who.get(url)).status, url).toBe(403);
      expect([403, 404]).toContain((await who.get(`/faults/${f.body.id}`)).status);
      expect((await who.get(`/maintenance/scan/${s.e.code}`)).status).toBe(403);
      // Kendi profili ve bildirim ayarları açık kalır.
      const me = await who.get('/me');
      expect(me.status).toBe(200);
      // "Firmayı ara" için ofis telefonu müşteri tarafına da gelir.
      expect(me.body.tenant).toHaveProperty('phone');
      expect((await who.get('/me/notification-preferences')).status).toBe(200);
    }
    // Personel ayarları okumaya devam eder.
    expect((await s.tech.client.get('/settings/maintenance')).status).toBe(200);
    expect((await s.office.client.get('/settings/work-hours')).status).toBe(200);
  });

  it('sakin görünürlüğü (19.12.2026): sakin binadaki tüm arıza açıklamalarını ve formlarını görür; iç not ayrı alanda kalır', async () => {
    const s = await setup();
    await owner.put('/settings/work-hours', ALWAYS_OPEN);
    const resident = await portalUser('BUILDING', s.b.id, 'resident', '0532 700 00 03');
    const manager = await portalUser('BUILDING', s.b.id, 'building_manager', '0532 700 00 01');
    const office = await owner.post('/faults', { elevatorId: s.e.id, description: 'Kapı kapanmıyor.', internalNote: 'Yönetici Nurten Hanım aradı.' });
    const own = await resident.post('/portal/faults', { elevatorId: s.e.id, description: 'Asansör sarsılıyor' });
    expect(own.status).toBe(201);

    const seen = (await resident.get(`/portal/elevators/${s.e.id}`)).body.faults as { id: string; description: string | null; mine: boolean }[];
    // Denetim 24.12.2026 (backend-saha-09): asansörde açık arıza varken gelen bildirim o arızaya eklenir; bildiren
    // kişi arızayı "kendi bildirimi" olarak görür, açıklama ilk kaydınkidir. Yönetici için kendi bildirimi değildir.
    expect(own.body).toMatchObject({ id: office.body.id, merged: true });
    expect(seen.find((x) => x.id === office.body.id)).toMatchObject({ description: 'Kapı kapanmıyor.', mine: true });
    expect(((await manager.get(`/portal/elevators/${s.e.id}`)).body.faults as { id: string; mine: boolean }[]).find((x) => x.id === office.body.id)).toMatchObject({ mine: false });
    expect(JSON.stringify(seen)).not.toContain('repeatReports');
    // Ana sayfadaki açık arızalarda da aynı kural.
    const home = (await resident.get('/portal/home')).body.buildings.flatMap((b: { elevators: { openFaults: { id: string; description: string | null }[] }[] }) => b.elevators.flatMap((e) => e.openFaults));
    expect(home.find((x: { id: string }) => x.id === office.body.id)!.description).toBe('Kapı kapanmıyor.');
    // İç not hiçbir müşteri yanıtına girmez.
    expect(JSON.stringify(seen)).not.toContain('Nurten');
    expect(JSON.stringify(home)).not.toContain('Nurten');
    const mgr = (await manager.get(`/portal/elevators/${s.e.id}`)).body.faults as { id: string; description: string | null }[];
    expect(JSON.stringify(mgr)).not.toContain('Nurten');

    // Arıza formu (PDF): sakin ve yönetici her arızada kapsamdan geçer (form arıza kapanınca üretilir: açıkken 409).
    expect((await resident.get(`/portal/faults/${office.body.id}/pdf`)).status).toBe(409);
    expect((await manager.get(`/portal/faults/${office.body.id}/pdf`)).status).toBe(409);
    expect((await resident.get(`/portal/faults/${own.body.id}/pdf`)).status).toBe(409);
  });
});

describe('(1)(2)(11) QR okutma ve işlenemeyen saha kaydı', () => {
  it('arızaya giden teknisyen QR okutunca öneri "arızaya varış"; onaysız bakım başlatılamaz; uzaktayken hata kodu ve uzaklık döner', async () => {
    const s = await setup();
    await owner.put('/settings/work-hours', ALWAYS_OPEN);
    const f = await owner.post('/faults', { elevatorId: s.e.id, description: 'Kabinde kişi var', trapped: true, assigneeId: s.tech.id });
    expect(f.body.status).toBe('ASSIGNED');
    await s.tech.client.post(`/faults/${f.body.id}/depart`);

    const ctx = await s.tech.client.get(`/maintenance/scan/${s.e.code.toLowerCase()}`);
    expect(ctx.status).toBe(200);
    expect(ctx.body).toMatchObject({ elevator: { id: s.e.id, code: s.e.code }, suggestion: { action: 'FAULT_ARRIVE', faultId: f.body.id }, maintenance: { status: 'PLANNED', mine: true } });
    expect(ctx.body.faults[0]).toMatchObject({ id: f.body.id, number: f.body.number, trapped: true, assignedToMe: true });
    expect(hasKey(ctx.body, ['price', 'description', 'reporterPhone'])).toBeNull();

    const start = await s.tech.client.post('/maintenance/start', { code: s.e.code, method: 'QR', location: HERE });
    expect(start.status).toBe(409);
    expect(start.body).toMatchObject({ code: 'FAULT_ASSIGNED_ON_ELEVATOR', meta: { faultId: f.body.id, number: f.body.number } });
    // Arızaya varış çalışır; bakım ancak açık onayla başlar.
    expect((await s.tech.client.post('/faults/arrive', { code: s.e.code, method: 'QR', location: HERE, faultId: f.body.id })).status).toBe(201);
    expect((await s.tech.client.post('/maintenance/start', { code: s.e.code, method: 'QR', location: HERE, confirmOpenFault: true })).status).toBe(201);

    // Başka teknisyen: kendine atanmış arıza yok → öneri bakım; uzaktayken açık hata kodu ve uzaklık (tek istek, döngü yok).
    const t2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
    const e2 = (await owner.post('/elevators', { buildingId: s.b.id, name: 'A Blok Yolcu 2', maintenanceTechnicianId: t2.id })).body;
    expect((await t2.client.get(`/maintenance/scan/${e2.code}`)).body.suggestion.action).toBe('MAINTENANCE_START');
    const far = await t2.client.post('/maintenance/start', { code: e2.code, method: 'QR', location: FAR });
    expect(far.status).toBe(400);
    expect(far.body).toMatchObject({ code: 'LOCATION_TOO_FAR', messageKey: 'errors.location_too_far', meta: { radius: 150 } });
    expect(far.body.meta.distance).toBeGreaterThan(6000);
    // Ofis ve müşteri bu ucu kullanamaz.
    expect((await s.office.client.get(`/maintenance/scan/${e2.code}`)).status).toBe(403);
  });

  it('işlenemeyen saha kaydı ayrıntısında uzaklık/sınır değişkenleri ve okunur asansör/arıza bilgisi sunucudan gelir', async () => {
    const s = await setup();
    const f = await owner.post('/faults', { elevatorId: s.e.id, description: 'Kapı', assigneeId: s.tech.id });
    const data = {
      clientId: crypto.randomUUID(),
      action: 'FAULT_ARRIVE',
      method: 'POST',
      path: '/faults/arrive',
      payload: { code: s.e.code, method: 'QR', faultId: f.body.id, location: FAR },
      errorStatus: 400,
      errorCode: 'LOCATION_TOO_FAR',
      occurredAt: new Date().toISOString(),
    };
    const r = await s.tech.client.agent
      .post('/api/v1/field/unprocessed')
      .set({ 'x-tenant': s.tech.client.tenant, 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify(data));
    expect(r.status).toBe(201);
    const d = await owner.get(`/field/unprocessed/${r.body.id}`);
    expect(d.status).toBe(200);
    expect(d.body.errorParams).toMatchObject({ radius: 150 });
    expect(d.body.errorParams.distance).toBeGreaterThan(6000);
    expect(d.body.related).toMatchObject({ elevator: { id: s.e.id, code: s.e.code, building: 'A Blok' }, fault: { id: f.body.id, number: f.body.number } });
    // Varışta uzaklık reddi beklenen bir kural reddidir: ofise düşmez, kendiliğinden kapanır (tur 6 kalanları).
    expect(d.body.status).toBe('CLOSED');
    const notes = () => s.office.client.get('/notifications').then((x) => x.body.items as { type: string; data: Record<string, unknown> }[]);
    expect((await notes()).find((x) => x.type === 'field.unprocessed_created')).toBeUndefined();
    // Form taşıyan kayıt (kapanış) ofise gider; zildeki bildirimde asansör ve arıza numarası var.
    const r2 = await s.tech.client.agent
      .post('/api/v1/field/unprocessed')
      .set({ 'x-tenant': s.tech.client.tenant, 'x-requested-with': 'artlift' })
      .field('data', JSON.stringify({ ...data, clientId: crypto.randomUUID(), action: 'FAULT_COMPLETE', path: `/faults/${f.body.id}/complete` }));
    expect(r2.status).toBe(201);
    const n = (await notes()).find((x) => x.type === 'field.unprocessed_created');
    expect(n?.data).toMatchObject({ elevator: s.e.code, number: f.body.number, errorCode: 'LOCATION_TOO_FAR', url: `/field-unprocessed/${r2.body.id}` });
  });
});
