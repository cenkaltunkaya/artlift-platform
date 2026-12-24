import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORK_HOURS } from '@artlift/shared';
import { PartRequestService } from '../src/faults/part-request.service.js';
import { AccountService } from '../src/account/account.service.js';
import { findForbiddenKey } from '../src/field/sync.views.js';
import {
  client,
  createStaff,
  flush,
  loginAs,
  OTHER_OWNER,
  OWNER,
  resetData,
  sms,
  startApp,
  type Client,
} from './helpers.js';

/**
 * Ek istekler 1 — B.1 acil parça talebi. Kabul kriterleri docs/01-gereksinimler.md "Ek istekler 1 kararları" (1–14);
 * yetki testleri docs/02-mimari.md C.3. Mesai saatleri testte "her zaman açık": sonuç Türkiye saatine bağlı değil.
 */

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const HERE = { latitude: 40.2219, longitude: 28.9667, accuracy: 10 };
const ALWAYS_OPEN = {
  ...DEFAULT_WORK_HOURS,
  days: DEFAULT_WORK_HOURS.days.map(() => ({ open: true, start: '00:00', end: '23:59' })),
};
const PASS = 'Portal2026x';
/** Teknisyen yanıtında asla olmaması gereken fiyat/maliyet/tutar anahtarları. */
const PRICE_KEYS = [
  'unitPrice',
  'salePrice',
  'purchasePrice',
  'unitCost',
  'laborCost',
  'cost',
  'profit',
  'grandTotal',
  'netTotal',
  'vatTotal',
  'total',
  'amount',
  'totals',
  'quote',
  'quoteId',
  'vatRate',
];
const COST_KEYS = [
  'unitCost',
  'laborCost',
  'cost',
  'profit',
  'profitRate',
  'costTotal',
  'purchasePrice',
  'decisionIp',
  'userAgent',
  'createdBy',
];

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

async function setup(
  opts: { managerPhone?: string | null; customerPhone?: string | null; managerEmail?: string } = {},
) {
  await owner.put('/settings/work-hours', ALWAYS_OPEN);
  const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
  const tech2 = await createStaff(app, owner, 'Teknisyen', '0533 222 22 22');
  const office = await createStaff(app, owner, 'Ofis Personeli', '0533 444 44 44');
  const c = (
    await owner.post('/customers', {
      name: 'Gül Apartmanı Yönetimi',
      ...(opts.customerPhone ? { phone: opts.customerPhone } : {}),
    })
  ).body;
  const b = (
    await owner.post('/buildings', {
      customerId: c.id,
      name: 'Gül Apt.',
      managerName: 'Mehmet Yılmaz',
      ...(opts.managerPhone === null ? {} : { managerPhone: opts.managerPhone ?? '0532 999 88 12' }),
      ...(opts.managerEmail ? { managerEmail: opts.managerEmail } : {}),
      latitude: HERE.latitude,
      longitude: HERE.longitude,
    })
  ).body;
  const e = (await owner.post('/elevators', { buildingId: b.id, name: 'A asansörü' })).body;
  const e2 = (await owner.post('/elevators', { buildingId: b.id, name: 'B asansörü' })).body;
  const detector = (
    await owner.post('/materials', {
      name: 'Kapı dedektörü',
      unit: 'PIECE',
      salePrice: 1200,
      vatRate: 20,
      purchasePrice: 700,
    })
  ).body;
  const lock = (
    await owner.post('/materials', {
      name: 'Kapı kilidi',
      unit: 'PIECE',
      salePrice: 800,
      vatRate: 20,
      purchasePrice: 500,
    })
  ).body;
  const depot = (
    await owner.post('/depots', {
      type: 'VEHICLE',
      name: '16 ABC 123 Araç',
      userId: tech.id,
      plate: '16 ABC 123',
    })
  ).body;
  await owner.post('/stock/movements', {
    type: 'IN',
    targetDepotId: depot.id,
    supplier: 'Tedarikçi',
    documentNo: 'F-1',
    lines: [{ materialId: detector.id, quantity: 3 }],
  });
  return { tech, tech2, office, c, b, e, e2, detector, lock, depot };
}
type S = Awaited<ReturnType<typeof setup>>;

/** Arıza açılır, teknisyene atanır ve teknisyen QR ile sahaya varır. */
async function onSite(s: S, tech = s.tech, elevator = s.e) {
  const f = (
    await owner.post('/faults', {
      elevatorId: elevator.id,
      description: 'Kapı kapanmıyor',
      assigneeId: tech.id,
    })
  ).body;
  const a = await tech.client.post('/faults/arrive', {
    code: elevator.code,
    method: 'QR',
    location: HERE,
    faultId: f.id,
  });
  expect(a.status).toBe(201);
  return f as { id: string; number: string };
}

function requestParts(c: Client, faultId: string, data: object, photos = 0) {
  let req = c.agent
    .post(`/api/v1/faults/${faultId}/part-requests`)
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .field('data', JSON.stringify({ clientId: randomUUID(), ...data }));
  for (let i = 0; i < photos; i++)
    req = req.attach('photos', PNG, { filename: `p${i}.png`, contentType: 'image/png' });
  return req;
}

function complete(c: Client, id: string, data: object) {
  return c.agent
    .post(`/api/v1/faults/${id}/complete`)
    .set({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' })
    .field(
      'data',
      JSON.stringify({
        completedAt: new Date().toISOString(),
        runState: 'WORKING',
        cause: 'ORDINARY',
        managerInformed: true,
        ...data,
      }),
    );
}

async function stockOf(depotId: string, materialId: string) {
  const r = await sql(
    `SELECT quantity::float AS q FROM stock_balance WHERE depot_id = $1 AND material_id = $2`,
    [depotId, materialId],
  );
  return r[0]?.q ?? 0;
}

async function notes(c: Client, type: string) {
  return (
    (await c.get('/notifications')).body.items as {
      type: string;
      urgent: boolean;
      data: Record<string, unknown>;
    }[]
  ).filter((n) => n.type === type);
}

async function portalUser(scopeId: string, roleKey: string, phone: string) {
  const inv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId, roleKey });
  if (inv.status !== 201) throw new Error(JSON.stringify(inv.body));
  const r = await client(app).post('/public/portal/register', {
    code: inv.body.code,
    firstName: 'Portal',
    lastName: roleKey,
    phone,
    password: PASS,
    kvkk: true,
  });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
  await owner.post(`/portal/approvals/${list.body[0].id}/approve`);
  const c = client(app);
  await c.post('/auth/login', { phone, password: PASS });
  return c;
}

