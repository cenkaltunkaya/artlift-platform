import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { profitDetailSchema, profitQuerySchema, ProfitView } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  D,
  dayText,
  requireAll,
  resolveRange,
  revenueKindOf,
  revenuePredicate,
  signedNet,
  toDay,
  ZERO,
  type ResolvedRange,
} from './report-common.js';

type ProfitQuery = z.output<typeof profitQuerySchema>;
type DetailQuery = z.output<typeof profitDetailSchema>;

/**
 * Kârlılık için gereken izinler: rapor + malzeme maliyeti + iş emri maliyeti + teklif iç maliyeti (B.11; parça
 * satışında teklifteki iç birim maliyet kullanılır, denetim backend-para-05).
 */
export const PROFIT_PERMISSIONS = ['report.profit', 'stock.view_cost', 'workorder.view_cost', 'quote.view_cost'] as const;

interface RevenueRow {
  id: string;
  number: string;
  entryDate: string;
  kind: string;
  description: string;
  net: Prisma.Decimal;
  customerId: string;
  elevatorId: string | null;
  workOrderId: string | null;
}
interface CostRow {
  date: string;
  source: 'MAINTENANCE' | 'FAULT' | 'WORK_ORDER_MATERIAL' | 'WORK_ORDER_EXPENSE' | 'UNREGISTERED_PART' | 'PARTS_SALE';
  refId: string;
  refNumber: string | null;
  material: { id: string; code: string; name: string } | null;
  name: string;
  quantity: string | null;
  unitCost: string | null;
  cost: Prisma.Decimal;
  estimated: boolean;
  missing: boolean;
  customerId: string;
  elevatorId: string | null;
  workOrderId: string | null;
}

/**
 * Kârlılık raporu (B.4, Soru 4 "Malzeme"): gelir = dönemde yazılan borç (KDV hariç, ters kayıtlar düşülmüş); maliyet =
 * bakım/arızada kullanılan malzemenin alış maliyeti + teslim edilen iş emrinin malzeme maliyeti ve iş emrine bağlı
 * onaylı harcamalar. İşçilik dahil değildir. Kullanım satırında o günkü alış fiyatı yoksa bugünkü alış fiyatı kullanılır
 * ve "tahmini" işaretlenir; alış fiyatı da yoksa veya parça kayıtsızsa "maliyet eksik". Asansöre bağlanamayan gelir ve
 * maliyet "cari geneli" satırında toplanır. Yedek parça satışında (teslim edilen parça teklifi) parçanın maliyeti de girer
 * (`partsSaleCosts`). Bu yanıt yalnız iç ekrana gider; portal/PDF/e-postaya girmez.
 */
@Injectable()
export class ProfitService {
  constructor(private readonly prisma: PrismaService) {}

  private async revenue(
    tx: Tx,
    tenantId: string,
    r: ResolvedRange,
    workOrderIds?: string[],
  ): Promise<RevenueRow[]> {
    const where = workOrderIds
      ? Prisma.sql`COALESCE(o.work_order_id, e.work_order_id) = ANY(${workOrderIds}::uuid[])`
      : Prisma.sql`e.entry_date >= ${toDay(r.from)} AND e.entry_date <= ${toDay(r.to)}`;
    const rows = await tx.$queryRaw<
      {
        id: string;
        number: string;
        entry_date: Date;
        kind: string;
        orig_kind: string | null;
        wo_type: string | null;
        description: string;
        net: string;
        customer_id: string;
        elevator_id: string | null;
        work_order_id: string | null;
      }[]
    >`
      SELECT e.id, e.number, e.entry_date, e.kind::text AS kind, o.kind::text AS orig_kind, wo.type::text AS wo_type, e.description, (${signedNet})::text AS net,
             e.customer_id, COALESCE(e.elevator_id, o.elevator_id, CASE WHEN cardinality(wo.elevator_ids) = 1 THEN wo.elevator_ids[1] END) AS elevator_id,
             COALESCE(o.work_order_id, e.work_order_id) AS work_order_id
        FROM account_entry e
        LEFT JOIN account_entry o ON e.kind = 'REVERSAL' AND o.id = e.reversal_of_id
        LEFT JOIN work_order wo ON wo.id = COALESCE(o.work_order_id, e.work_order_id)
       WHERE e.tenant_id = ${tenantId}::uuid AND ${where} AND ${revenuePredicate}
       ORDER BY e.entry_date, e.number`;
    return rows.map((x) => ({
      id: x.id,
      number: x.number,
      entryDate: dayText(x.entry_date),
      kind: revenueKindOf(x.orig_kind ?? x.kind, x.wo_type),
      description: x.description,
      net: D(x.net),
      customerId: x.customer_id,
      elevatorId: x.elevator_id,
      workOrderId: x.work_order_id,
    }));
  }

