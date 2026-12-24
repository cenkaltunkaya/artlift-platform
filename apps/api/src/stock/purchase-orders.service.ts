import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import {
  closePurchaseOrderSchema,
  createPurchaseOrderSchema,
  purchaseOrderListSchema,
  PURCHASE_ORDER_PREFIX,
  searchWords,
  type PurchaseOrderStatus,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { tr } from '../messaging/texts.js';
import { dec, money, qty, ZERO, type Dec } from './ledger.js';
import { canViewCost, materialRef, userRef } from './views.js';
import { renderPurchaseOrderPdf } from './purchase-order.pdf.js';
import { supplierByName } from './suppliers.service.js';

type CreateInput = z.output<typeof createPurchaseOrderSchema>;
type ListQuery = z.output<typeof purchaseOrderListSchema>;
type CloseInput = z.output<typeof closePurchaseOrderSchema>;

export const PURCHASE_ORDER_SEQUENCE = 'PURCHASE_ORDER';

export const orderSelect = {
  id: true,
  number: true,
  supplier: true,
  expectedDate: true,
  note: true,
  currency: true,
  closedAt: true,
  closeReason: true,
  createdAt: true,
  version: true,
  createdBy: userRef,
  depot: { select: { id: true, name: true, type: true } },
  lines: { select: { id: true, quantity: true, unitPrice: true, material: { select: { ...materialRef.select, vatRate: true } } }, orderBy: { position: 'asc' } },
} satisfies Prisma.PurchaseOrderSelect;
export type OrderRow = Prisma.PurchaseOrderGetPayload<{ select: typeof orderSelect }>;

const key = (poId: string, materialId: string) => `${poId}|${materialId}`;

/** Siparişe bağlı, iptal edilmemiş girişlerle gelen miktar (sipariş|malzeme → miktar). */
export async function receivedMap(tx: Tx, poIds: string[]): Promise<Map<string, Dec>> {
  const out = new Map<string, Dec>();
  if (!poIds.length) return out;
  const rows = await tx.$queryRaw<{ po: string; material_id: string; received: string }[]>`
    SELECT m.purchase_order_id AS po, l.material_id, sum(l.quantity)::text AS received
    FROM stock_movement m JOIN stock_movement_line l ON l.movement_id = m.id
    WHERE m.purchase_order_id = ANY(${poIds}::uuid[]) AND m.reversed_by_id IS NULL AND m.type = 'IN'
    GROUP BY m.purchase_order_id, l.material_id`;
  for (const r of rows) out.set(key(r.po, r.material_id), dec(r.received));
  return out;
}

/**
 * Açık siparişlerde henüz gelmemiş miktar (malzeme → miktar). Kritik stok listesinde "Siparişte" sütunu ve
 * sipariş önerisi bununla hesaplanır: siparişi verilmiş eksik ikinci kez önerilmez.
 */
export async function onOrderQuantities(tx: Tx, materialIds: string[]): Promise<Map<string, Dec>> {
  const out = new Map<string, Dec>();
  if (!materialIds.length) return out;
  const rows = await tx.$queryRaw<{ material_id: string; remaining: string }[]>`
    SELECT l.material_id, sum(greatest(l.quantity - coalesce(r.received, 0), 0))::text AS remaining
    FROM purchase_order_line l
    JOIN purchase_order p ON p.id = l.purchase_order_id AND p.closed_at IS NULL
    LEFT JOIN (
      SELECT m.purchase_order_id, ml.material_id, sum(ml.quantity) AS received
      FROM stock_movement m JOIN stock_movement_line ml ON ml.movement_id = m.id
      WHERE m.purchase_order_id IS NOT NULL AND m.reversed_by_id IS NULL AND m.type = 'IN'
      GROUP BY m.purchase_order_id, ml.material_id
    ) r ON r.purchase_order_id = l.purchase_order_id AND r.material_id = l.material_id
    WHERE l.material_id = ANY(${materialIds}::uuid[])
    GROUP BY l.material_id`;
  for (const r of rows) {
    const d = dec(r.remaining);
    if (d.greaterThan(0)) out.set(r.material_id, d);
  }
  return out;
}

/** Türkiye saatiyle bugün (YYYY-MM-DD). */
const todayIstanbul = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
const isoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export function orderView(o: OrderRow, received: Map<string, Dec>, withCost: boolean) {
  let anyReceived = false;
  let allReceived = true;
  let total = ZERO;
  let priced = true;
  const lines = o.lines.map((l) => {
    const got = received.get(key(o.id, l.material.id)) ?? ZERO;
    if (got.greaterThan(0)) anyReceived = true;
    if (got.lessThan(l.quantity)) allReceived = false;
    const remaining = got.lessThan(l.quantity) ? l.quantity.minus(got) : ZERO;
    if (l.unitPrice) total = total.plus(l.unitPrice.times(l.quantity));
    else priced = false;
    const { vatRate, ...material } = l.material;
    // KDV oranı: teslim alma formu satır KDV'sini doğru hesaplasın (birim fiyat değil, iç bilgi değil).
    const base = { id: l.id, material, vatRate: vatRate === null ? null : Number(vatRate.toFixed(2)), quantity: qty(l.quantity)!, receivedQuantity: qty(got)!, remainingQuantity: qty(remaining)! };
    return withCost ? { ...base, unitPrice: money(l.unitPrice) } : base;
  });
  const status: PurchaseOrderStatus = o.closedAt ? (anyReceived ? 'CLOSED' : 'CANCELLED') : allReceived ? 'RECEIVED' : anyReceived ? 'PARTIAL' : 'OPEN';
  const expected = isoDate(o.expectedDate);
  const open = status === 'OPEN' || status === 'PARTIAL';
  return {
    id: o.id,
    number: o.number,
    supplier: o.supplier,
    depot: o.depot,
    expectedDate: expected,
    overdue: open && expected !== null && expected < todayIstanbul(),
    note: o.note,
    currency: o.currency,
    status,
    closedAt: o.closedAt,
    closeReason: o.closeReason,
    createdAt: o.createdAt,
    createdBy: o.createdBy,
    version: o.version,
    lineCount: lines.length,
    receivedLineCount: lines.filter((l) => l.remainingQuantity === 0).length,
    lines,
    ...(withCost ? { total: lines.length && priced ? money(total) : null } : {}),
  };
}

@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  list(auth: AuthContext, q: ListQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.PurchaseOrderWhereInput = {
        ...(q.view === 'open' ? { closedAt: null } : {}),
        ...(q.materialId ? { lines: { some: { materialId: q.materialId } } } : {}),
        AND: searchWords(q.q).map((w) => ({ OR: [{ number: { contains: w, mode: 'insensitive' } }, { supplier: { contains: w, mode: 'insensitive' } }] })),
      };
      const withCost = canViewCost(auth);
      if (q.view === 'open') {
        // Bekleyenler: kapatılmamış ve tamamı gelmemiş. Sayı küçük olduğu için sayfalanmaz; en eski önce (ilk gelmesi beklenen).
        const rows = await tx.purchaseOrder.findMany({ where, select: orderSelect, orderBy: [{ expectedDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }], take: 500 });
        const received = await receivedMap(tx, rows.map((r) => r.id));
        const items = rows.map((r) => orderView(r, received, withCost)).filter((o) => o.status === 'OPEN' || o.status === 'PARTIAL');
        return { items, nextCursor: null };
      }
      const rows = await tx.purchaseOrder.findMany({
        where,
        select: orderSelect,
        orderBy: { id: 'desc' },
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = rows.slice(0, q.limit);
      const received = await receivedMap(tx, page.map((r) => r.id));
      return { items: page.map((r) => orderView(r, received, withCost)), nextCursor: rows.length > q.limit ? page[page.length - 1]!.id : null };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, (tx) => this.view(tx, auth, id));
  }

  private async view(tx: Tx, auth: AuthContext, id: string) {
    const o = await tx.purchaseOrder.findUnique({ where: { id }, select: orderSelect });
    if (!o) throw Errors.notFound();
    const received = await receivedMap(tx, [o.id]);
    const movements = await tx.stockMovement.findMany({
      where: { purchaseOrderId: id },
      select: { id: true, number: true, type: true, documentNo: true, reversedById: true, createdAt: true, createdBy: userRef },
      orderBy: { id: 'asc' },
    });
    // Tedarikçi kartı varsa telefon/e-posta ayrıntıda görünür (fişi göndermek için).
    const supplierCard = await supplierByName(tx, o.supplier);
    return { ...orderView(o, received, canViewCost(auth)), movements, supplierCard };
  }

  async create(auth: AuthContext, input: CreateInput, ip: string) {
    const withCost = canViewCost(auth);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const depot = await tx.depot.findUnique({ where: { id: input.depotId }, select: { type: true, archivedAt: true } });
      if (!depot) throw Errors.badRequest('DEPOT_NOT_FOUND');
      if (depot.archivedAt) throw Errors.badRequest('DEPOT_ARCHIVED');
      // Sipariş merkeze gelir; araçlar merkezden transferle beslenir.
      if (depot.type !== 'CENTRAL') throw Errors.badRequest('PURCHASE_ORDER_CENTRAL_ONLY');
      const ids = input.lines.map((l) => l.materialId);
      const mats = await tx.material.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true, archivedAt: true } });
      const missing = ids.find((id) => !mats.some((m) => m.id === id));
      if (missing) throw Errors.badRequest('MATERIAL_NOT_FOUND', { materialId: missing });
      const archived = mats.find((m) => m.archivedAt);
      if (archived) throw Errors.badRequest('MATERIAL_ARCHIVED', { materialId: archived.id, code: archived.code, name: archived.name });

      const number = await nextDocumentNumber(tx, auth.tenantId, PURCHASE_ORDER_SEQUENCE, PURCHASE_ORDER_PREFIX);
      const order = await tx.purchaseOrder.create({
        data: {
          tenantId: auth.tenantId,
          number,
          supplier: input.supplier,
          depotId: input.depotId,
          expectedDate: input.expectedDate ? new Date(`${input.expectedDate}T00:00:00Z`) : null,
          note: input.note,
          createdById: auth.userId,
        },
        select: { id: true },
      });
      await tx.purchaseOrderLine.createMany({
        data: input.lines.map((l, i) => ({
          id: uuidv7(),
          tenantId: auth.tenantId,
          purchaseOrderId: order.id,
          materialId: l.materialId,
          position: i,
          quantity: dec(l.quantity),
          // Alış fiyatı iç bilgi: yetkisi olmayanın gönderdiği fiyat yok sayılır.
          unitPrice: withCost && l.unitPrice != null ? dec(l.unitPrice) : null,
        })),
      });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'purchase_order.create',
        entityType: 'purchase_order',
        entityId: order.id,
        after: { number, supplier: input.supplier, depotId: input.depotId, lines: input.lines.map((l) => ({ materialId: l.materialId, quantity: l.quantity })) },
        ip,
      });
      return this.view(tx, auth, order.id);
    });
  }

  /** "Siparişi kapat": kalan miktar artık beklenmiyor. Gelen girişler yerinde kalır. */
  async close(auth: AuthContext, id: string, input: CloseInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_order WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await this.view(tx, auth, id);
      if (before.closedAt) throw Errors.conflict('PURCHASE_ORDER_CLOSED');
      if (before.status === 'RECEIVED') throw Errors.conflict('PURCHASE_ORDER_RECEIVED');
      await tx.purchaseOrder.update({ where: { id }, data: { closedAt: new Date(), closeReason: input.reason, version: { increment: 1 } } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'purchase_order.close',
        entityType: 'purchase_order',
        entityId: id,
        before: { status: before.status },
        after: { number: before.number, reason: input.reason },
        ip,
      });
      return this.view(tx, auth, id);
    });
  }

  /** Tedarikçiye gönderilecek sipariş fişi. Fiyat içermez. */
  async pdf(auth: AuthContext, id: string) {
    const o = await this.get(auth, id);
    const s = await this.settings.get(auth.tenantId);
    const logo = s.logoFileId ? await this.settings.logoBuffer(auth.tenantId) : null;
    const locale = s.defaultLocale;
    const nf = new Intl.NumberFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { maximumFractionDigits: 3 });
    const df = (d: string) => new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
    const buffer = await renderPurchaseOrderPdf({
      locale,
      company: { name: s.companyName, phone: s.phone, email: s.email, address: s.address, taxOffice: s.taxOffice, taxNumber: s.taxNumber, logo, color: s.primaryColor },
      number: o.number,
      createdAt: o.createdAt,
      createdBy: `${o.createdBy.firstName} ${o.createdBy.lastName}`.trim(),
      supplier: o.supplier,
      depot: o.depot.name,
      expectedDate: o.expectedDate ? df(o.expectedDate) : null,
      note: o.note,
      closed: o.status === 'CLOSED' || o.status === 'CANCELLED',
      lines: o.lines.map((l) => ({ code: l.material.code, name: l.material.name, quantity: nf.format(l.quantity), unit: tr(locale, `stock.unit.${l.material.unit}`) ?? l.material.unit })),
    });
    return { buffer, filename: `${o.number}.pdf` };
  }
}