/** Talep → ofis teklifi gönderir. */
async function requestAndSend(
  s: S,
  f: { id: string },
  lines: object[] = [{ materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 }],
) {
  const r = (await requestParts(s.tech.client, f.id, { lines })).body;
  const sent = await owner.post(`/fault-part-requests/${r.id}/send`, {});
  expect(sent.status).toBe(201);
  return { requestId: r.id as string, quoteId: sent.body.quote.id as string };
}

describe('Acil parça talebi: teknisyen tarafı', () => {
  it('K1+K2: sahada "Onaya gönder" → Fiyat bekliyor; teklif gönderme yetkililerine acil bildirim ve şerit; teknisyen yanıtlarında fiyat yok', async () => {
    const s = await setup();
    await s.office.client.post('/me/push/subscriptions', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/ofis',
      keys: { p256dh: 'BPublicKeyForTests000000000', auth: 'authsecret000' },
    });
    const f = await onSite(s);

    // Parça seçici: önce araçtakiler (adediyle), fiyat yok.
    const picker = await s.tech.client.get('/stock/parts');
    expect(picker.status).toBe(200);
    expect(picker.body.items[0]).toMatchObject({ id: s.detector.id, inMyStock: true, myQuantity: 3 });
    expect(hasKey(picker.body, PRICE_KEYS)).toBeNull();

    const res = await requestParts(
      s.tech.client,
      f.id,
      {
        note: 'kapı dedektörü yanmış',
        lines: [
          { materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 },
          { name: 'Kabin fan rölesi', quantity: 2 },
        ],
      },
      1,
    );
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'AWAITING_PRICE',
      duplicate: false,
      late: false,
      note: 'kapı dedektörü yanmış',
    });
    expect(res.body.lines).toMatchObject([
      { materialId: s.detector.id, quantity: 1, unit: 'PIECE' },
      { materialId: null, name: 'Kabin fan rölesi', quantity: 2 },
    ]);
    expect(res.body.photoFileIds).toHaveLength(1);
    expect(hasKey(res.body, PRICE_KEYS)).toBeNull();

    // Teknisyenin arıza detayı ve talep listesi de fiyatsız; rozet "Parça onayı bekliyor".
    const detail = await s.tech.client.get(`/faults/${f.id}`);
    expect(detail.body).toMatchObject({
      awaitingParts: true,
      partRequests: [{ id: res.body.id, status: 'AWAITING_PRICE' }],
      approvedParts: [],
    });
    expect(hasKey(detail.body.partRequests, PRICE_KEYS)).toBeNull();
    expect(hasKey((await s.tech.client.get(`/faults/${f.id}/part-requests`)).body, PRICE_KEYS)).toBeNull();
    expect(
      (await s.tech.client.get(`/fault-part-requests/${res.body.id}/photos/${res.body.photoFileIds[0]}`))
        .status,
    ).toBe(200);
    // Talep ekranı ve şerit teknisyende yok.
    expect((await s.tech.client.get(`/fault-part-requests/${res.body.id}`)).status).toBe(403);
    expect((await s.tech.client.get('/fault-part-requests/strip')).status).toBe(403);

    // Ofis: acil bildirim (kapatılamaz kategori), şerit.
    const n = await notes(s.office.client, 'fault.parts_requested');
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({
      urgent: true,
      data: {
        partRequestId: res.body.id,
        faultId: f.id,
        number: f.number,
        building: 'Gül Apt.',
        elevator: 'A asansörü',
      },
    });
    expect(await notes(owner, 'fault.parts_requested')).toHaveLength(1);
    expect(await notes(s.tech2.client, 'fault.parts_requested')).toHaveLength(0);
    const push = await sql(
      `SELECT urgent, body, data FROM message WHERE channel = 'PUSH' AND recipient_user_id = $1`,
      [s.office.id],
    );
    expect(push).toHaveLength(1);
    expect(push[0].urgent).toBe(true);
    expect(push[0].body).toMatch(
      /Acil parça talebi · AR-\d{4}-\d{4} · Gül Apt\. A asansörü — teknisyen sahada onay bekliyor\./,
    );
    expect(push[0].body).not.toMatch(/Test|0533/);
    expect(push[0].data.payload.url).toBe(`/part-requests/${res.body.id}`);

    const strip = await s.office.client.get('/fault-part-requests/strip');
    expect(strip.body.count).toBe(1);
    expect(strip.body.items[0]).toMatchObject({
      id: res.body.id,
      building: { name: 'Gül Apt.' },
      elevator: { name: 'A asansörü' },
      requestedBy: { id: s.tech.id },
      lineCount: 2,
      unregisteredCount: 1,
    });
    expect(strip.body.items[0].minutesWaiting).toBeGreaterThanOrEqual(0);
    expect(
      (await owner.get('/faults?awaitingParts=true')).body.items.map((x: { id: string }) => x.id),
    ).toEqual([f.id]);
    const audit = await sql(`SELECT action FROM audit_log WHERE entity_type = 'fault_part_request'`);
    expect(audit.map((a) => a.action)).toContain('fault_part_request.create');
  });

  it('K3: çekimsizken bekleyen talep tekrar gönderilirse ikinci kez oluşmaz; telefondaki an korunur', async () => {
    const s = await setup();
    const f = await onSite(s);
    await sql(`UPDATE fault SET arrived_at = now() - interval '10 minutes' WHERE id = $1`, [f.id]);
    const clientId = randomUUID();
    const at = new Date(Date.now() - 60_000).toISOString();
    const body = {
      clientId,
      requestedAt: at,
      lines: [{ materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 }],
    };
    const first = await requestParts(s.tech.client, f.id, body);
    const again = await requestParts(s.tech.client, f.id, body);
    expect(first.status).toBe(201);
    expect(again.body).toMatchObject({ id: first.body.id, duplicate: true });
    expect(new Date(first.body.requestedAt).getTime()).toBe(new Date(at).getTime());
    expect(await sql(`SELECT id FROM fault_part_request`)).toHaveLength(1);
    expect(await notes(owner, 'fault.parts_requested')).toHaveLength(1);
    // Aynı kimlik başka teknisyenden gelirse çakışma.
    const f2 = await onSite(s, s.tech2, s.e2);
    expect((await requestParts(s.tech2.client, f2.id, body)).body.code).toBe('DUPLICATE_CLIENT_ID');
  });

  it('yetki: başkasının arızasına talep 404; sahada değilken 409; en az bir parça zorunlu; başka firma göremez', async () => {
    const s = await setup();
    const f = await onSite(s);
    expect((await requestParts(s.tech2.client, f.id, { lines: [{ name: 'X', quantity: 1 }] })).status).toBe(
      404,
    );
    expect((await requestParts(s.office.client, f.id, { lines: [{ name: 'X', quantity: 1 }] })).status).toBe(
      403,
    );
    const v = await requestParts(s.tech.client, f.id, { lines: [] });
    expect(v.status).toBe(422);
    expect(v.body.fields.lines).toBe('errors.parts_required');
    const assigned = (
      await owner.post('/faults', { elevatorId: s.e2.id, description: 'Gürültü', assigneeId: s.tech.id })
    ).body;
    expect(
      (await requestParts(s.tech.client, assigned.id, { lines: [{ name: 'X', quantity: 1 }] })).body.code,
    ).toBe('FAULT_NOT_IN_PROGRESS');
    const r = (await requestParts(s.tech.client, f.id, { lines: [{ name: 'X', quantity: 1 }] })).body;
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/fault-part-requests/${r.id}`)).status).toBe(404);
    expect((await other.get('/fault-part-requests/strip')).body.count).toBe(0);
  });

  it('teknisyen fiyatlanmadan geri çekebilir; fiyatlandıktan sonra yalnızca ofis iptal eder (gerekçeli)', async () => {
    const s = await setup();
    const f = await onSite(s);
    const r1 = (
      await requestParts(s.tech.client, f.id, {
        lines: [{ materialId: s.lock.id, name: 'Kapı kilidi', quantity: 1 }],
      })
    ).body;
    const q1 = (await owner.post(`/fault-part-requests/${r1.id}/quote`)).body;
    expect(q1).toMatchObject({
      status: 'DRAFT',
      type: 'PARTS',
      urgent: true,
      partRequest: { id: r1.id, status: 'AWAITING_PRICE' },
    });
    expect((await s.tech2.client.post(`/fault-part-requests/${r1.id}/withdraw`, {})).status).toBe(404);
    const w = await s.tech.client.post(`/fault-part-requests/${r1.id}/withdraw`, {
      reason: 'Yanlış parça seçtim',
    });
    expect(w.body).toMatchObject({ status: 'WITHDRAWN', cancelReason: 'Yanlış parça seçtim' });
    expect((await owner.get(`/quotes/${q1.id}`)).body.status).toBe('CANCELLED');
    expect((await owner.get(`/faults/${f.id}`)).body.awaitingParts).toBe(false);

    const { requestId } = await requestAndSend(s, f);
    expect((await s.tech.client.post(`/fault-part-requests/${requestId}/withdraw`, {})).body.code).toBe(
      'PART_REQUEST_ALREADY_PRICED',
    );
    expect(
      (await s.tech.client.post(`/fault-part-requests/${requestId}/cancel`, { reason: 'Gerek kalmadı' }))
        .status,
    ).toBe(403);
    expect((await owner.post(`/fault-part-requests/${requestId}/cancel`, { reason: '' })).status).toBe(422);
    const c = await owner.post(`/fault-part-requests/${requestId}/cancel`, { reason: 'Müşteri vazgeçti' });
    expect(c.body).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'Müşteri vazgeçti',
      quote: { status: 'CANCELLED' },
    });
    expect((await owner.get(`/faults/${f.id}`)).body.awaitingParts).toBe(false);
  });
});

describe('Acil parça talebi: ofis talep ekranı ve gönderim', () => {
  it('K4: kalemler talepten, satış fiyatı ve KDV karttan; ofis fiyatı değiştirir, işçilik ekler, tek düğmeyle gönderir; "ben bakıyorum"', async () => {
    const s = await setup();
    const f = await onSite(s);
    const r = (
      await requestParts(s.tech.client, f.id, {
        lines: [
          { materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 },
          { name: 'Kabin fan rölesi', quantity: 1 },
        ],
      })
    ).body;

    const d = await s.office.client.get(`/fault-part-requests/${r.id}`);
    expect(d.status).toBe(200);
    expect(d.body.proposal).toEqual([
      {
        materialId: s.detector.id,
        name: 'Kapı dedektörü',
        quantity: 1,
        unit: 'PIECE',
        unitPrice: '1200.00',
        vatRate: '20',
        unregistered: false,
      },
      {
        materialId: null,
        name: 'Kabin fan rölesi',
        quantity: 1,
        unit: 'PIECE',
        unitPrice: null,
        vatRate: expect.any(String),
        unregistered: true,
      },
    ]);
    expect(d.body.lines[0]).toMatchObject({ vehicleQuantity: 3, unregistered: false });
    expect(d.body).toMatchObject({
      fault: { id: f.id, number: f.number },
      elevator: { id: s.e.id },
      building: { name: 'Gül Apt.' },
      sms: { sms: true, phone: expect.stringMatching(/\*/) },
      warnings: [],
    });
    // Ofis personelinde maliyet yetkisi yok: maliyet hiç dönmez.
    expect(hasKey(d.body, ['purchasePrice', 'unitCost', 'cost', 'profit'])).toBeNull();

    // "Ben bakıyorum": ikinci kişi devralmadan alamaz.
    expect((await s.office.client.post(`/fault-part-requests/${r.id}/claim`, {})).body).toMatchObject({
      claimedBy: { id: s.office.id },
    });
    expect((await owner.post(`/fault-part-requests/${r.id}/claim`, {})).body.code).toBe(
      'PART_REQUEST_CLAIMED',
    );
    expect((await owner.get('/fault-part-requests/strip')).body.items[0].claimedBy).toMatchObject({
      id: s.office.id,
    });

    // Kayıtsız parça fiyatlanmadan gönderilemez.
    expect((await s.office.client.post(`/fault-part-requests/${r.id}/send`, {})).body.code).toBe(
      'PART_REQUEST_UNPRICED_LINE',
    );
    const sent = await s.office.client.post(`/fault-part-requests/${r.id}/send`, {
      lines: [
        { materialId: s.detector.id, quantity: 1, unitPrice: '1100' },
        { materialId: s.lock.id, quantity: 1 },
        {
          name: 'Kapı dedektörü değişim işçiliği',
          unit: 'LUMP',
          quantity: 1,
          unitPrice: '500',
          vatRate: '20',
        },
      ],
    });
    expect(sent.status).toBe(201);
    expect(sent.body).toMatchObject({ status: 'QUOTED', sms: { sms: true }, warnings: [] });
    const q = sent.body.quote;
    expect(q).toMatchObject({ type: 'PARTS', status: 'SENT', urgent: true, fault: { id: f.id } });
    expect(
      q.lines.map((l: { name: string; unitPrice: string; vatRate: string }) => [
        l.name,
        l.unitPrice,
        l.vatRate,
      ]),
    ).toEqual([
      ['Kapı dedektörü', '1100.00', '20'],
      ['Kapı kilidi', '800.00', '20'],
      ['Kapı dedektörü değişim işçiliği', '500.00', '20'],
    ]);
    expect((await owner.get('/fault-part-requests/strip')).body.count).toBe(0);
    expect((await s.tech.client.get(`/faults/${f.id}/part-requests`)).body[0].status).toBe('QUOTED');
    expect((await owner.get(`/faults/${f.id}`)).body.awaitingParts).toBe(true);
    // Teklif SMS'i bina yöneticisine (portal bağlantılı); tutar SMS'e girmez.
    await flush(app);
    // (Yöneticiye önce ofisin açtığı arıza için "arızanız alındı" SMS'i gitmişti; 18.12.2026.)
    const msg = sms(app).outbox.find((m) => m.phone === '+905329998812' && !/arıza kaydınız alındı/.test(m.text));
    expect(msg?.text).toMatch(/\/portal\/quotes\//);
    // Tek teklif zinciri: ikinci kez teklif açılmaz; arızadan ayrı parça teklifi engellenir (çifte borç önlemi).
    expect((await owner.post(`/fault-part-requests/${r.id}/send`, {})).body.code).toBe(
      'PART_REQUEST_NOT_AWAITING_PRICE',
    );
    expect((await owner.post(`/quotes/from-fault/${f.id}`, {})).body.code).toBe('FAULT_HAS_PART_REQUEST');
    // Teknisyen teklifi göremez.
    expect((await s.tech.client.get(`/quotes/${q.id}`)).status).toBe(403);
  });

  it('K5: yönetici ve cari telefonu yoksa "SMS gidemeyecek" uyarısı; teklif yine gönderilmiş sayılır', async () => {
    const s = await setup({ managerPhone: null, customerPhone: null });
    const f = await onSite(s);
    const r = (
      await requestParts(s.tech.client, f.id, {
        lines: [{ materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 }],
      })
    ).body;
    expect((await owner.get(`/fault-part-requests/${r.id}`)).body).toMatchObject({
      sms: { sms: false, phone: null },
      warnings: ['NO_SMS_PHONE'],
    });
    const sent = await owner.post(`/fault-part-requests/${r.id}/send`, {});
    expect(sent.status).toBe(201);
    expect(sent.body).toMatchObject({
      status: 'QUOTED',
      quote: { status: 'SENT' },
      sms: { sms: false },
      warnings: ['NO_SMS_PHONE'],
    });
  });

  it('K6: 15 dakikada fiyatlanmazsa yetkililere bir kez tekrar acil uyarı; fiyatlanınca gitmez', async () => {
    const s = await setup();
    const cfg = (await owner.get('/settings/faults')).body;
    expect(cfg.partsEscalationMinutes).toBe(15);
    await owner.put('/settings/faults', { ...cfg, alertUserIds: [s.office.id] });
    const f = await onSite(s);
    const r = (
      await requestParts(s.tech.client, f.id, {
        lines: [{ materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 }],
      })
    ).body;
    const svc = app.get(PartRequestService);
    expect((await svc.scan(new Date(Date.now() + 10 * 60_000))).escalated).toBe(0);
    expect((await svc.scan(new Date(Date.now() + 16 * 60_000))).escalated).toBe(1);
    expect((await svc.scan(new Date(Date.now() + 40 * 60_000))).escalated).toBe(0);
    const n = await notes(s.office.client, 'fault.parts_request_escalated');
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ urgent: true, data: { partRequestId: r.id, minutes: 15 } });
    expect(await notes(owner, 'fault.parts_request_escalated')).toHaveLength(0);

    const f2 = await onSite(s, s.tech2, s.e2);
    const r2 = (
      await requestParts(s.tech2.client, f2.id, { lines: [{ name: 'Fren balatası', quantity: 1 }] })
    ).body;
    await owner.post(`/fault-part-requests/${r2.id}/send`, {
      lines: [{ name: 'Fren balatası', quantity: 1, unitPrice: '300' }],
    });
    expect((await svc.scan(new Date(Date.now() + 60 * 60_000))).escalated).toBe(0);
  });

  it('müşteri 2 saat cevap vermezse (mesai içinde) teklifi gönderene ve ofise bir kez "telefonla arayın" uyarısı', async () => {
    const s = await setup();
    const f = await onSite(s);
    const { requestId } = await requestAndSend(s, f);
    const svc = app.get(PartRequestService);
    expect((await svc.scan(new Date(Date.now() + 60 * 60_000))).silent).toBe(0);
    expect((await svc.scan(new Date(Date.now() + 121 * 60_000))).silent).toBe(1);
    expect((await svc.scan(new Date(Date.now() + 200 * 60_000))).silent).toBe(0);
    const n = await notes(s.office.client, 'fault.parts_customer_silent');
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ urgent: false, data: { partRequestId: requestId, hours: 2 } });
  });
});

describe('Acil parça talebi: müşteri onayı, kapanış, borç', () => {
  it('K7+K10: portaldan onay → teknisyene acil "Parça onaylandı", rozet kalkar; kapanış formu dolu gelir, araçtan düşer, borç bir kez', async () => {
    const s = await setup();
    const manager = await portalUser(s.b.id, 'building_manager', '0532 700 00 01');
    const f = await onSite(s);
    const { requestId, quoteId } = await requestAndSend(s, f);

    const portalQuote = await manager.get(`/portal/quotes/${quoteId}`);
    expect(portalQuote.status).toBe(200);
    expect(hasKey(portalQuote.body, COST_KEYS)).toBeNull();
    expect((await manager.post(`/portal/quotes/${quoteId}/approve`)).body).toMatchObject({
      status: 'APPROVED',
    });

    const n = await notes(s.tech.client, 'fault.parts_approved');
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ urgent: true, data: { faultId: f.id, number: f.number } });
    expect(n[0]!.data).not.toHaveProperty('partRequestId');
    expect((await owner.get('/fault-part-requests/strip')).body.count).toBe(0);
    expect((await owner.get('/fault-part-requests?view=open')).body.items[0]).toMatchObject({
      id: requestId,
      status: 'APPROVED',
    });
    const detail = (await s.tech.client.get(`/faults/${f.id}`)).body;
    expect(detail.awaitingParts).toBe(false);
    expect(detail.approvedParts).toEqual([
      {
        materialId: s.detector.id,
        name: 'Kapı dedektörü',
        quantity: 1,
        unit: 'PIECE',
        partRequestId: requestId,
      },
    ]);
    expect(hasKey(detail, ['unitPrice', 'grandTotal', 'netTotal'])).toBeNull();
    // Ar-Ge tur 6 kalanları: telefonun saha paketi de aynı onaylı parçaları taşır (kapanış formuna hazır gelir; fiyatsız).
    const pkg = (await s.tech.client.get('/field/sync')).body;
    const pf = pkg.faults.find((x: { id: string }) => x.id === f.id);
    expect(pf.approvedParts).toEqual(detail.approvedParts);
    expect(hasKey(pf, ['unitPrice', 'grandTotal', 'netTotal'])).toBeNull();
    // Araçta parça var: "araçta yok" uyarısı gitmez.
    expect(await notes(owner, 'fault.parts_not_in_vehicle')).toHaveLength(0);

    const done = await complete(s.tech.client, f.id, {
      parts: detail.approvedParts.map((p: { materialId: string; name: string; quantity: number }) => ({
        materialId: p.materialId,
        name: p.name,
        quantity: p.quantity,
      })),
    });
    expect(done.status).toBe(201);
    expect(await stockOf(s.depot.id, s.detector.id)).toBe(2);
    expect((await s.tech.client.get(`/faults/${f.id}/part-requests`)).body[0].status).toBe('INSTALLED');
    const entries = await sql(`SELECT total_amount::text FROM account_entry WHERE kind = 'REPAIR'`);
    expect(entries).toEqual([{ total_amount: '1440.00' }]);
    // Borç yazılınca teklif "iş yapıldı" (dönüştürüldü) olur.
    expect((await owner.get(`/quotes/${quoteId}`)).body.status).toBe('CONVERTED');
    expect(
      (await sql(`SELECT work_done_at FROM quote WHERE id = $1`, [quoteId]))[0].work_done_at,
    ).not.toBeNull();
    // Tekrar çağrılsa da ikinci borç yazılmaz.
    await app
      .get(AccountService)
      .chargeFaultQuotesSafe(
        (await sql(`SELECT tenant_id FROM fault WHERE id = $1`, [f.id]))[0].tenant_id,
        f.id,
        null,
      );
    expect(await sql(`SELECT id FROM account_entry WHERE kind = 'REPAIR'`)).toHaveLength(1);
  });

  it('urun-15: depo görevlisi onaylanan talebi "Hazırlanacak parçalar"da fiyatsız görür; ofis talep ekranını açamaz; teknisyen listeyi göremez', async () => {
    const s = await setup();
    const depocu = await createStaff(app, owner, 'Depo / Satın alma', '0533 555 55 55');
    const f = await onSite(s);
    const { requestId, quoteId } = await requestAndSend(s, f);
    // Onaydan önce listede yok
    expect((await depocu.client.get('/fault-part-requests/to-prepare')).body.items).toEqual([]);
    await owner.post(`/quotes/${quoteId}/decision`, { decision: 'APPROVED', channel: 'PHONE', byName: 'Mehmet Yılmaz', byRole: 'BUILDING_MANAGER' });
    expect((await owner.get(`/fault-part-requests/${requestId}`)).body.status).toBe('APPROVED');

    const res = await depocu.client.get('/fault-part-requests/to-prepare');
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({
      id: requestId,
      faultNumber: f.number,
      buildingName: 'Gül Apt.',
      technician: { id: s.tech.id },
      lines: [{ materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 }],
    });
    expect(hasKey(res.body, [...PRICE_KEYS, 'customer'])).toBeNull();
    // Depo görevlisi fiyatlı ofis ekranlarını açamaz
    expect((await depocu.client.get('/fault-part-requests')).status).toBe(403);
    expect((await depocu.client.get(`/fault-part-requests/${requestId}`)).status).toBe(403);
    expect((await depocu.client.get(`/quotes/${quoteId}`)).status).toBe(403);
    // Teknisyen (stock.move yok) listeyi göremez; başka firma boş görür
    expect((await s.tech.client.get('/fault-part-requests/to-prepare')).status).toBe(403);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get('/fault-part-requests/to-prepare')).body.items).toEqual([]);
  });

  it('urun-19: garantili parça aynı asansörde yeniden istenince ofis ekranı "bu parça garantide" uyarır; asansör kartında garantisi süren parçalar', async () => {
    const s = await setup();
    const withWarranty = (
      await owner.post('/materials', { name: 'Kart (garantili)', unit: 'PIECE', salePrice: 5000, vatRate: 20, purchasePrice: 3000, warrantyYears: 2 })
    ).body;
    expect(withWarranty.warrantyYears).toBe(2);
    await owner.post('/stock/movements', { type: 'IN', targetDepotId: s.depot.id, supplier: 'T', documentNo: 'F-2', lines: [{ materialId: withWarranty.id, quantity: 2 }] });
    // İlk arıza: garantili kart ve garantisiz dedektör takılır
    const f1 = await onSite(s);
    const done = await complete(s.tech.client, f1.id, {
      parts: [
        { materialId: withWarranty.id, name: 'Kart (garantili)', quantity: 1 },
        { materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 },
      ],
    });
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
    const list = (await owner.get(`/elevators/${s.e.id}/part-warranties`)).body.items;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ materialId: withWarranty.id, name: 'Kart (garantili)', usedOn: today, refType: 'FAULT', refId: f1.id });
    expect(list[0].warrantyUntil).toBe(`${Number(today.slice(0, 4)) + 2}${today.slice(4)}`);
    expect(hasKey(list, PRICE_KEYS)).toBeNull();
    // Diğer asansörde yok; başka firma 404
    expect((await owner.get(`/elevators/${s.e2.id}/part-warranties`)).body.items).toEqual([]);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get(`/elevators/${s.e.id}/part-warranties`)).status).toBe(404);

    // Aynı asansörde ikinci arıza: aynı kart yeniden istenir → uyarı
    const f2 = await onSite(s);
    // Sahadaki parça seçici aynı uçtan okur: atanmış teknisyen görür, fiyat yok
    const field = await s.tech.client.get(`/elevators/${s.e.id}/part-warranties`);
    expect(field.status).toBe(200);
    expect(field.body.items).toEqual([expect.objectContaining({ materialId: withWarranty.id, usedOn: today })]);
    expect(hasKey(field.body, PRICE_KEYS)).toBeNull();
    const r = (
      await requestParts(s.tech.client, f2.id, {
        lines: [
          { materialId: withWarranty.id, name: 'Kart (garantili)', quantity: 1 },
          { materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 },
        ],
      })
    ).body;
    const detail = (await owner.get(`/fault-part-requests/${r.id}`)).body;
    expect(detail.warnings).toContain('PART_IN_WARRANTY');
    expect(detail.partWarranties).toHaveLength(1);
    expect(detail.partWarranties[0]).toMatchObject({ materialId: withWarranty.id, usedOn: today });
    // Teknisyen görünümünde (fiyatsız DTO) değişiklik yok
    expect(hasKey((await s.tech.client.get(`/faults/${f2.id}`)).body, PRICE_KEYS)).toBeNull();
    // Başka asansörde aynı parça istenirse uyarı yok
    const f3 = await onSite(s, s.tech2, s.e2);
    const r3 = (await requestParts(s.tech2.client, f3.id, { lines: [{ materialId: withWarranty.id, name: 'Kart (garantili)', quantity: 1 }] })).body;
    expect((await owner.get(`/fault-part-requests/${r3.id}`)).body.warnings).not.toContain('PART_IN_WARRANTY');
  });

  it('K8+K9: "Müşteri adına onayla" — ad/sıfat boşsa kaydedilmez; kayıt değiştirilemez; teknisyen 403; yöneticiye yalnızca bilgi e-postası', async () => {
    const s = await setup({ managerEmail: 'yonetici@example.com' });
    const manager = await portalUser(s.b.id, 'building_manager', '0532 700 00 02');
    const f = await onSite(s);
    const { requestId, quoteId } = await requestAndSend(s, f);
    await flush(app);
    const smsBefore = sms(app).outbox.length;

    expect(
      (
        await s.tech.client.post(`/quotes/${quoteId}/decision`, {
          decision: 'APPROVED',
          channel: 'PHONE',
          byName: 'Mehmet Yılmaz',
          byRole: 'BUILDING_MANAGER',
        })
      ).status,
    ).toBe(403);
    const empty = await s.office.client.post(`/quotes/${quoteId}/decision`, {
      decision: 'APPROVED',
      channel: 'PHONE',
      byName: '',
    });
    expect(empty.status).toBe(422);
    expect(empty.body.fields).toMatchObject({
      byName: 'errors.decision_by_name_required',
      byRole: 'errors.decision_by_role_required',
    });
    expect(
      (
        await s.office.client.post(`/quotes/${quoteId}/decision`, {
          decision: 'APPROVED',
          channel: 'IN_PERSON',
          byName: 'Mehmet Yılmaz',
        })
      ).body.fields.byRole,
    ).toBe('errors.decision_by_role_required');

    const ok = await s.office.client.post(`/quotes/${quoteId}/decision`, {
      decision: 'APPROVED',
      channel: 'PHONE',
      byName: 'Mehmet Yılmaz',
      byRole: 'BUILDING_MANAGER',
      phone: '0532 999 88 12',
    });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({
      status: 'APPROVED',
      decision: {
        source: 'OFFICE',
        channel: 'PHONE',
        byName: 'Mehmet Yılmaz',
        byRole: 'BUILDING_MANAGER',
        phone: '+905329998812',
        decidedBy: { id: s.office.id },
      },
    });
    expect(ok.body.decision.decidedAt).toBeTruthy();
    expect((await owner.get(`/fault-part-requests/${requestId}`)).body.status).toBe('APPROVED');
    expect(await notes(s.tech.client, 'fault.parts_approved')).toHaveLength(1);
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'quote.approve' AND entity_id = $1`, [
      quoteId,
    ]);
    expect(audit[0].after).toMatchObject({
      source: 'OFFICE',
      channel: 'PHONE',
      byName: 'Mehmet Yılmaz',
      byRole: 'BUILDING_MANAGER',
    });
    // Kayıt değiştirilemez (veritabanı tetikleyicisi).
    await expect(
      sql(`UPDATE quote SET decision_by_name = 'Başkası' WHERE id = $1`, [quoteId]),
    ).rejects.toThrow(/QUOTE_DECISION_IMMUTABLE/);
    // Portalda "Telefonla onayladınız": yol ve onay veren görünür; kaydeden personel ve iç bilgi görünmez.
    const pq = (await manager.get(`/portal/quotes/${quoteId}`)).body;
    expect(pq.decision).toMatchObject({
      source: 'OFFICE',
      channel: 'PHONE',
      byName: 'Mehmet Yılmaz',
      decidedBy: null,
    });
    expect(hasKey(pq, COST_KEYS)).toBeNull();
    // Bilgi e-postası kuyrukta; SMS gitmez.
    const mails = await sql(
      `SELECT kind, channel, recipient AS "to" FROM message WHERE kind LIKE 'QUOTE_OFFICE_%'`,
    );
    expect(mails).toEqual([{ kind: 'QUOTE_OFFICE_APPROVED', channel: 'EMAIL', to: 'yonetici@example.com' }]);
    await flush(app);
    expect(sms(app).outbox.length).toBe(smsBefore);
  });

  it('K11: onaylanan parça araçta yoksa ofise "Parça araçta yok"; teknisyen yine kapatır, stok eksiye düşer', async () => {
    const s = await setup();
    const f = await onSite(s);
    const { quoteId } = await requestAndSend(s, f, [
      { materialId: s.lock.id, name: 'Kapı kilidi', quantity: 2 },
    ]);
    expect((await owner.get(`/fault-part-requests?view=all`)).body.items[0]).toMatchObject({
      quote: { id: quoteId, status: 'SENT' },
    });
    await s.office.client.post(`/quotes/${quoteId}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
    const n = await notes(s.office.client, 'fault.parts_not_in_vehicle');
    expect(n).toHaveLength(1);
    expect(n[0]!.data).toMatchObject({ faultId: f.id, depot: '16 ABC 123 Araç', count: 1 });
    expect(await notes(s.tech.client, 'fault.parts_not_in_vehicle')).toHaveLength(0);
    const done = await complete(s.tech.client, f.id, {
      parts: [{ materialId: s.lock.id, name: 'Kapı kilidi', quantity: 2 }],
    });
    expect(done.status).toBe(201);
    expect(await stockOf(s.depot.id, s.lock.id)).toBe(-2);
  });

  it('K12: müşteri reddetti → teknisyene bildirim; parçasız kapatmada not zorunlu; borç yazılmaz', async () => {
    const s = await setup();
    const manager = await portalUser(s.b.id, 'building_manager', '0532 700 00 03');
    const f = await onSite(s);
    const { quoteId } = await requestAndSend(s, f);
    expect((await manager.post(`/portal/quotes/${quoteId}/reject`, { reason: 'Pahalı' })).body.status).toBe(
      'REJECTED',
    );
    const n = await notes(s.tech.client, 'fault.parts_rejected');
    expect(n).toHaveLength(1);
    expect(n[0]!.urgent).toBe(false);
    expect((await owner.get(`/faults/${f.id}`)).body.awaitingParts).toBe(false);
    const noNote = await complete(s.tech.client, f.id, { runState: 'WAITING_PARTS' });
    expect(noNote.status).toBe(422);
    expect(noNote.body.fields.note).toBe('errors.note_required_parts_rejected');
    expect(
      (
        await complete(s.tech.client, f.id, {
          runState: 'NOT_WORKING',
          note: 'Müşteri onaylamadı, asansör kapalı',
        })
      ).status,
    ).toBe(201);
    expect((await owner.get(`/elevators/${s.e.id}`)).body.runState).toBe('NOT_WORKING');
    expect(await sql(`SELECT id FROM account_entry`)).toHaveLength(0);
  });

  it('onay bekleyen talep varken kapatma "parçasız kapat" onayı ister; revizyonda talep tek teklif zincirinde kalır', async () => {
    const s = await setup();
    const f = await onSite(s);
    const { requestId, quoteId } = await requestAndSend(s, f);
    expect((await complete(s.tech.client, f.id, {})).body.code).toBe('PARTS_REQUEST_PENDING');
    const rev = await owner.post(`/quotes/${quoteId}/revise`);
    expect(rev.status).toBe(201);
    const r = (await owner.get(`/fault-part-requests/${requestId}`)).body;
    expect(r).toMatchObject({
      status: 'AWAITING_PRICE',
      quote: { id: rev.body.id, revision: 1, status: 'DRAFT' },
    });
    expect((await owner.post(`/fault-part-requests/${requestId}/send`, {})).body).toMatchObject({
      status: 'QUOTED',
      quote: { id: rev.body.id, status: 'SENT' },
    });
    expect(
      (await complete(s.tech.client, f.id, { closeWithPendingParts: true, note: 'Parçasız kapattım' }))
        .status,
    ).toBe(201);
    // Kapanış sonrası onay: teklif kendiliğinden "iş yapıldı" olmaz (ofisin onaylı işler listesinde kalır).
    await owner.post(`/quotes/${rev.body.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
    expect(await sql(`SELECT id FROM account_entry`)).toHaveLength(0);
    expect(await notes(s.tech.client, 'fault.parts_approved')).toHaveLength(0);
  });

  it('K13: "Sonra döneceğim" → arıza açık, rozetli; başka arıza üstlenir; onaydan sonra QR ile yeniden varış, ilk varış korunur', async () => {
    const s = await setup();
    const f = await onSite(s);
    const firstArrival = (await owner.get(`/faults/${f.id}`)).body.arrivedAt;
    expect((await s.tech.client.post(`/faults/${f.id}/leave-site`)).body.code).toBe('NO_OPEN_PART_REQUEST');
    const { quoteId } = await requestAndSend(s, f);
    expect((await s.tech2.client.post(`/faults/${f.id}/leave-site`)).status).toBe(404);
    const left = await s.tech.client.post(`/faults/${f.id}/leave-site`);
    expect(left.body).toMatchObject({ ok: true, status: 'ASSIGNED' });
    const listed = (await owner.get('/faults?awaitingParts=true')).body.items;
    expect(listed).toMatchObject([{ id: f.id, status: 'ASSIGNED', awaitingParts: true }]);
    expect(listed[0].leftSiteAt).toBeTruthy();
    expect((await s.tech.client.get('/faults/mine')).body.mine.map((x: { id: string }) => x.id)).toContain(
      f.id,
    );

    // Başka arıza üstlenir ve sahaya varır.
    const other = (await owner.post('/faults', { elevatorId: s.e2.id, description: 'Gürültü' })).body;
    expect((await s.tech.client.post(`/faults/${other.id}/claim`)).status).toBe(201);
    expect(
      (
        await s.tech.client.post('/faults/arrive', {
          code: s.e2.code,
          method: 'QR',
          location: HERE,
          faultId: other.id,
        })
      ).status,
    ).toBe(201);
    expect((await complete(s.tech.client, other.id, {})).status).toBe(201);

    await owner.post(`/quotes/${quoteId}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
    expect(await notes(s.tech.client, 'fault.parts_approved')).toHaveLength(1);
    const back = await s.tech.client.post('/faults/arrive', {
      code: s.e.code,
      method: 'QR',
      location: HERE,
      faultId: f.id,
    });
    expect(back.body).toMatchObject({ id: f.id, returning: true });
    const after = (await owner.get(`/faults/${f.id}`)).body;
    expect(after).toMatchObject({ status: 'IN_PROGRESS', arrivedAt: firstArrival });
    expect(
      (
        await complete(s.tech.client, f.id, {
          parts: [{ materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 }],
        })
      ).status,
    ).toBe(201);
    expect(await sql(`SELECT id FROM account_entry WHERE kind = 'REPAIR'`)).toHaveLength(1);
  });

  it('saha 19.12 (hata 14): parça onayı bekleyen arıza aktif iş sayılmaz; yeni arızaya varınca o arıza "sonra döneceğim"e geçer', async () => {
    const s = await setup();
    const f = await onSite(s);
    await requestAndSend(s, f);
    // Ofis yeni arızayı atar; usta "Sonra döneceğim"e basmadan doğrudan yeni arızaya varır.
    const other = (await owner.post('/faults', { elevatorId: s.e2.id, description: 'Gürültü' })).body;
    expect((await owner.post(`/faults/${other.id}/assign`, { userId: s.tech.id })).status).toBe(201);
    const arrive = await s.tech.client.post('/faults/arrive', { code: s.e2.code, method: 'QR', location: HERE, faultId: other.id });
    expect(arrive.status).toBe(201);
    // Parça bekleyen arıza ustada kalır, sahadan ayrılmış görünür; işlem geçmişinde otomatik ayrılış.
    const waiting = (await owner.get(`/faults/${f.id}`)).body;
    expect(waiting).toMatchObject({ status: 'ASSIGNED', assignee: { id: s.tech.id }, awaitingParts: true });
    expect(waiting.leftSiteAt).toBeTruthy();
    const mine = (await s.tech.client.get('/faults/mine')).body;
    expect(mine.active.id).toBe(other.id);
    const audit = await sql(`SELECT after FROM audit_log WHERE action = 'fault.leave_site' AND entity_id = $1`, [f.id]);
    expect(audit[0].after).toMatchObject({ auto: true });
  });

  it('saha 19.12 (hata 14): parça beklemeyen sahadaki arızada yeni varış reddedilir; hata hangi arıza olduğunu söyler', async () => {
    const s = await setup();
    const f = await onSite(s);
    const other = (await owner.post('/faults', { elevatorId: s.e2.id, description: 'Gürültü' })).body;
    await owner.post(`/faults/${other.id}/assign`, { userId: s.tech.id });
    const r = await s.tech.client.post('/faults/arrive', { code: s.e2.code, method: 'QR', location: HERE, faultId: other.id });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: 'ANOTHER_FAULT_IN_PROGRESS', meta: { number: f.number, faultId: f.id } });
    expect((await owner.get(`/faults/${f.id}`)).body.status).toBe('IN_PROGRESS');
  });

  it('tur 6: telefon paketinde arızanın bildireni ve parça talepleri var (durum, kalemler); fiyat ve talep notu yok', async () => {
    const s = await setup();
    const f = (
      await owner.post('/faults', {
        elevatorId: s.e.id,
        description: 'Kapı kapanmıyor',
        assigneeId: s.tech.id,
        reporterName: 'Kemal Öztürk',
        reporterPhone: '0532 410 30 01',
      })
    ).body;
    expect(
      (await s.tech.client.post('/faults/arrive', { code: s.e.code, method: 'QR', location: HERE, faultId: f.id })).status,
    ).toBe(201);
    const req = await requestParts(s.tech.client, f.id, {
      note: 'gizli kalsın',
      lines: [
        { materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 },
        { name: 'Kabin fan rölesi', quantity: 2 },
      ],
    });
    expect(req.status).toBe(201);

    const pkg = await s.tech.client.get('/field/sync');
    expect(pkg.status).toBe(200);
    const pf = pkg.body.faults.find((x: { id: string }) => x.id === f.id);
    expect(pf).toMatchObject({ reporterName: 'Kemal Öztürk', reporterPhone: '+905324103001' });
    expect(pf.partRequests).toEqual([
      {
        id: req.body.id,
        status: 'AWAITING_PRICE',
        requestedAt: expect.any(String),
        requestedByMe: true,
        lines: [
          { name: 'Kapı dedektörü', quantity: 1, unit: 'PIECE' },
          { name: 'Kabin fan rölesi', quantity: 2, unit: null },
        ],
      },
    ]);
    expect(findForbiddenKey(pkg.body)).toBeNull();
    expect(hasKey(pkg.body, PRICE_KEYS)).toBeNull();
    expect(JSON.stringify(pkg.body)).not.toContain('gizli kalsın');
  });

  it('K14: portalda yönetici ve görevli "Parça onayı bekleniyor" görür; sakin yalnızca arızalı; maliyet/iç not yok', async () => {
    const s = await setup();
    const manager = await portalUser(s.b.id, 'building_manager', '0532 700 00 04');
    const staff = await portalUser(s.b.id, 'building_staff', '0532 700 00 05');
    const resident = await portalUser(s.b.id, 'resident', '0532 700 00 06');
    const f = await onSite(s);
    await requestParts(s.tech.client, f.id, {
      note: 'iç not: dedektör yanmış',
      lines: [{ materialId: s.detector.id, name: 'Kapı dedektörü', quantity: 1 }],
    });

    for (const c of [manager, staff]) {
      const el = (await c.get(`/portal/elevators/${s.e.id}`)).body;
      expect(el.awaitingParts).toBe(true);
      expect(el.faults[0]).toMatchObject({ id: f.id, awaitingParts: true });
      const home = (await c.get('/portal/home')).body;
      const he = home.buildings[0].elevators.find((x: { id: string }) => x.id === s.e.id);
      expect(he).toMatchObject({ awaitingParts: true, openFaults: [{ id: f.id, awaitingParts: true }] });
      expect(hasKey(el, [...COST_KEYS, 'partRequests', 'note'])).toBeNull();
    }
    const rel = (await resident.get(`/portal/elevators/${s.e.id}`)).body;
    expect(rel).not.toHaveProperty('awaitingParts');
    expect(rel.faults[0]).not.toHaveProperty('awaitingParts');
    const rhome = (await resident.get('/portal/home')).body.buildings[0].elevators.find(
      (x: { id: string }) => x.id === s.e.id,
    );
    expect(rhome).not.toHaveProperty('awaitingParts');
    expect(rhome.openFaults[0]).toMatchObject({ id: f.id });
    expect(rhome.openFaults[0]).not.toHaveProperty('awaitingParts');
    // Görevli ve sakin teklif göremez.
    expect((await staff.get('/portal/quotes')).status).toBe(403);
    expect((await resident.get('/portal/quotes')).status).toBe(403);
  });

  it('arıza iptal edilince açık talep ve teklifi iptal olur; parça talebi olan arızada varış geri alınamaz; kapanıştan sonra gelen talep "geç gelen"', async () => {
    const s = await setup();
    const f = await onSite(s);
    const r = (await requestParts(s.tech.client, f.id, { lines: [{ name: 'Röle', quantity: 1 }] })).body;
    const q = (await owner.post(`/fault-part-requests/${r.id}/quote`)).body;
    expect((await s.tech.client.post(`/faults/${f.id}/undo-arrive`)).body.code).toBe(
      'FAULT_HAS_PART_REQUEST',
    );
    await owner.post(`/faults/${f.id}/cancel`, { reason: 'Mükerrer kayıt' });
    expect((await owner.get(`/fault-part-requests/${r.id}`)).body).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'FAULT_CANCELLED',
    });
    expect((await owner.get(`/quotes/${q.id}`)).body.status).toBe('CANCELLED');

    const f2 = await onSite(s);
    expect((await complete(s.tech.client, f2.id, {})).status).toBe(201);
    const late = await requestParts(s.tech.client, f2.id, { lines: [{ name: 'Röle', quantity: 1 }] });
    expect(late.status).toBe(201);
    expect(late.body).toMatchObject({ late: true, status: 'AWAITING_PRICE' });
    expect((await owner.get(`/fault-part-requests/${late.body.id}`)).body.warnings).toContain('LATE_REQUEST');
    // Teknisyenin talep satırları değiştirilemez.
    await expect(sql(`UPDATE fault_part_request_line SET quantity = 5`)).rejects.toThrow(
      /PART_REQUEST_IMMUTABLE/,
    );
    await expect(sql(`UPDATE fault_part_request SET note = 'x'`)).rejects.toThrow(/PART_REQUEST_IMMUTABLE/);
    await expect(sql(`DELETE FROM fault_part_request`)).rejects.toThrow(/PART_REQUEST_IMMUTABLE/);
  });
});