  /** Bakım/arızada sahada kullanılan malzeme (ters kaydı yapılan hareket hariç) + kayıtsız parçalar. */
  private async fieldCosts(tx: Tx, tenantId: string, r: ResolvedRange): Promise<CostRow[]> {
    const rows = await tx.$queryRaw<
      {
        movement_at: Date;
        ref_type: 'MAINTENANCE' | 'FAULT';
        ref_id: string;
        ref_number: string | null;
        material_id: string;
        code: string;
        name: string;
        quantity: string;
        unit_cost: string | null;
        purchase_price: string | null;
        elevator_id: string;
        customer_id: string;
      }[]
    >`
      SELECT sm.created_at AS movement_at, sm.ref_type, sm.ref_id, COALESCE(mt.number, f.number) AS ref_number,
             l.material_id, m.code, m.name, l.quantity::text AS quantity, l.unit_cost::text AS unit_cost, m.purchase_price::text AS purchase_price,
             ev.id AS elevator_id, b.customer_id
        FROM stock_movement_line l
        JOIN stock_movement sm ON sm.id = l.movement_id
        JOIN material m ON m.id = l.material_id
        LEFT JOIN maintenance mt ON sm.ref_type = 'MAINTENANCE' AND mt.id = sm.ref_id
        LEFT JOIN fault f ON sm.ref_type = 'FAULT' AND f.id = sm.ref_id
        JOIN elevator ev ON ev.id = COALESCE(mt.elevator_id, f.elevator_id)
        JOIN building b ON b.id = ev.building_id
       WHERE sm.tenant_id = ${tenantId}::uuid AND sm.type = 'USAGE' AND sm.ref_type IN ('MAINTENANCE', 'FAULT')
         AND sm.reversed_by_id IS NULL AND sm.created_at >= ${r.start} AND sm.created_at < ${r.end}`;
    const out: CostRow[] = rows.map((x) => {
      const qty = D(x.quantity).negated();
      const unit = x.unit_cost ?? x.purchase_price;
      return {
        date: dayText(new Date(x.movement_at.getTime() + 3 * 3_600_000)),
        source: x.ref_type,
        refId: x.ref_id,
        refNumber: x.ref_number,
        material: { id: x.material_id, code: x.code, name: x.name },
        name: x.name,
        quantity: qty.toString(),
        unitCost: unit,
        cost: unit ? qty.times(D(unit)).toDecimalPlaces(2) : ZERO,
        estimated: x.unit_cost === null && x.purchase_price !== null,
        missing: unit === null,
        customerId: x.customer_id,
        elevatorId: x.elevator_id,
        workOrderId: null,
      };
    });
    // Kayıtsız parça (malzeme kartı seçilmeden yazılmış): maliyeti bilinmez → "maliyet eksik".
    const unregistered = async (kind: 'MAINTENANCE' | 'FAULT') => {
      const list =
        kind === 'MAINTENANCE'
          ? await tx.maintenance.findMany({
              where: { status: 'COMPLETED', completedAt: { gte: r.start, lt: r.end } },
              select: {
                id: true,
                number: true,
                parts: true,
                completedAt: true,
                elevatorId: true,
                elevator: { select: { building: { select: { customerId: true } } } },
              },
            })
          : await tx.fault.findMany({
              where: { status: 'RESOLVED', resolvedAt: { gte: r.start, lt: r.end } },
              select: {
                id: true,
                number: true,
                parts: true,
                resolvedAt: true,
                elevatorId: true,
                elevator: { select: { building: { select: { customerId: true } } } },
              },
            });
      for (const x of list) {
        const parts = Array.isArray(x.parts)
          ? (x.parts as { materialId?: string | null; name?: string; quantity?: number }[])
          : [];
        const at = 'completedAt' in x ? x.completedAt : x.resolvedAt;
        for (const p of parts.filter((p) => p && !p.materialId))
          out.push({
            date: at ? dayText(new Date(at.getTime() + 3 * 3_600_000)) : '',
            source: 'UNREGISTERED_PART',
            refId: x.id,
            refNumber: x.number,
            material: null,
            name: String(p.name ?? ''),
            quantity: p.quantity !== undefined ? String(p.quantity) : null,
            unitCost: null,
            cost: ZERO,
            estimated: false,
            missing: true,
            customerId: x.elevator.building.customerId,
            elevatorId: x.elevatorId,
            workOrderId: null,
          });
      }
    };
    await unregistered('MAINTENANCE');
    await unregistered('FAULT');
    return out;
  }

