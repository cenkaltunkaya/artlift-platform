import { Injectable } from '@nestjs/common';
import {
  CLEANUP_LIST_LIMIT,
  isFakePhone,
  maskPhone,
  matchTestText,
  TEST_WORDS,
  type CleanupField,
  type CleanupReason,
  type DataCleanupScan,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import type { AuthContext } from '../common/request.js';
import { balancesOf } from '../account/ledger.js';

/** Metin alanlarına bakıp nedenleri toplar (alan başına en çok bir neden). */
function textReasons(fields: [CleanupField, string | null | undefined][]): CleanupReason[] {
  const out: CleanupReason[] = [];
  for (const [field, value] of fields) {
    const m = matchTestText(value);
    if (m) out.push({ code: m.at === 'start' ? 'TEXT_START' : 'TEXT_WORD', field, word: m.word });
  }
  return out;
}

function phoneReason(field: CleanupField, phone: string | null | undefined): CleanupReason[] {
  return isFakePhone(phone) ? [{ code: 'FAKE_PHONE', field }] : [];
}

/** SQL ön süzgeci: sözcüklerden birini içeren (büyük/küçük harf duyarsız). Kesin karar `matchTestText` ile verilir. */
function containsAny<K extends string>(...fields: K[]) {
  return fields.flatMap((f) => TEST_WORDS.map((w) => ({ [f]: { contains: w, mode: 'insensitive' as const } }) as Record<K, { contains: string; mode: 'insensitive' }>));
}

const short = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** groupBy sonucunu anahtar → sayı haritasına çevirir. */
function countMap<T extends { _count: { _all: number } }>(rows: T[], key: (r: T) => string | null): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = key(r);
    if (k) m.set(k, (m.get(k) ?? 0) + r._count._all);
  }
  return m;
}

/**
 * Aşama 15 (gereksinimler B.5, Karar 6; mimari 15.9): test verisi tarama listesi. YALNIZ OKUR: hiçbir kayıt silinmez
 * veya değişmez. Sorgular `prisma.tx(tenantId)` içinde çalışır; RLS geçerli firmanın satırlarını gösterir.
 */
@Injectable()
export class DataCleanupService {
  constructor(private readonly prisma: PrismaService) {}

  scan(auth: AuthContext): Promise<DataCleanupScan> {
    return this.prisma.tx(auth.tenantId, (tx) => this.run(tx, auth), { timeoutMs: 60_000 });
  }

