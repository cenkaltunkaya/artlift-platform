import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  faultStatsRange,
  faultStatsSchema,
  faultTopSchema,
  istanbulDate,
  OPEN_FAULT_STATUSES,
  type FaultStatsPeriod,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import type { AuthContext } from '../common/request.js';
import { Prisma } from '../generated/prisma/client.js';

type StatsQuery = z.output<typeof faultStatsSchema>;
type TopQuery = z.output<typeof faultTopSchema>;

/** Türkiye günü başı (Türkiye 2016'dan beri sabit UTC+3). */
const dayStart = (d: string) => new Date(`${d}T00:00:00+03:00`);

interface Counts {
  total: number;
  trapped: number;
  ordinary: number;
  extraordinary: number;
  userError: number;
  open: number;
  lastFaultAt: Date | null;
}
const ZERO: Counts = {
  total: 0,
  trapped: 0,
  ordinary: 0,
  extraordinary: 0,
  userError: 0,
  open: 0,
  lastFaultAt: null,
};

const elevatorSelect = {
  id: true,
  code: true,
  name: true,
  runState: true,
  archivedAt: true,
  building: {
    select: { id: true, name: true, region: true, customer: { select: { id: true, name: true } } },
  },
  maintenanceTechnician: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.ElevatorSelect;
type ElevatorRow = Prisma.ElevatorGetPayload<{ select: typeof elevatorSelect }>;

/** Varsayılan sıra: toplam ↓, mahsur ↓, son arıza daha yeni ↑, kod. */
function defaultCompare(a: Counts & { code: string }, b: Counts & { code: string }) {
  return (
    b.total - a.total ||
    b.trapped - a.trapped ||
    (b.lastFaultAt?.getTime() ?? 0) - (a.lastFaultAt?.getTime() ?? 0) ||
    a.code.localeCompare(b.code, 'tr')
  );
}

/**
 * Ek istekler 1 — B.2 "En çok arıza yapan asansörler". Sayım kuralları (docs/01 B.2): dönem içinde AÇILAN arızalar;
 * iptaller sayılmaz; "kullanıcı hatası" toplama girmez, ayrı sütunda; sebebi henüz belli olmayan (açık) arıza girer;
 * mahsur kalma toplamın içindedir ve ayrıca gösterilir; arşivdeki asansörler varsayılan olarak yoktur.
 * "Açık arıza" dönemden bağımsız, şu an açık olanlardır. Yetki: fault.read (teknisyende yok → 403).
 */
@Injectable()
export class FaultStatsService {
  constructor(private readonly prisma: PrismaService) {}

  private range(period: FaultStatsPeriod, from?: string, to?: string) {
    const r = faultStatsRange(period, istanbulDate(), from, to);
    return {
      key: period,
      from: r.from,
      to: r.to,
      start: dayStart(r.from),
      end: new Date(dayStart(r.to).getTime() + 86_400_000),
    };
  }

  private async counts(tx: Tx, tenantId: string, start: Date, end: Date) {
    const rows = await tx.$queryRaw<
      {
        elevatorId: string;
        total: number;
        trapped: number;
        ordinary: number;
        extraordinary: number;
        userError: number;
        lastFaultAt: Date | null;
      }[]
    >(Prisma.sql`
      SELECT elevator_id AS "elevatorId",
             count(*) FILTER (WHERE cause IS DISTINCT FROM 'USER_ERROR')::int AS total,
             count(*) FILTER (WHERE trapped AND cause IS DISTINCT FROM 'USER_ERROR')::int AS trapped,
             count(*) FILTER (WHERE cause = 'ORDINARY')::int AS ordinary,
             count(*) FILTER (WHERE cause = 'EXTRAORDINARY')::int AS extraordinary,
             count(*) FILTER (WHERE cause = 'USER_ERROR')::int AS "userError",
             max(created_at) AS "lastFaultAt"
        FROM fault
       WHERE tenant_id = ${tenantId}::uuid AND status <> 'CANCELLED' AND created_at >= ${start} AND created_at < ${end}
       GROUP BY elevator_id`);
    const open = await tx.fault.groupBy({
      by: ['elevatorId'],
      where: { status: { in: [...OPEN_FAULT_STATUSES] } },
      _count: { _all: true },
    });
    const map = new Map<string, Counts>(rows.map((r) => [r.elevatorId, { ...r, open: 0 }]));
    for (const o of open) map.set(o.elevatorId, { ...(map.get(o.elevatorId) ?? ZERO), open: o._count._all });
    return map;
  }

  /** Ana sayfa kartı: ilk 5 (yalnız arızası olanlar). Boş dönemde liste boş ("Bu dönemde arıza yok"). */
  top(auth: AuthContext, q: TopQuery) {
    const period = this.range(q.period, q.from, q.to);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const counts = await this.counts(tx, auth.tenantId, period.start, period.end);
      const ids = [...counts.entries()].filter(([, c]) => c.total > 0).map(([id]) => id);
      const elevators = ids.length
        ? await tx.elevator.findMany({ where: { id: { in: ids }, archivedAt: null }, select: elevatorSelect })
        : [];
      const rows = elevators
        .map((e) => ({ e, c: counts.get(e.id)!, code: e.code }))
        .sort((a, b) => defaultCompare({ ...a.c, code: a.code }, { ...b.c, code: b.code }));
      return {
        period: { key: period.key, from: period.from, to: period.to },
        elevatorCount: rows.length,
        items: rows.slice(0, 5).map((r, i) => ({
          rank: i + 1,
          elevator: { id: r.e.id, code: r.e.code, name: r.e.name },
          building: { id: r.e.building.id, name: r.e.building.name },
          total: r.c.total,
          trapped: r.c.trapped,
          open: r.c.open,
        })),
      };
    });
  }

  /** "Tümünü göster": tüm asansörler (0 arızalılar en sonda) veya binaya göre toplam; süzgeç, sıralama, sayfalama. */
  list(auth: AuthContext, q: StatsQuery) {
    const period = this.range(q.period, q.from, q.to);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const counts = await this.counts(tx, auth.tenantId, period.start, period.end);
      const elevators = await tx.elevator.findMany({
        where: {
          ...(q.includeArchived ? {} : { archivedAt: null }),
          ...(q.buildingId ? { buildingId: q.buildingId } : {}),
          ...(q.technicianId ? { maintenanceTechnicianId: q.technicianId } : {}),
          ...(q.region || q.customerId
            ? {
                building: {
                  ...(q.region ? { region: q.region } : {}),
                  ...(q.customerId ? { customerId: q.customerId } : {}),
                },
              }
            : {}),
        },
        select: elevatorSelect,
      });
      let rows = elevators.map((e) => ({ e, ...(counts.get(e.id) ?? ZERO) }));
      if (q.trappedOnly) rows = rows.filter((r) => r.trapped > 0);
      const sumOf = (list: typeof rows) => ({
        total: list.reduce((s, r) => s + r.total, 0),
        trapped: list.reduce((s, r) => s + r.trapped, 0),
        ordinary: list.reduce((s, r) => s + r.ordinary, 0),
        extraordinary: list.reduce((s, r) => s + r.extraordinary, 0),
        userError: list.reduce((s, r) => s + r.userError, 0),
        open: list.reduce((s, r) => s + r.open, 0),
      });
      const totals = sumOf(rows);
      const dir = q.dir ?? (['name', 'building', 'customer', 'region'].includes(q.sort) ? 'asc' : 'desc');
      const sign = dir === 'asc' ? 1 : -1;

      if (q.groupBy === 'building') {
        const groups = new Map<string, typeof rows>();
        for (const r of rows) groups.set(r.e.building.id, [...(groups.get(r.e.building.id) ?? []), r]);
        let items = [...groups.values()].map((list) => {
          const b = list[0]!.e.building;
          const last = list.reduce<Date | null>(
            (m, r) => (r.lastFaultAt && (!m || r.lastFaultAt > m) ? r.lastFaultAt : m),
            null,
          );
          return {
            building: { id: b.id, name: b.name },
            customer: b.customer,
            region: b.region,
            elevatorCount: list.length,
            ...sumOf(list),
            lastFaultAt: last,
            code: b.name,
          };
        });
        if (q.hideZero) items = items.filter((r) => r.total > 0);
        const key = (r: (typeof items)[number]): string | number =>
          q.sort === 'name' || q.sort === 'building'
            ? r.building.name
            : q.sort === 'customer'
              ? r.customer.name
              : q.sort === 'region'
                ? (r.region ?? '')
                : q.sort === 'lastFaultAt'
                  ? (r.lastFaultAt?.getTime() ?? 0)
                  : r[q.sort];
        items.sort((a, b) => cmp(key(a), key(b)) * sign || defaultCompare(a, b));
        return {
          period: { key: period.key, from: period.from, to: period.to },
          groupBy: 'building' as const,
          totals,
          count: items.length,
          offset: q.offset,
          limit: q.limit,
          items: items
            .slice(q.offset, q.offset + q.limit)
            .map(({ code: _c, ...r }, i) => ({ rank: q.offset + i + 1, ...r })),
        };
      }

      if (q.hideZero) rows = rows.filter((r) => r.total > 0);
      const key = (r: (typeof rows)[number]): string | number =>
        q.sort === 'name'
          ? r.e.code
          : q.sort === 'building'
            ? r.e.building.name
            : q.sort === 'customer'
              ? r.e.building.customer.name
              : q.sort === 'region'
                ? (r.e.building.region ?? '')
                : q.sort === 'lastFaultAt'
                  ? (r.lastFaultAt?.getTime() ?? 0)
                  : r[q.sort];
      rows.sort(
        (a, b) =>
          cmp(key(a), key(b)) * sign || defaultCompare({ ...a, code: a.e.code }, { ...b, code: b.e.code }),
      );
      return {
        period: { key: period.key, from: period.from, to: period.to },
        groupBy: 'elevator' as const,
        totals,
        count: rows.length,
        offset: q.offset,
        limit: q.limit,
        items: rows.slice(q.offset, q.offset + q.limit).map((r, i) => elevatorView(r.e, r, q.offset + i + 1)),
      };
    });
  }
}

function cmp(a: string | number, b: string | number) {
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'tr');
}

function elevatorView(e: ElevatorRow, c: Counts, rank: number) {
  return {
    rank,
    elevator: { id: e.id, code: e.code, name: e.name, archived: Boolean(e.archivedAt) },
    building: { id: e.building.id, name: e.building.name },
    customer: e.building.customer,
    region: e.building.region,
    total: c.total,
    trapped: c.trapped,
    ordinary: c.ordinary,
    extraordinary: c.extraordinary,
    userError: c.userError,
    open: c.open,
    lastFaultAt: c.lastFaultAt,
    maintenanceTechnician: e.maintenanceTechnician,
    runState: e.runState,
  };
}
