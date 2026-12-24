import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { istanbulDate } from '@artlift/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Ar-Ge tur 9: patronun ay özeti — sayılar, ay sınırı (İstanbul saati), yetki ve firma ayrımı. */
let app: INestApplication;
let owner: Client;
let tenantId: string;
let otherTenantId: string;
let ownerId: string;

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows as T[];
  } finally {
    await db.end();
  }
}

beforeAll(async () => {
  app = await startApp();
});
beforeEach(async () => {
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  tenantId = (await sql<{ id: string }>(`SELECT id FROM tenant WHERE slug = 'artlift'`))[0]!.id;
  otherTenantId = (await sql<{ id: string }>(`SELECT id FROM tenant WHERE slug = 'baska'`))[0]!.id;
  ownerId = (await sql<{ id: string }>(`SELECT id FROM app_user WHERE phone = $1 AND tenant_id = $2`, [OWNER.phone, tenantId]))[0]!.id;
});
afterAll(async () => {
  await app.close();
});

let seq = 0;
async function entry(tenant: string, customerId: string, net: number, date: string) {
  const vat = Math.round(net * 0.2 * 100) / 100;
  await sql(
    `INSERT INTO account_entry (id, tenant_id, number, customer_id, entry_date, due_date, kind, direction, net_amount, vat_amount, total_amount)
     VALUES (gen_random_uuid(), $1, $2, $3, $4::date, $4::date, 'MANUAL_DEBIT', 'DEBIT', $5::numeric, $6::numeric, $5::numeric + $6::numeric)`,
    [tenant, `T9-${++seq}`, customerId, date, net, vat],
  );
}
async function expense(o: { amount: number; spentOn: string; status?: string; refType?: string }) {
  await sql(
    `INSERT INTO expense (updated_at, id, tenant_id, number, user_id, spent_on, category, amount, payment_source, status, created_by_id, ref_type, ref_id)
     VALUES (now(), gen_random_uuid(), $1, $2, $3, $4::date, 'FUEL', $5::numeric, 'OWN', $6::"ExpenseStatus", $3, $7, CASE WHEN $7::text IS NULL THEN NULL ELSE gen_random_uuid() END)`,
    [tenantId, `MSR-T9-${++seq}`, ownerId, o.spentOn, o.amount, o.status ?? 'APPROVED', o.refType ?? null],
  );
}
async function fault(elevatorId: string, set: string) {
  const f = (await owner.post('/faults', { elevatorId, description: 'Test arızası' })).body as { id: string };
  await sql(`UPDATE fault SET ${set} WHERE id = $1`, [f.id]);
  return f.id;
}