  private async run(tx: Tx, auth: AuthContext): Promise<DataCleanupScan> {
    // Ana kayıtlar (cari, bina, asansör) bağlantıları çıkarmak için az sütunla tamamen okunur.
    const [customers, buildings, elevators] = await Promise.all([
      tx.customer.findMany({ select: { id: true, name: true, code: true, phone: true, archivedAt: true }, orderBy: { name: 'asc' } }),
      tx.building.findMany({ select: { id: true, name: true, customerId: true, managerPhone: true, archivedAt: true }, orderBy: { name: 'asc' } }),
      tx.elevator.findMany({ select: { id: true, code: true, name: true, buildingId: true, archivedAt: true }, orderBy: { code: 'asc' } }),
    ]);
    const customerById = new Map(customers.map((c) => [c.id, c]));
    const buildingById = new Map(buildings.map((b) => [b.id, b]));

    // 1) Test carileri
    const customerReasons = new Map<string, CleanupReason[]>();
    for (const c of customers) {
      const r = [...textReasons([['name', c.name], ['code', c.code]]), ...phoneReason('phone', c.phone)];
      if (r.length) customerReasons.set(c.id, r);
    }
    const testCustomers = new Set(customerReasons.keys());

    // 2) Binalar: test carisinin binaları + kendisi eşleşen binalar (listede yalnız test carisine bağlı olmayanlar)
    const buildingReasons = new Map<string, CleanupReason[]>();
    const testBuildings = new Set<string>();
    for (const b of buildings) {
      const r = [...textReasons([['name', b.name]]), ...phoneReason('managerPhone', b.managerPhone)];
      if (testCustomers.has(b.customerId)) testBuildings.add(b.id);
      else if (r.length) {
        buildingReasons.set(b.id, r);
        testBuildings.add(b.id);
      }
    }

    // 3) Asansörler: test binasının asansörleri + kendisi eşleşenler
    const elevatorReasons = new Map<string, CleanupReason[]>();
    const testElevators = new Set<string>();
    for (const e of elevators) {
      if (testBuildings.has(e.buildingId)) testElevators.add(e.id);
      else {
        const r = textReasons([['name', e.name]]);
        if (r.length) {
          elevatorReasons.set(e.id, r);
          testElevators.add(e.id);
        }
      }
    }
    const elevatorBuilding = new Map(elevators.map((e) => [e.id, e.buildingId]));

    const custIds = [...testCustomers];
    const bldIds = [...testBuildings];
    const elvIds = [...testElevators];

    // 4) Bağlı kayıt sayıları
    const [faultsByElv, maintByElv, quotesByCust, quotesByBld, contractsByCust, woByCust, woByBld, payByCust, entryByCust, balances] = await Promise.all([
      tx.fault.groupBy({ by: ['elevatorId'], where: { elevatorId: { in: elvIds } }, _count: { _all: true } }),
      tx.maintenance.groupBy({ by: ['elevatorId'], where: { elevatorId: { in: elvIds } }, _count: { _all: true } }),
      tx.quote.groupBy({ by: ['customerId'], where: { customerId: { in: custIds } }, _count: { _all: true } }),
      tx.quote.groupBy({ by: ['buildingId'], where: { buildingId: { in: bldIds } }, _count: { _all: true } }),
      tx.contract.groupBy({ by: ['customerId'], where: { customerId: { in: custIds } }, _count: { _all: true } }),
      tx.workOrder.groupBy({ by: ['customerId'], where: { customerId: { in: custIds } }, _count: { _all: true } }),
      tx.workOrder.groupBy({ by: ['buildingId'], where: { buildingId: { in: bldIds } }, _count: { _all: true } }),
      tx.payment.groupBy({ by: ['customerId'], where: { customerId: { in: custIds } }, _count: { _all: true } }),
      tx.accountEntry.groupBy({ by: ['customerId'], where: { customerId: { in: custIds } }, _count: { _all: true } }),
      balancesOf(tx, custIds),
    ]);
    const faultE = countMap(faultsByElv, (r) => r.elevatorId);
    const maintE = countMap(maintByElv, (r) => r.elevatorId);
    const sumBy = (m: Map<string, number>, key: (elevatorId: string) => string | undefined) => {
      const out = new Map<string, number>();
      for (const [eid, n] of m) {
        const k = key(eid);
        if (k) out.set(k, (out.get(k) ?? 0) + n);
      }
      return out;
    };
    const custOfElevator = (eid: string) => buildingById.get(elevatorBuilding.get(eid) ?? '')?.customerId;
    const faultB = sumBy(faultE, (eid) => elevatorBuilding.get(eid));
    const maintB = sumBy(maintE, (eid) => elevatorBuilding.get(eid));
    const faultC = sumBy(faultE, custOfElevator);
    const maintC = sumBy(maintE, custOfElevator);
    const quoteC = countMap(quotesByCust, (r) => r.customerId);
    const quoteB = countMap(quotesByBld, (r) => r.buildingId);
    const contractC = countMap(contractsByCust, (r) => r.customerId);
    const woC = countMap(woByCust, (r) => r.customerId);
    const woB = countMap(woByBld, (r) => r.buildingId);
    const payC = countMap(payByCust, (r) => r.customerId);
    const entryC = countMap(entryByCust, (r) => r.customerId);
    const bldPerCust = new Map<string, number>();
    const elvPerCust = new Map<string, number>();
    const elvPerBld = new Map<string, number>();
    for (const b of buildings) bldPerCust.set(b.customerId, (bldPerCust.get(b.customerId) ?? 0) + 1);
    for (const e of elevators) {
      elvPerBld.set(e.buildingId, (elvPerBld.get(e.buildingId) ?? 0) + 1);
      const c = buildingById.get(e.buildingId)?.customerId;
      if (c) elvPerCust.set(c, (elvPerCust.get(c) ?? 0) + 1);
    }

    // 5) Kullanıcılar, malzeme, depo
    const [users, materials, depots] = await Promise.all([
      tx.user.findMany({
        select: { id: true, firstName: true, lastName: true, phone: true, status: true, archivedAt: true, roleAssignments: { select: { role: { select: { name: true } } } } },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      }),
      tx.material.findMany({ where: { OR: containsAny('name', 'code') }, select: { id: true, code: true, name: true, archivedAt: true }, orderBy: { name: 'asc' } }),
      tx.depot.findMany({ where: { OR: containsAny('name') }, select: { id: true, name: true, archivedAt: true }, orderBy: { name: 'asc' } }),
    ]);

    // 6) Test kümesine bağlı olmayan ama metni eşleşen arıza / teklif / iş emri
    const [faultCands, quoteCands, woCands] = await Promise.all([
      tx.fault.findMany({
        where: { OR: containsAny('description'), elevatorId: { notIn: elvIds } },
        select: { id: true, number: true, description: true, elevator: { select: { code: true, name: true, building: { select: { name: true } } } } },
        orderBy: { createdAt: 'desc' },
      }),
      tx.quote.findMany({
        where: { OR: containsAny('title'), customerId: { notIn: custIds } },
        select: { id: true, number: true, title: true, buildingId: true, customer: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      tx.workOrder.findMany({
        where: { OR: containsAny('title'), customerId: { notIn: custIds } },
        select: { id: true, number: true, title: true, buildingId: true, customer: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const faultRows = faultCands
      .map((f) => ({ f, reasons: textReasons([['description', f.description]]) }))
      .filter((x) => x.reasons.length)
      .map(({ f, reasons }) => ({ id: f.id, number: f.number, text: short(f.description), context: `${f.elevator.code} ${f.elevator.name} · ${f.elevator.building.name}`, reasons }));
    const docRows = (rows: { id: string; number: string; title: string; buildingId: string | null; customer: { name: string } }[]) =>
      rows
        .filter((r) => !r.buildingId || !testBuildings.has(r.buildingId))
        .map((r) => ({ r, reasons: textReasons([['title', r.title]]) }))
        .filter((x) => x.reasons.length)
        .map(({ r, reasons }) => ({ id: r.id, number: r.number, text: short(r.title), context: r.customer.name, reasons }));
    const quoteRows = docRows(quoteCands);
    const woRows = docRows(woCands);

    const userRows = users
      .map((u) => ({ u, reasons: [...textReasons([['firstName', u.firstName], ['lastName', u.lastName]]), ...phoneReason('phone', u.phone)] }))
      .filter((x) => x.reasons.length)
      .map(({ u, reasons }) => ({
        id: u.id,
        firstName: u.firstName,
        lastName: u.lastName,
        phone: maskPhone(u.phone),
        roles: [...new Set(u.roleAssignments.map((a) => a.role.name))],
        status: u.status,
        archived: !!u.archivedAt,
        self: u.id === auth.userId,
        reasons,
      }));
    const materialRows = materials
      .map((m) => ({ m, reasons: textReasons([['name', m.name], ['code', m.code]]) }))
      .filter((x) => x.reasons.length)
      .map(({ m, reasons }) => ({ id: m.id, code: m.code, name: m.name, archived: !!m.archivedAt, reasons }));
    const depotRows = depots
      .map((d) => ({ d, reasons: textReasons([['name', d.name]]) }))
      .filter((x) => x.reasons.length)
      .map(({ d, reasons }) => ({ id: d.id, name: d.name, archived: !!d.archivedAt, reasons }));

    // 7) Gerçek görünen iş kayıtları (test kümesine girmeyenler) — Karar 6 "gerçek kayıt yoksa sıfırla" için.
    const matchedFaultIds = faultRows.map((f) => f.id);
    const matchedQuoteIds = quoteRows.map((q) => q.id);
    const [realFaults, realMaint, realQuotes, realPayments] = await Promise.all([
      tx.fault.count({ where: { elevatorId: { notIn: elvIds }, id: { notIn: matchedFaultIds } } }),
      tx.maintenance.count({ where: { elevatorId: { notIn: elvIds } } }),
      tx.quote.count({
        where: { customerId: { notIn: custIds }, id: { notIn: matchedQuoteIds }, OR: [{ buildingId: null }, { buildingId: { notIn: bldIds } }] },
      }),
      tx.payment.count({ where: { customerId: { notIn: custIds } } }),
    ]);

    const customerRows = custIds.map((id) => {
      const c = customerById.get(id)!;
      return {
        id,
        name: c.name,
        code: c.code,
        archived: !!c.archivedAt,
        reasons: customerReasons.get(id)!,
        counts: {
          buildings: bldPerCust.get(id) ?? 0,
          elevators: elvPerCust.get(id) ?? 0,
          faults: faultC.get(id) ?? 0,
          maintenances: maintC.get(id) ?? 0,
          quotes: quoteC.get(id) ?? 0,
          contracts: contractC.get(id) ?? 0,
          workOrders: woC.get(id) ?? 0,
          payments: payC.get(id) ?? 0,
          accountEntries: entryC.get(id) ?? 0,
        },
        balance: (balances.get(id) ?? null)?.toFixed(2) ?? '0.00',
      };
    });
    const buildingRows = [...buildingReasons].map(([id, reasons]) => {
      const b = buildingById.get(id)!;
      return {
        id,
        name: b.name,
        customerId: b.customerId,
        customerName: customerById.get(b.customerId)?.name ?? '',
        archived: !!b.archivedAt,
        reasons,
        counts: { elevators: elvPerBld.get(id) ?? 0, faults: faultB.get(id) ?? 0, maintenances: maintB.get(id) ?? 0, quotes: quoteB.get(id) ?? 0, workOrders: woB.get(id) ?? 0 },
      };
    });
    const elevatorRows = elevators
      .filter((e) => elevatorReasons.has(e.id))
      .map((e) => ({
        id: e.id,
        code: e.code,
        name: e.name,
        buildingName: buildingById.get(e.buildingId)?.name ?? '',
        archived: !!e.archivedAt,
        reasons: elevatorReasons.get(e.id)!,
        counts: { faults: faultE.get(e.id) ?? 0, maintenances: maintE.get(e.id) ?? 0 },
      }));

    const cap = <T>(rows: T[]) => rows.slice(0, CLEANUP_LIST_LIMIT);
    return {
      generatedAt: new Date().toISOString(),
      summary: {
        matched: {
          customers: customerRows.length,
          buildings: buildingRows.length,
          elevators: elevatorRows.length,
          users: userRows.length,
          materials: materialRows.length,
          depots: depotRows.length,
          faults: faultRows.length,
          quotes: quoteRows.length,
          workOrders: woRows.length,
        },
        real: { customers: customers.length - testCustomers.size, faults: realFaults, maintenances: realMaint, quotes: realQuotes, payments: realPayments },
      },
      customers: cap(customerRows),
      buildings: cap(buildingRows),
      elevators: cap(elevatorRows),
      users: cap(userRows),
      materials: cap(materialRows),
      depots: cap(depotRows),
      faults: cap(faultRows),
      quotes: cap(quoteRows),
      workOrders: cap(woRows),
    };
  }
}
