import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addMonths, faultStatsRange } from '@artlift/shared';
import { createStaff, loginAs, OTHER_OWNER, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Ek istekler 1 — B.2 "En çok arıza yapan asansörler". Kabul kriterleri docs/01-gereksinimler.md (1–7).
 * Arızaların açılış zamanı bugünden gün sayısıyla geriye alınır (dönem sınırlarından uzak): Türkiye saatine bağlı değil.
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

async function sql(text: string, params: unknown[] = []) {
  const db = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}

async function building(name: string, region?: string) {
  const c = (await owner.post('/customers', { name: `${name} Yönetimi` })).body;
  return {
    c,
    b: (await owner.post('/buildings', { customerId: c.id, name, ...(region ? { region } : {}) })).body,
  };
}
async function elevator(buildingId: string, name: string) {
  return (await owner.post('/elevators', { buildingId, name })).body as {
    id: string;
    code: string;
    name: string;
  };
}

/** n arıza açar; `daysAgo` gün önce açılmış sayılır; isteğe bağlı durum/sebep/mahsur. */
async function faults(
  elevatorId: string,
  n: number,
  opts: { daysAgo?: number; status?: 'RESOLVED' | 'CANCELLED'; cause?: string; trapped?: boolean } = {},
) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = await owner.post('/faults', {
      elevatorId,
      description: 'Arıza kaydı',
      trapped: opts.trapped ?? false,
      notWorking: false,
    });
    expect(r.status).toBe(201);
    ids.push(r.body.id);
  }
  await sql(
    `UPDATE fault SET created_at = now() - make_interval(days => $2::int) - make_interval(mins => $3::int),
       status = COALESCE($4::"FaultStatus", status), cause = COALESCE($5, cause)
     WHERE id = ANY($1::uuid[])`,
    [ids, opts.daysAgo ?? 5, 0, opts.status ?? null, opts.cause ?? null],
  );
  return ids;
}