  /**
   * Yedek parça satışı (denetim 24.12.2026, backend-para-05): teslim edilip borcu yazılan parça teklifinin maliyeti.
   * Gelirle aynı güne yazılır (borç satırının tarihi); borç ters kaydedildiyse ters kaydın gününde eksiyle düşer.
   * Depodan teslimde depo çıkışındaki o günkü alış fiyatı (yoksa bugünkü alış fiyatı, "tahmini"); tedarikçiden
   * teslimde ve malzeme kartı olmayan kalemde teklifteki iç birim maliyet (yoksa bugünkü alış fiyatı, "tahmini").
   * Hiçbiri yoksa "maliyet eksik". Yalnız işçilik maliyeti girilmiş kalem sayılmaz (işçilik rapora dahil değil).
   * Arızaya bağlı teklifin parçası arızadaki kullanım hareketinden gelir (`fieldCosts`); burada sayılmaz.
   */
  private async partsSaleCosts(tx: Tx, tenantId: string, r: ResolvedRange): Promise<CostRow[]> {
    const entries = await tx.$queryRaw<
      {
        quote_id: string;
        number: string;
        revision: number;
        entry_date: Date;
        reversal_date: Date | null;
        customer_id: string;
        elevator_id: string | null;
      }[]
    >`
      SELECT q.id AS quote_id, q.number, q.revision, e.entry_date, rv.entry_date AS reversal_date, e.customer_id, e.elevator_id
        FROM account_entry e
        JOIN quote q ON q.id = e.ref_id AND q.type = 'PARTS' AND q.fault_id IS NULL AND q.work_order_id IS NULL
        LEFT JOIN account_entry rv ON rv.id = e.reversed_by_id
       WHERE e.tenant_id = ${tenantId}::uuid AND e.ref_type = 'QUOTE' AND e.kind = 'REPAIR' AND e.direction = 'DEBIT'
         AND ((e.entry_date >= ${toDay(r.from)} AND e.entry_date <= ${toDay(r.to)})
           OR (rv.entry_date >= ${toDay(r.from)} AND rv.entry_date <= ${toDay(r.to)}))`;
    if (!entries.length) return [];
    const quoteIds = [...new Set(entries.map((e) => e.quote_id))];
    const material = { select: { id: true, code: true, name: true, purchasePrice: true } } as const;
    const quoteLines = await tx.quoteLine.findMany({
      where: { quoteId: { in: quoteIds } },
      orderBy: [{ quoteId: 'asc' }, { position: 'asc' }],
      select: { quoteId: true, name: true, quantity: true, unitCost: true, laborCost: true, material },
    });
    // Teklif başına tek depo çıkışı olur (stock_movement tekil ref kısıtı).
    const movements = await tx.stockMovement.findMany({
      where: { refType: 'QUOTE', refId: { in: quoteIds }, type: 'OUT' },
      select: { refId: true, lines: { select: { quantity: true, unitCost: true, material } } },
    });
    type Item = Pick<CostRow, 'material' | 'name' | 'quantity' | 'unitCost' | 'cost' | 'estimated' | 'missing'>;
    const item = (m: { id: string; code: string; name: string; purchasePrice: Prisma.Decimal | null } | null, name: string, qty: Prisma.Decimal, recorded: Prisma.Decimal | null): Item => {
      const unit = recorded ?? m?.purchasePrice ?? null;
      return {
        material: m ? { id: m.id, code: m.code, name: m.name } : null,
        name: m?.name ?? name,
        quantity: qty.toString(),
        unitCost: unit ? unit.toFixed(2) : null,
        cost: unit ? qty.times(unit).toDecimalPlaces(2) : ZERO,
        estimated: !recorded && Boolean(unit),
        missing: !unit,
      };
    };
    const itemsOf = new Map<string, Item[]>();
    for (const id of quoteIds) {
      const mv = movements.find((m) => m.refId === id);
      const items: Item[] = (mv?.lines ?? []).map((l) => item(l.material, l.material.name, l.quantity.negated(), l.unitCost));
      for (const l of quoteLines.filter((l) => l.quoteId === id)) {
        if (mv && l.material) continue; // depo çıkışında sayıldı
        if (!l.material && !l.unitCost && l.laborCost) continue; // yalnız işçilik kalemi
        items.push(item(l.material, l.name, l.quantity, l.unitCost));
      }
      itemsOf.set(id, items);
    }
    const inRange = (d: Date | null) => d !== null && dayText(d) >= r.from && dayText(d) <= r.to;
    const out: CostRow[] = [];
    for (const e of entries) {
      const base = {
        source: 'PARTS_SALE' as const,
        refId: e.quote_id,
        refNumber: e.revision ? `${e.number} / Rev.${e.revision}` : e.number,
        customerId: e.customer_id,
        elevatorId: e.elevator_id,
        workOrderId: null,
      };
      for (const i of itemsOf.get(e.quote_id) ?? []) {
        if (inRange(e.entry_date)) out.push({ ...base, ...i, date: dayText(e.entry_date) });
        // Ters kaydı yapılan satış: gelir gibi maliyet de ters kaydın gününde düşer.
        if (inRange(e.reversal_date))
          out.push({ ...base, ...i, date: dayText(e.reversal_date!), quantity: i.quantity ? D(i.quantity).negated().toString() : null, cost: i.cost.negated() });
      }
    }
    return out;
  }