async function seedMonth() {
  const c = (await owner.post('/customers', { name: 'TEST Ay Sitesi' })).body;
  const b = (await owner.post('/buildings', { customerId: c.id, name: 'A Blok' })).body;
  const e1 = (await owner.post('/elevators', { buildingId: b.id, name: 'Yolcu 1' })).body;
  const e2 = (await owner.post('/elevators', { buildingId: b.id, name: 'Yolcu 2' })).body;

  // Bakım: Ekim'de e1 Kasım'da yapıldı (ekim için gecikmiş); Kasım'da e1 yapıldı, e2 yapılmadı.
  const m = (el: string, period: string, status: string, completedAt: string | null) =>
    sql(`INSERT INTO maintenance (updated_at, id, tenant_id, elevator_id, period, status, completed_at) VALUES (now(), gen_random_uuid(), $1, $2, $3::date, $4::"MaintenanceStatus", $5::timestamptz)`, [
      tenantId,
      el,
      period,
      status,
      completedAt,
    ]);
  await m(e1.id, '2026-10-01', 'COMPLETED', '2026-11-03T09:00:00Z');
  await m(e1.id, '2026-11-01', 'COMPLETED', '2026-11-15T09:00:00Z');
  await m(e2.id, '2026-11-01', 'PLANNED', null);

  // Arıza. Ay sınırı İstanbul saatiyle: 01.11 00:30 (+03) = 31.10 21:30 UTC → Kasım; 30.11 23:50 UTC = 01.12 02:50 → Aralık.
  await fault(e1.id, `status = 'RESOLVED', created_at = '2026-10-31T21:30:00Z', assigned_at = '2026-10-31T21:30:00Z', assign_method = 'ASSIGN', arrived_at = '2026-10-31T22:00:00Z', resolved_at = '2026-11-02T08:00:00Z'`);
  await fault(e1.id, `created_at = '2026-11-30T23:50:00Z'`);
  // Mahsur, 60 dk'da varıldı (hedef 30 dk → hedefi aştı), Aralık'ta kapandı → Kasım sonunda açık.
  await fault(e2.id, `status = 'RESOLVED', trapped = true, created_at = '2026-11-10T09:00:00Z', assigned_at = '2026-11-10T09:00:00Z', assign_method = 'ASSIGN', arrived_at = '2026-11-10T10:00:00Z', resolved_at = '2026-12-05T08:00:00Z'`);
  // Kasım'da açılıp iptal edilen ve silinen arıza sayılmaz.
  await fault(e2.id, `status = 'CANCELLED', created_at = '2026-11-11T09:00:00Z', cancelled_at = '2026-11-11T10:00:00Z'`);
  await fault(e2.id, `created_at = '2026-11-12T09:00:00Z', deleted_at = now()`);
  // Ekim: bir arıza açıldı ve kapandı.
  await fault(e1.id, `status = 'RESOLVED', created_at = '2026-10-15T09:00:00Z', assigned_at = '2026-10-15T10:00:00Z', assign_method = 'ASSIGN', arrived_at = '2026-10-15T10:30:00Z', resolved_at = '2026-10-15T12:00:00Z'`);

  // Para: ciro (KDV hariç) Kasım 1000 (+%20 KDV = 1200), Ekim 500; tahsilat Kasım 600.
  await entry(tenantId, c.id, 1000, '2026-11-05');
  await entry(tenantId, c.id, 500, '2026-10-05');
  const pay = await owner.post('/payments', { customerId: c.id, amount: '600', method: 'CASH', payerName: 'Ceren', paidOn: '2026-11-20' });
  expect(pay.status).toBe(201);
  await sql(`UPDATE payment SET paid_on = '2026-11-20' WHERE id = $1`, [pay.body.id]);

  // Harcama: Kasım onaylı 300 (işe bağlı değil) + 200 (iş emrine bağlı); bekleyen 999 sayılmaz; Ekim 100.
  await expense({ amount: 300, spentOn: '2026-11-07' });
  await expense({ amount: 200, spentOn: '2026-11-08', refType: 'WORK_ORDER' });
  await expense({ amount: 999, spentOn: '2026-11-09', status: 'SUBMITTED' });
  await expense({ amount: 100, spentOn: '2026-10-07' });
  await sql(
    `INSERT INTO advance (updated_at, id, tenant_id, number, user_id, amount, status, requested_by_id, paid_on) VALUES (now(), gen_random_uuid(), $1, 'AVS-T9-1', $2, 400, 'PAID', $2, '2026-11-12')`,
    [tenantId, ownerId],
  );

  // Sözleşme: e1 1500 TL, 15.11'den 1800 TL; e2 1000 TL, 10.11'de sözleşmeden çıkarıldı.
  const [k] = await sql<{ id: string }>(
    `INSERT INTO contract (updated_at, id, tenant_id, number, customer_id, status, start_date, end_date) VALUES (now(), gen_random_uuid(), $1, 'SZL-T9-1', $2, 'ACTIVE', '2026-01-01', '2026-12-31') RETURNING id`,
    [tenantId, c.id],
  );
  const ce = async (el: string, active: boolean, removedOn: string | null) =>
    (
      await sql<{ id: string }>(
        `INSERT INTO contract_elevator (id, tenant_id, contract_id, elevator_id, active, removed_on) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5::date) RETURNING id`,
        [tenantId, k!.id, el, active, removedOn],
      )
    )[0]!.id;
  const price = (id: string, from: string, amount: number) =>
    sql(`INSERT INTO contract_price (id, tenant_id, contract_elevator_id, valid_from, monthly_price) VALUES (gen_random_uuid(), $1, $2, $3::date, $4::numeric)`, [tenantId, id, from, amount]);
  const ce1 = await ce(e1.id, true, null);
  await price(ce1, '2026-01-01', 1500);
  await price(ce1, '2026-11-15', 1800);
  const ce2 = await ce(e2.id, false, '2026-11-10');
  await price(ce2, '2026-01-01', 1000);
  return { c };
}