describe('En çok arıza yapan asansörler', () => {
  it('K1+K2: iptaller sayılmaz; kullanıcı hatası toplama girmez, ayrı sütunda; sıra toplam, sonra mahsur, sonra son arıza', async () => {
    const { b } = await building('Gül Apt.');
    const A = await elevator(b.id, 'A asansörü');
    const B = await elevator(b.id, 'B asansörü');
    const C = await elevator(b.id, 'C asansörü');
    const D = await elevator(b.id, 'D asansörü');
    await faults(A.id, 6, { daysAgo: 10 });
    await faults(A.id, 1, { daysAgo: 9, status: 'CANCELLED' });
    await faults(B.id, 3, { daysAgo: 20, status: 'RESOLVED', cause: 'ORDINARY' });
    await faults(B.id, 1, { daysAgo: 21, status: 'RESOLVED', cause: 'EXTRAORDINARY', trapped: true });
    await faults(C.id, 2, { daysAgo: 30 });
    await faults(C.id, 3, { daysAgo: 31, status: 'RESOLVED', cause: 'USER_ERROR' });
    // D: C ile eşit (2) ama mahsurlu → C'nin üstünde.
    await faults(D.id, 2, { daysAgo: 40, trapped: true });
    // Dönem dışı (4 ay önce) sayılmaz.
    await faults(B.id, 5, { daysAgo: 125, status: 'RESOLVED', cause: 'ORDINARY' });

    const top = await owner.get('/faults/stats/top');
    expect(top.status).toBe(200);
    expect(top.body.period.key).toBe('3m');
    expect(
      top.body.items.map((x: { elevator: { id: string }; total: number }) => [x.elevator.id, x.total]),
    ).toEqual([
      [A.id, 6],
      [B.id, 4],
      [D.id, 2],
      [C.id, 2],
    ]);
    expect(top.body.items[0]).toMatchObject({ rank: 1, building: { name: 'Gül Apt.' }, trapped: 0, open: 6 });
    expect(top.body.items[1]).toMatchObject({ trapped: 1, open: 0 });

    const all = await owner.get('/faults/stats/elevators');
    const c = all.body.items.find((x: { elevator: { id: string } }) => x.elevator.id === C.id);
    expect(c).toMatchObject({ total: 2, userError: 3, ordinary: 0, open: 2 });
    const bRow = all.body.items.find((x: { elevator: { id: string } }) => x.elevator.id === B.id);
    expect(bRow).toMatchObject({ total: 4, trapped: 1, ordinary: 3, extraordinary: 1, userError: 0 });
    expect(all.body.totals).toMatchObject({ total: 14, userError: 3, trapped: 3 });
  });

  it('K3: 12 asansör arıza yaptıysa kartta ilk 5; "Tümünü göster" tüm asansörleri (arızasızlar en sonda) listeler; sayfalama ve "0 olanları gizle"', async () => {
    const { b } = await building('Çam Sitesi');
    const els = [];
    for (let i = 0; i < 13; i++) els.push(await elevator(b.id, `Asansör ${String(i + 1).padStart(2, '0')}`));
    for (let i = 0; i < 12; i++) await faults(els[i]!.id, 12 - i, { daysAgo: 3 });

    const top = (await owner.get('/faults/stats/top')).body;
    expect(top.items).toHaveLength(5);
    expect(top.elevatorCount).toBe(12);
    expect(top.items.map((x: { total: number }) => x.total)).toEqual([12, 11, 10, 9, 8]);

    const all = (await owner.get('/faults/stats/elevators')).body;
    expect(all.count).toBe(13);
    expect(all.items.at(-1)).toMatchObject({ elevator: { id: els[12]!.id }, total: 0, rank: 13 });
    expect((await owner.get('/faults/stats/elevators?hideZero=true')).body.count).toBe(12);
    const page2 = (await owner.get('/faults/stats/elevators?offset=5&limit=5')).body;
    expect(page2.items.map((x: { rank: number; total: number }) => [x.rank, x.total])).toEqual([
      [6, 7],
      [7, 6],
      [8, 5],
      [9, 4],
      [10, 3],
    ]);
    // Sütun başlığına göre sıralama (artan).
    expect((await owner.get('/faults/stats/elevators?sort=total&dir=asc')).body.items[0].total).toBe(0);
  });

  it('K4: 12 ay + bölge süzgeci yalnız o bölgenin asansörlerini 12 aylık sayılarla listeler; diğer süzgeçler', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const n = await building('Nilüfer Apt.', 'Nilüfer');
    const o = await building('Osmangazi Apt.', 'Osmangazi');
    const ne = await elevator(n.b.id, 'N1');
    const oe = await elevator(o.b.id, 'O1');
    await owner.patch(`/elevators/${ne.id}`, {
      version: (ne as { version?: number }).version ?? 1,
      maintenanceTechnicianId: tech.id,
    });
    await faults(ne.id, 2, { daysAgo: 10 });
    await faults(ne.id, 3, { daysAgo: 200, trapped: true });
    await faults(oe.id, 4, { daysAgo: 10 });

    const r = (await owner.get('/faults/stats/elevators?period=12m&region=Nil%C3%BCfer')).body;
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({
      elevator: { id: ne.id },
      region: 'Nilüfer',
      total: 5,
      trapped: 3,
      customer: { id: n.c.id },
    });
    expect((await owner.get('/faults/stats/elevators?region=Nil%C3%BCfer')).body.items[0].total).toBe(2);
    expect(
      (await owner.get(`/faults/stats/elevators?period=12m&customerId=${o.c.id}`)).body.items.map(
        (x: { elevator: { id: string } }) => x.elevator.id,
      ),
    ).toEqual([oe.id]);
    expect(
      (await owner.get('/faults/stats/elevators?period=12m&trappedOnly=true')).body.items.map(
        (x: { elevator: { id: string } }) => x.elevator.id,
      ),
    ).toEqual([ne.id]);
    const byTech = (await owner.get(`/faults/stats/elevators?technicianId=${tech.id}`)).body.items;
    expect(byTech.map((x: { elevator: { id: string } }) => x.elevator.id)).toEqual([ne.id]);

    // Tarih aralığı: özel dönem; ters aralık reddedilir.
    const today = (await owner.get('/faults/stats/top')).body.period.to as string;
    const from = addMonths(today, -8);
    const custom = (
      await owner.get(`/faults/stats/elevators?period=custom&from=${from}&to=${today}&region=Nil%C3%BCfer`)
    ).body;
    expect(custom.items[0].total).toBe(5);
    expect((await owner.get(`/faults/stats/elevators?period=custom&from=${today}&to=${from}`)).status).toBe(
      422,
    );
    expect((await owner.get('/faults/stats/elevators?period=custom')).status).toBe(422);

    // Arşivdeki asansör varsayılan olarak yok; süzgeçle gelir.
    expect((await owner.post(`/elevators/${oe.id}/archive`)).status).toBeLessThan(300);
    const ids = (q: string) =>
      owner
        .get(`/faults/stats/elevators${q}`)
        .then((x) => x.body.items.map((i: { elevator: { id: string } }) => i.elevator.id));
    expect(await ids('')).not.toContain(oe.id);
    expect(await ids('?includeArchived=true')).toContain(oe.id);
  });

  it('K5: satırdan açılan arıza listesindeki sayı satırdaki toplamla aynı; arıza listesinde tarih aralığı ve sebep süzgeci', async () => {
    const { b } = await building('Gül Apt.');
    const A = await elevator(b.id, 'A asansörü');
    await faults(A.id, 3, { daysAgo: 10 });
    await faults(A.id, 2, { daysAgo: 12, status: 'RESOLVED', cause: 'ORDINARY' });
    await faults(A.id, 1, { daysAgo: 12, status: 'RESOLVED', cause: 'USER_ERROR' });
    await faults(A.id, 1, { daysAgo: 11, status: 'CANCELLED' });
    await faults(A.id, 2, { daysAgo: 150 });
    const row = (await owner.get('/faults/stats/elevators')).body;
    const total = row.items[0].total;
    expect(total).toBe(5);
    const { from, to } = row.period;
    const list = (
      await owner.get(`/faults?tab=all&elevatorId=${A.id}&from=${from}&to=${to}&counted=true&limit=200`)
    ).body.items;
    expect(list).toHaveLength(total);
    // Tarih aralığı ve sebep süzgeci
    expect(
      (await owner.get(`/faults?tab=all&elevatorId=${A.id}&from=${from}&to=${to}`)).body.items,
    ).toHaveLength(7);
    expect((await owner.get(`/faults?tab=all&elevatorId=${A.id}&cause=USER_ERROR`)).body.items).toHaveLength(
      1,
    );
    expect((await owner.get(`/faults?tab=all&elevatorId=${A.id}&cause=ORDINARY`)).body.items).toHaveLength(2);
    expect((await owner.get(`/faults?tab=open&elevatorId=${A.id}&cause=NONE`)).body.items).toHaveLength(5);
    expect((await owner.get(`/faults?tab=all&from=2026-13-01`)).status).toBe(422);
  });

  it('K6: "Binaya göre topla": 2 asansörlü binada iki asansörün toplamı ve "2 asansör"', async () => {
    const g = await building('Gül Apt.');
    const c = await building('Çam Apt.');
    const a1 = await elevator(g.b.id, 'A');
    const a2 = await elevator(g.b.id, 'B');
    const c1 = await elevator(c.b.id, 'Tek');
    await faults(a1.id, 3, { daysAgo: 5 });
    await faults(a2.id, 2, { daysAgo: 5, trapped: true });
    await faults(c1.id, 4, { daysAgo: 5 });
    const r = (await owner.get('/faults/stats/elevators?groupBy=building')).body;
    expect(r.groupBy).toBe('building');
    expect(r.items).toEqual([
      expect.objectContaining({
        rank: 1,
        building: { id: g.b.id, name: 'Gül Apt.' },
        elevatorCount: 2,
        total: 5,
        trapped: 2,
      }),
      expect.objectContaining({
        rank: 2,
        building: { id: c.b.id, name: 'Çam Apt.' },
        elevatorCount: 1,
        total: 4,
      }),
    ]);
    expect(
      (await owner.get('/faults/stats/elevators?groupBy=building&sort=building&dir=asc')).body.items[0]
        .building.name,
    ).toBe('Çam Apt.');
  });

  it('K7: teknisyen kartı ve sayfayı göremez (403); boş dönemde liste boş; başka firmanın arızaları sayılmaz', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    expect((await tech.client.get('/faults/stats/top')).status).toBe(403);
    expect((await tech.client.get('/faults/stats/elevators')).status).toBe(403);
    const { b } = await building('Gül Apt.');
    const A = await elevator(b.id, 'A');
    expect((await owner.get('/faults/stats/top')).body.items).toEqual([]);
    await faults(A.id, 2);
    const other = await loginAs(app, OTHER_OWNER.phone, OTHER_OWNER.password, 'baska');
    expect((await other.get('/faults/stats/top')).body.items).toEqual([]);
    expect((await other.get('/faults/stats/elevators')).body.count).toBe(0);
  });
});

describe('Dönem hesabı (birim)', () => {
  it('son 1/3/12 ay, bu yıl ve ay sonu kırpma', () => {
    expect(faultStatsRange('3m', '2026-12-17')).toEqual({ from: '2026-09-18', to: '2026-12-17' });
    expect(faultStatsRange('1m', '2026-03-31')).toEqual({ from: '2026-03-01', to: '2026-03-31' });
    expect(faultStatsRange('12m', '2026-12-17')).toEqual({ from: '2025-12-18', to: '2026-12-17' });
    expect(faultStatsRange('ytd', '2026-12-17')).toEqual({ from: '2026-01-01', to: '2026-12-17' });
    expect(faultStatsRange('custom', '2026-12-17', '2026-01-05', '2026-02-01')).toEqual({
      from: '2026-01-05',
      to: '2026-02-01',
    });
    expect(addMonths('2026-05-31', -3)).toBe('2026-02-28');
    expect(addMonths('2024-05-31', -3)).toBe('2024-02-29');
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
  });
});