  /**
   * İş emri maliyeti: kullanılan malzeme (işte olan + araçtan kullanılan) × iş emrindeki birim maliyet (yoksa bugünkü
   * alış fiyatı, "tahmini") — iş emri ekranındaki maliyetle aynı formül — ve iş emrine bağlı onaylı harcamalar.
   */
  private async workOrderCosts(
    tx: Tx,
    workOrders: {
      id: string;
      number: string;
      customerId: string;
      elevatorIds: string[];
      deliveredAt: Date | null;
    }[],
  ): Promise<CostRow[]> {
    if (!workOrders.length) return [];
    const ids = workOrders.map((w) => w.id);
    const byId = new Map(workOrders.map((w) => [w.id, w]));
    const mats = await tx.workOrderMaterial.findMany({
      where: { workOrderId: { in: ids } },
      select: {
        workOrderId: true,
        dispatchedQty: true,
        returnedQty: true,
        vehicleUsedQty: true,
        unitCost: true,
        material: { select: { id: true, code: true, name: true, purchasePrice: true } },
      },
    });
    const expenses = await tx.expense.findMany({
      where: { refType: 'WORK_ORDER', refId: { in: ids }, status: 'APPROVED' },
      select: { id: true, number: true, refId: true, amount: true, spentOn: true, category: true },
    });
    const out: CostRow[] = [];
    for (const m of mats) {
      const w = byId.get(m.workOrderId)!;
      const used = m.dispatchedQty.minus(m.returnedQty).plus(m.vehicleUsedQty);
      if (used.isZero()) continue;
      const unit = m.unitCost ?? m.material.purchasePrice;
      out.push({
        date: w.deliveredAt ? dayText(new Date(w.deliveredAt.getTime() + 3 * 3_600_000)) : '',
        source: 'WORK_ORDER_MATERIAL',
        refId: w.id,
        refNumber: w.number,
        material: { id: m.material.id, code: m.material.code, name: m.material.name },
        name: m.material.name,
        quantity: used.toString(),
        unitCost: unit ? unit.toFixed(2) : null,
        cost: unit ? used.times(unit).toDecimalPlaces(2) : ZERO,
        estimated: !m.unitCost && Boolean(m.material.purchasePrice),
        missing: !unit,
        customerId: w.customerId,
        elevatorId: w.elevatorIds.length === 1 ? w.elevatorIds[0]! : null,
        workOrderId: w.id,
      });
    }
    for (const e of expenses) {
      const w = byId.get(e.refId!)!;
      out.push({
        date: dayText(e.spentOn),
        source: 'WORK_ORDER_EXPENSE',
        refId: w.id,
        refNumber: `${w.number} / ${e.number}`,
        material: null,
        name: e.category,
        quantity: null,
        unitCost: null,
        cost: e.amount,
        estimated: false,
        missing: false,
        customerId: w.customerId,
        elevatorId: w.elevatorIds.length === 1 ? w.elevatorIds[0]! : null,
        workOrderId: w.id,
      });
    }
    return out;
  }