describe('ay özeti', () => {
  it('geçmiş ay: iş ve para sayıları, ay sınırı İstanbul saatiyle, geçen ayla kıyas', async () => {
    await seedMonth();
    const r = await owner.get('/reports/month-overview?month=2026-11');
    expect(r.status).toBe(200);
    const d = r.body;
    expect(d).toMatchObject({ month: '2026-11', previousMonth: '2026-10', current: false, period: { from: '2026-11-01', to: '2026-11-30' } });
    expect(d.work.maintenance).toEqual({
      planned: { value: 2, previous: 1, change: 100 },
      completed: { value: 1, previous: 1, change: 0 },
      overdue: { value: 1, previous: 1, change: 0 },
      skipped: { value: 0, previous: 0, change: null },
    });
    expect(d.work.faults).toMatchObject({
      opened: { value: 2, previous: 1 },
      closed: { value: 1, previous: 1 },
      open: { value: 1, previous: 0 },
      trapped: { value: 1, previous: 0 },
      avgArrivalMinutes: { value: 45, previous: 30, change: 50 },
      overTarget: { value: 1, previous: 0 },
      arrivalCount: 2,
    });
    // Bekleyen onay anlık sayıdır: geçmiş ayda yok.
    expect(d.work.approvals).toBeNull();
    expect(d.money.expectedMonthly).toEqual({ value: '1800.00', previous: '2500.00', change: -28, elevators: 1 });
    expect(d.money.revenue).toEqual({ value: '1000.00', previous: '500.00', change: 100 });
    expect(d.money.payments).toMatchObject({ value: '600.00', previous: '0.00', count: 1 });
    expect(d.money.collectionRate).toEqual({ value: 50, previous: 0, change: null });
    expect(d.money.staffExpense).toMatchObject({ value: '500.00', previous: '100.00', count: 2 });
    expect(d.money.advancesPaid).toMatchObject({ value: '400.00', previous: '0.00', count: 1 });
    expect(d.money.profit).toMatchObject({
      revenue: '1000.00',
      materialCost: { value: '0.00', previous: '0.00' },
      otherExpense: '300.00',
      realProfit: { value: '700.00', previous: '400.00', change: 75 },
      laborIncluded: false,
    });

    // Aralık: 30.11 23:50 UTC'de açılan arıza Aralık'a düşer.
    const dec = (await owner.get('/reports/month-overview?month=2026-12')).body;
    expect(dec.work.faults.opened.value).toBe(1);
    // Gelecek ay istenirse içinde bulunulan aya döner; bozuk ay 422.
    expect((await owner.get('/reports/month-overview?month=2999-01')).body.month).toBe(istanbulDate().slice(0, 7));
    expect((await owner.get('/reports/month-overview?month=2026-13')).status).toBe(422);
  });

  it('içinde bulunulan ay: varsayılan ay, bekleyen onay Onaylar kutusuyla aynı kaynaktan', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '+905330000001');
    const techId = (await sql<{ id: string }>(`SELECT id FROM app_user WHERE phone = '+905330000001'`))[0]!.id;
    await sql(
      `INSERT INTO expense (updated_at, id, tenant_id, number, user_id, spent_on, category, amount, payment_source, status, created_by_id)
       VALUES (now(), gen_random_uuid(), $1, 'MSR-T9-X', $2, CURRENT_DATE, 'FUEL', 50, 'OWN', 'SUBMITTED', $2)`,
      [tenantId, techId],
    );
    const d = (await owner.get('/reports/month-overview')).body;
    expect(d.month).toBe(istanbulDate().slice(0, 7));
    expect(d.current).toBe(true);
    const inbox = (await owner.get('/staff/approvals')).body;
    const staffCount = inbox.leaves.length + inbox.advances.length + inbox.expenses.length + inbox.estimatedCheckOuts.length;
    expect(staffCount).toBe(1);
    expect(d.work.approvals).toBe(staffCount);
    expect(tech.id).toBe(techId);
  });

  it('yetki: teknisyen ve ofis göremez; kâr izni olmayan yönetici kâr satırını görmez; PDF iç belge', async () => {
    await seedMonth();
    const tech = await createStaff(app, owner, 'Teknisyen', '+905330000002');
    expect((await tech.client.get('/reports/month-overview')).status).toBe(403);
    expect((await tech.client.get('/reports/month-overview/pdf')).status).toBe(403);
    const office = await createStaff(app, owner, 'Ofis Personeli', '+905330000003');
    expect((await office.client.get('/reports/month-overview?month=2026-11')).status).toBe(403);
    expect((await office.client.get('/reports/month-overview/pdf?month=2026-11')).status).toBe(403);
    const cat = (await office.client.get('/reports/catalog')).body;
    expect(cat.groups.find((g: { key: string }) => g.key === 'dashboard').items.map((i: { key: string }) => i.key)).toEqual(['daySummary']);

    // Panel izni var, kârlılık ve harcama onayı yok: kâr ve harcama satırı gelmez, ciro/tahsilat gelir.
    const role = await owner.post('/roles', {
      name: 'Müdür (kârsız)',
      side: 'COMPANY',
      permissions: ['report.read', 'report.dashboard', 'account.read', 'payment.read', 'fault.read', 'maintenance.read', 'contract.read', 'stock.view_cost', 'workorder.view_cost'],
    });
    expect(role.status).toBe(201);
    const u = await owner.post('/users', { firstName: 'Mehmet', lastName: 'Müdür', phone: '+905330000004', roleAssignments: [{ roleId: role.body.id }] });
    expect(u.status).toBe(201);
    const mgr = await loginAs(app, '+905330000004', u.body.tempPassword);
    const m = await mgr.get('/reports/month-overview?month=2026-11');
    expect(m.status).toBe(200);
    expect(m.body.money.profit).toBeNull();
    expect(m.body.money.staffExpense).toBeNull();
    expect(m.body.money.advancesPaid).toBeNull();
    expect(m.body.money.revenue.value).toBe('1000.00');
    expect(m.body.work.faults.opened.value).toBe(2);
    expect(JSON.stringify(m.body)).not.toMatch(/realProfit|materialCost/);

    const ownerCat = (await owner.get('/reports/catalog')).body;
    expect(ownerCat.groups.find((g: { key: string }) => g.key === 'dashboard').items.map((i: { key: string }) => i.key)).toContain('monthOverview');

    const pdf = await owner.agent
      .get('/api/v1/reports/month-overview/pdf?month=2026-11')
      .set({ 'x-tenant': owner.tenant, 'x-requested-with': 'artlift' })
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (x: Buffer) => chunks.push(x));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const [log] = await sql<{ after: { report: string; hasCost: boolean } }>(
      `SELECT after FROM audit_log WHERE action = 'report.pdf' AND entity_id = 'month-overview' AND tenant_id = $1`,
      [tenantId],
    );
    expect(log!.after).toMatchObject({ report: 'month-overview', hasCost: true });
  });

  it('başka firmanın verisi karışmaz', async () => {
    await seedMonth();
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    const oc = (await other.post('/customers', { name: 'Başka Site' })).body;
    await entry(otherTenantId, oc.id, 7777, '2026-11-05');
    const op = await other.post('/payments', { customerId: oc.id, amount: '333', method: 'CASH', payerName: 'Zeki', paidOn: '2026-11-21' });
    expect(op.status).toBe(201);
    await sql(`UPDATE payment SET paid_on = '2026-11-21' WHERE id = $1`, [op.body.id]);

    const mine = (await owner.get('/reports/month-overview?month=2026-11')).body;
    expect(mine.money.revenue.value).toBe('1000.00');
    expect(mine.money.payments.value).toBe('600.00');
    expect(mine.money.expectedMonthly.value).toBe('1800.00');
    const theirs = (await other.get('/reports/month-overview?month=2026-11')).body;
    expect(theirs.money.revenue.value).toBe('7777.00');
    expect(theirs.money.payments.value).toBe('333.00');
    expect(theirs.money.expectedMonthly.value).toBe('0.00');
    expect(theirs.money.staffExpense.value).toBe('0.00');
    expect(theirs.work.faults.opened.value).toBe(0);
    expect(theirs.work.maintenance.planned.value).toBe(0);
  });
});
