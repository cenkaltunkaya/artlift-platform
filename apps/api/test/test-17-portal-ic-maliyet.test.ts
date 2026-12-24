import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, DEFAULT_EN81_ITEMS, DEFAULT_WORK_HOURS, istanbulDate } from '@artlift/shared';
import { client, createStaff, loginAs, OWNER, resetData, startApp, workOrderOf, type Client } from './helpers.js';
import { portalUser } from './portal-kit.js';

/**
 * Denetim 24.12.2026, test-17: iç maliyet/kâr ve iç notların müşteriye sızmadığı tek tek modüllerde sınanıyordu.
 * Bu test müşterinin ulaşabildiği (/portal ve /public) TÜM okuma adreslerini tek seferde tarar; yeni eklenen adres
 * kendiliğinden kapsanır.
 * Yöntem: ofis, içinde ayırt edici "iz" taşıyan kayıtlar açar (alış fiyatı 4141,41; işçilik maliyeti 7313,37; iç notlar
 * "GIZLI-…"). Yönetici, görevli ve sakin her adresi çağırır; kimlik isteyen adresler, önceki yanıtlardan toplanan
 * kimliklerle denenir. Başarılı hiçbir yanıtta yasak alan adı ya da iz bulunmamalıdır.
 */
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const TODAY = istanbulDate();
const MONTH = TODAY.slice(0, 7);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** Müşteri yanıtında hiçbir derinlikte bulunmaması gereken alan adları. */
const FORBIDDEN_KEYS = ['unitCost', 'laborCost', 'cost', 'costTotal', 'profit', 'profitRate', 'purchasePrice', 'internalNote', 'importData', 'margin', 'avgCost', 'lastPurchasePrice'];
/** Ofisin yazdığı ayırt edici izler: değer olarak da görünmemeli (alan adı değişse bile yakalanır). */
const MARKERS = ['4141.41', '4141,41', '7313.37', '7313,37', 'GIZLI-'];

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
}, 120_000);
afterAll(async () => {
  await app.close();
});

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