  /** Dönemde teslim edilen iş emirleri (iş emri maliyeti teslim gününe yazılır). */
  private deliveredIn(tx: Tx, r: ResolvedRange) {
    return tx.workOrder.findMany({
      where: { status: 'DELIVERED', deliveredAt: { gte: r.start, lt: r.end } },
      select: { id: true, number: true, customerId: true, elevatorIds: true, deliveredAt: true },
    });
  }

  private async collect(tx: Tx, tenantId: string, r: ResolvedRange, view: ProfitView) {
    if (view === 'work_order') {
      // İş emri başına: dönemde teslim edilen (veya teslim edilmemişse dönemde açılan) işler, işin tamamının geliri ve maliyeti.
      const wos = await tx.workOrder.findMany({
        where: {
          status: { not: 'CANCELLED' },
          OR: [
            { deliveredAt: { gte: r.start, lt: r.end } },
            { deliveredAt: null, createdAt: { gte: r.start, lt: r.end } },
          ],
        },
        select: { id: true, number: true, customerId: true, elevatorIds: true, deliveredAt: true },
      });
      const ids = wos.map((w) => w.id);
      return {
        revenue: ids.length ? await this.revenue(tx, tenantId, r, ids) : [],
        costs: await this.workOrderCosts(tx, wos),
        workOrders: wos,
      };
    }
    const revenue = await this.revenue(tx, tenantId, r);
    const costs = [
      ...(await this.fieldCosts(tx, tenantId, r)),
      ...(await this.partsSaleCosts(tx, tenantId, r)),
      ...(await this.workOrderCosts(tx, await this.deliveredIn(tx, r))),
    ];
    return { revenue, costs, workOrders: [] };
  }

  async report(auth: AuthContext, q: ProfitQuery) {
    requireAll(auth, PROFIT_PERMISSIONS);
    const r = resolveRange(q);
    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const { revenue, costs, workOrders } = await this.collect(tx, auth.tenantId, r, q.view);
        const keyOf = (x: { customerId: string; elevatorId: string | null; workOrderId: string | null }) =>
          q.view === 'customer'
            ? `c:${x.customerId}`
            : q.view === 'work_order'
              ? `w:${x.workOrderId}`
              : x.elevatorId
                ? `e:${x.elevatorId}`
                : `g:${x.customerId}`;
        type Acc = {
          revenue: Prisma.Decimal;
          cost: Prisma.Decimal;
          estimated: boolean;
          costMissing: boolean;
          customerId: string;
          elevatorId: string | null;
          workOrderId: string | null;
        };
        const acc = new Map<string, Acc>();
        const get = (x: { customerId: string; elevatorId: string | null; workOrderId: string | null }) => {
          const k = keyOf(x);
          const a = acc.get(k) ?? {
            revenue: ZERO,
            cost: ZERO,
            estimated: false,
            costMissing: false,
            customerId: x.customerId,
            elevatorId: q.view === 'elevator' ? x.elevatorId : null,
            workOrderId: q.view === 'work_order' ? x.workOrderId : null,
          };
          acc.set(k, a);
          return a;
        };
        for (const w of workOrders) get({ customerId: w.customerId, elevatorId: null, workOrderId: w.id });
        for (const x of revenue) get(x).revenue = get(x).revenue.plus(x.net);
        for (const c of costs) {
          const a = get(c);
          a.cost = a.cost.plus(c.cost);
          a.estimated ||= c.estimated;
          a.costMissing ||= c.missing;
        }
        const customerIds = [...new Set([...acc.values()].map((a) => a.customerId))];
        const elevatorIds = [
          ...new Set([...acc.values()].map((a) => a.elevatorId).filter((x): x is string => Boolean(x))),
        ];
        const customers = new Map(
          (
            await tx.customer.findMany({
              where: { id: { in: customerIds } },
              select: { id: true, name: true },
            })
          ).map((c) => [c.id, c]),
        );
        const elevators = new Map(
          (
            await tx.elevator.findMany({
              where: { id: { in: elevatorIds } },
              select: { id: true, code: true, name: true, building: { select: { id: true, name: true } } },
            })
          ).map((e) => [e.id, e]),
        );
        const wos = new Map(
          (
            await tx.workOrder.findMany({
              where: { id: { in: workOrders.map((w) => w.id) } },
              select: { id: true, number: true, type: true, status: true, title: true },
            })
          ).map((w) => [w.id, w]),
        );
        const items = [...acc.values()]
          .map((a) => {
            const profit = a.revenue.minus(a.cost);
            const e = a.elevatorId ? elevators.get(a.elevatorId) : undefined;
            return {
              customer: customers.get(a.customerId) ?? { id: a.customerId, name: '' },
              elevator: e ? { id: e.id, code: e.code, name: e.name } : null,
              building: e ? e.building : null,
              workOrder: a.workOrderId ? (wos.get(a.workOrderId) ?? null) : null,
              /** Asansöre bağlanamayan gelir/maliyet (asansör görünümünde) */
              customerGeneral: q.view === 'elevator' && !a.elevatorId,
              revenue: a.revenue.toFixed(2),
              cost: a.cost.toFixed(2),
              profit: profit.toFixed(2),
              margin: a.revenue.isZero()
                ? null
                : Number(profit.dividedBy(a.revenue).times(100).toDecimalPlaces(1).toFixed(1)),
              costMissing: a.costMissing,
              estimated: a.estimated,
            };
          })
          // En az kârlıdan başlar ("zarar eden asansörler" ilk bakılacak şey).
          .sort(
            (x, y) =>
              D(x.profit).comparedTo(D(y.profit)) || x.customer.name.localeCompare(y.customer.name, 'tr'),
          );
        const totalRevenue = items.reduce((s, x) => s.plus(D(x.revenue)), ZERO);
        const totalCost = items.reduce((s, x) => s.plus(D(x.cost)), ZERO);
        return {
          view: q.view,
          period: { from: r.from, to: r.to },
          laborIncluded: false,
          totals: {
            revenue: totalRevenue.toFixed(2),
            cost: totalCost.toFixed(2),
            profit: totalRevenue.minus(totalCost).toFixed(2),
          },
          items,
        };
      },
      { timeoutMs: 60_000 },
    );
  }

  /** Satıra dokununca kalem kalem döküm: gelir satırları ve maliyet kalemleri (toplamlar satırla aynı). */
  async detail(auth: AuthContext, q: DetailQuery) {
    requireAll(auth, PROFIT_PERMISSIONS);
    const r = resolveRange(q);
    return this.prisma.tx(
      auth.tenantId,
      async (tx) => {
        const { revenue, costs } = await this.collect(tx, auth.tenantId, r, q.view);
        const match = (x: { customerId: string; elevatorId: string | null; workOrderId: string | null }) =>
          q.view === 'customer'
            ? x.customerId === q.id
            : q.view === 'work_order'
              ? x.workOrderId === q.id
              : q.general
                ? !x.elevatorId && x.customerId === q.id
                : x.elevatorId === q.id;
        const rev = revenue.filter(match);
        const cst = costs.filter(match);
        if (!rev.length && !cst.length) {
          // Kapsamda kayıt yoksa bile varlığı doğrulanır (yanlış kimlik 404).
          const exists =
            q.view === 'work_order'
              ? await tx.workOrder.count({ where: { id: q.id } })
              : q.view === 'customer' || q.general
                ? await tx.customer.count({ where: { id: q.id } })
                : await tx.elevator.count({ where: { id: q.id } });
          if (!exists) throw Errors.notFound();
        }
        const revTotal = rev.reduce((s, x) => s.plus(x.net), ZERO);
        const costTotal = cst.reduce((s, x) => s.plus(x.cost), ZERO);
        return {
          view: q.view,
          id: q.id,
          period: { from: r.from, to: r.to },
          revenue: rev.map((x) => ({
            id: x.id,
            number: x.number,
            entryDate: x.entryDate,
            kind: x.kind,
            description: x.description,
            net: x.net.toFixed(2),
          })),
          costs: cst.map((c) => ({
            date: c.date,
            source: c.source,
            refId: c.refId,
            refNumber: c.refNumber,
            material: c.material,
            name: c.name,
            quantity: c.quantity,
            unitCost: c.unitCost,
            cost: c.cost.toFixed(2),
            estimated: c.estimated,
            missing: c.missing,
          })),
          totals: {
            revenue: revTotal.toFixed(2),
            cost: costTotal.toFixed(2),
            profit: revTotal.minus(costTotal).toFixed(2),
          },
          costMissing: cst.some((c) => c.missing),
          estimated: cst.some((c) => c.estimated),
        };
      },
      { timeoutMs: 60_000 },
    );
  }
}