function customerRoutes() {
  const inst = app.getHttpAdapter().getInstance();
  const stack = (inst.router ?? inst._router).stack as { route?: { path: string; methods: Record<string, boolean> } }[];
  const out: string[] = [];
  for (const l of stack) if (l.route && /^\/api\/v1\/(portal|public)\//.test(l.route.path) && l.route.methods.get) out.push(l.route.path.replace('/api/v1', ''));
  return out;
}

async function must<T extends { status: number; body: unknown }>(p: PromiseLike<T>, status = 201): Promise<T> {
  const r = await p;
  if (r.status !== status) throw new Error(`Kurulum adımı ${r.status}: ${JSON.stringify(r.body)}`);
  return r;
}

/** Ofisin açtığı, iç maliyet ve iç not izleri taşıyan kayıtlar. */
async function dataset() {
  await must(owner.put('/settings/work-hours', { ...DEFAULT_WORK_HOURS, days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })) }), 200);
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const c = (await must(owner.post('/customers', { name: 'Gençsa Sitesi', phone: '0532 111 00 00' }))).body as { id: string };
  const b = (await must(owner.post('/buildings', { customerId: c.id, name: 'A Blok', managerName: 'Ceren', managerPhone: '0532 999 88 77', latitude: HERE.latitude, longitude: HERE.longitude }))).body as { id: string };
  const e = (await must(owner.post('/elevators', { buildingId: b.id, name: 'A Asansör', maintenanceTechnicianId: tech.id }))).body as { id: string; code: string };
  const motor = (await must(owner.post('/materials', { name: 'Kapı motoru', unit: 'PIECE', salePrice: 5000, vatRate: 20, purchasePrice: '4141.41' }))).body as { id: string };

  // Sözleşme + borç + tahsilat (cari ekranı dolu olsun; gerekçe iç bilgidir).
  const contract = (await must(owner.post('/contracts', { customerId: c.id, startDate: `${MONTH}-01`, elevators: [{ elevatorId: e.id, monthlyPrice: '1500' }] }))).body as { id: string };
  await must(owner.post(`/contracts/${contract.id}/activate`));
  await must(owner.post('/account/entries', { customerId: c.id, direction: 'DEBIT', amount: '9000', vatRate: '0', description: 'Denetim ücreti', reason: 'GIZLI-GEREKCE cari' }));
  await must(owner.post('/payments', { customerId: c.id, amount: '1000', method: 'CASH', payerName: 'Ceren' }));

  // Maliyetli teklifler: biri gönderilmiş (onay bekler), biri onaylı revizyon (iş emri açar).
  const lines = [
    { materialId: motor.id, quantity: 2 },
    { name: 'İşçilik', unit: 'HOUR', quantity: '1', unitPrice: '9000', laborCost: '7313.37' },
  ];
  const sent = (await must(owner.post('/quotes', { type: 'REPAIR', customerId: c.id, buildingId: b.id, title: 'Kapı tamiri', lines }))).body as { id: string };
  await must(owner.post(`/quotes/${sent.id}/send`));
  const rev = (await must(owner.post('/quotes', { type: 'REVISION', customerId: c.id, buildingId: b.id, elevatorIds: [e.id], title: 'Kabin revizyonu', lines, en81Items: [{ itemId: DEFAULT_EN81_ITEMS[0]!.id, elevatorId: e.id, color: 'RED' }], customerTasks: [{ templateId: 'mt-1' }] }))).body as { id: string };
  await must(owner.post(`/quotes/${rev.id}/send`));
  await must(owner.post(`/quotes/${rev.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' }));
  const w = (await workOrderOf(owner, rev.id)).body as { id: string; version: number };
  await must(owner.put(`/work-orders/${w.id}/plan`, { responsibleId: tech.id, helperIds: [], plannedStart: TODAY, plannedEnd: addDays(TODAY, 10), version: w.version }), 200);
  await must(tech.client.post(`/work-orders/${w.id}/notes`, { text: 'GIZLI-IS-EMRI-NOTU müşteri ödemede zorluyor' }));

  // İç notlu arıza (ofisten giderildi) ve iç notlu denetim kaydı.
  const fault = (await must(owner.post('/faults', { elevatorId: e.id, description: 'Kapı kapanmıyor', internalNote: 'GIZLI-ARIZA-NOTU' }))).body as { id: string };
  await must(owner.post(`/faults/${fault.id}/office-resolve`, { runState: 'WORKING', cause: 'ORDINARY', note: 'Ayar yapıldı', technicianId: tech.id }));
  const insp = await owner.agent
    .post('/api/v1/inspections')
    .set({ 'x-tenant': 'artlift', 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ elevatorId: e.id, inspectedOn: addDays(TODAY, -3), labelColor: 'YELLOW', bodyName: 'Örnek Muayene A.Ş.', reportNo: 'R-1', note: 'GIZLI-DENETIM-NOTU' }))
    .attach('files', PNG, { filename: 'rapor.png', contentType: 'image/png' });
  if (insp.status !== 201) throw new Error(JSON.stringify(insp.body));
  await must(owner.post(`/inspections/${insp.body.id}/defects`, { defects: [{ title: 'Kuyu aydınlatması', responsibility: 'OURS', color: 'YELLOW', note: 'GIZLI-KUSUR-NOTU' }] }));

  return { c, b, e, motor, sent, rev, w, fault, inspectionId: insp.body.id as string, contract };
}

describe('test-17 Müşteri tarafındaki tüm okuma adresleri: iç maliyet, kâr ve iç not yok', () => {
  it('yönetici, görevli, sakin ve girişsiz kişi: başarılı hiçbir yanıtta yasak alan adı ya da ofisin iç izi bulunmaz', async () => {
    const d = await dataset();
    // İzler gerçekten kayıtlı: ofis yanıtında görünür (tarama boşa geçmiyor).
    const officeView = JSON.stringify((await owner.get(`/quotes/${d.sent.id}`)).body) + JSON.stringify((await owner.get(`/faults/${d.fault.id}`)).body) + JSON.stringify((await owner.get(`/materials/${d.motor.id}`)).body);
    for (const m of ['4141.41', '7313.37', 'GIZLI-ARIZA-NOTU']) expect(officeView, m).toContain(m);

    const who: Record<string, Client> = {
      manager: (await portalUser(app, owner, 'BUILDING', d.b.id, 'building_manager', '0532 700 00 01')).web,
      customerManager: (await portalUser(app, owner, 'CUSTOMER', d.c.id, 'building_manager', '0532 700 00 04')).web,
      caretaker: (await portalUser(app, owner, 'BUILDING', d.b.id, 'building_staff', '0532 700 00 02')).web,
      resident: (await portalUser(app, owner, 'BUILDING', d.b.id, 'resident', '0532 700 00 03')).web,
      anon: client(app),
    };
    const routes = customerRoutes();
    expect(routes.length).toBeGreaterThan(35);
    const plain = routes.filter((r) => !r.includes(':'));
    const withParams = routes.filter((r) => r.includes(':'));
    // Sorgu isteyen adresler için denenecek ekler (bilinmeyen parametre yok sayılır ya da reddedilir; ikisi de zararsız).
    const queries = ['', `?buildingId=${d.b.id}&month=${MONTH}`, `?customerId=${d.c.id}`, `?customerId=${d.c.id}&month=${MONTH}`, `?buildingId=${d.b.id}`, `?year=${TODAY.slice(0, 4)}`, `?customerId=${d.c.id}&year=${TODAY.slice(0, 4)}`];

    const leaks: string[] = [];
    const reached = new Set<string>();
    const ids = new Set<string>([d.c.id, d.b.id, d.e.id, d.sent.id, d.rev.id, d.w.id, d.fault.id, d.inspectionId, d.contract.id, d.motor.id]);
    const codes = [d.e.code];
    const tried = new Set<string>();

    async function probe(name: string, c: Client, route: string, url: string) {
      const key = `${name} ${url}`;
      if (tried.has(key)) return 0;
      tried.add(key);
      const res = await c.get(url);
      if (res.status !== 200) return res.status;
      reached.add(route);
      const type = String(res.headers['content-type'] ?? '');
      const text = type.includes('json') ? JSON.stringify(res.body) : typeof res.text === 'string' ? res.text : '';
      if (type.includes('json')) {
        const k = hasKey(res.body, FORBIDDEN_KEYS);
        if (k) leaks.push(`${name} GET ${url}: yasak alan "${k}"`);
        for (const m of text.match(UUID) ?? []) ids.add(m);
      }
      for (const m of MARKERS) if (text.includes(m)) leaks.push(`${name} GET ${url}: iç iz "${m}"`);
      return 200;
    }

    for (const [name, c] of Object.entries(who)) {
      for (const r of plain) {
        // Sorgu ekleri yalnız adres "eksik/yanlış sorgu" dediğinde denenir.
        const first = await probe(name, c, r, r);
        if (first === 400 || first === 422) for (const q of queries.slice(1)) await probe(name, c, r, r + q);
      }
    }
    // Kimlik isteyen adresler: toplanan kimliklerle iki tur (ilk turda bulunan yeni kimlikler ikinci turda denenir).
    for (let round = 0; round < 2; round++) {
      const pool = [...ids];
      for (const [name, c] of Object.entries(who)) {
        for (const r of withParams) {
          const params = r.match(/:[A-Za-z]+/g)!;
          if (params.length > 1) continue; // iki kimlikli adresler aşağıda ayrıca denenir
          if (name === 'anon' && r.startsWith('/portal/')) continue; // girişsiz kişi portal adreslerinden zaten 401 alır (test-16)
          const values = params[0] === ':code' ? codes : params[0] === ':token' || params[0] === ':key' ? [] : pool;
          for (const v of values) for (const q of r.includes('statement') || r.includes('payments') ? ['', `?from=${MONTH}-01&to=${TODAY}`] : ['']) await probe(name, c, r, r.replace(params[0]!, v) + q);
        }
      }
    }
    // Denetim dosyası (iki kimlikli): yöneticinin gördüğü dosyalar.
    const mi = await who.manager!.get(`/portal/inspections/${d.inspectionId}`);
    for (const f of ((mi.body?.files ?? []) as { id: string }[])) await probe('manager', who.manager!, '/portal/inspections/:id/files/:fileId', `/portal/inspections/${d.inspectionId}/files/${f.id}`);

    if (process.env.SWEEP_DEBUG) (await import('node:fs')).writeFileSync(process.env.SWEEP_DEBUG, JSON.stringify({ reached: [...reached].sort(), unreached: routes.filter((r) => !reached.has(r)), ids: ids.size, tried: tried.size }, null, 1));
    expect(leaks).toEqual([]);
    // Tarama boş geçmedi: ana müşteri ekranlarının hepsine en az bir kişi başarıyla ulaştı.
    for (const r of ['/portal/home', '/portal/elevators/:id', '/portal/quotes', '/portal/quotes/:id', '/portal/work-orders', '/portal/work-orders/:id', '/portal/inspections', '/portal/inspections/:id', '/portal/account', '/portal/documents', '/portal/reports/monthly', '/portal/announcements', '/portal/conversations', '/public/elevators/:code', '/public/branding'])
      expect([...reached], r).toContain(r);
    expect(reached.size).toBeGreaterThanOrEqual(28);
  }, 240_000);
});
