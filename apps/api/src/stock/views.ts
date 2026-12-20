import { searchKey } from '@artlift/shared';
import type { AuthContext } from '../common/request.js';
import type { Prisma } from '../generated/prisma/client.js';
import { money, qty, ZERO, type Dec } from './ledger.js';

/**
 * Stok yanıtları. Alış fiyatı ve stok değeri yalnızca `stock.view_cost` olan isteğe eklenir;
 * diğer yanıtlar bu alanları hiç içermez (ayrı DTO, mimari §6 Aşama 6).
 */
export const canViewCost = (auth: AuthContext) => auth.permissions.has('stock.view_cost');
/**
 * Teklifte kalem maliyetini görebilen kullanıcı, malzeme seçerken kartın alış fiyatını da görür
 * (boş maliyet kayıtta zaten bu fiyattan dolar; önizleme kayıtla aynı kârı göstersin). Stok değeri görünmez.
 */
export const canViewPurchasePrice = (auth: AuthContext) => canViewCost(auth) || auth.permissions.has('quote.view_cost');

export const materialSelect = {
  id: true,
  code: true,
  name: true,
  category: true,
  unit: true,
  brand: true,
  model: true,
  barcode: true,
  criticalLevel: true,
  note: true,
  purchasePrice: true,
  salePrice: true,
  vatRate: true,
  currency: true,
  accountingCode: true,
  receiptName: true,
  warrantyYears: true,
  defaultSupplier: true,
  shelfLocation: true,
  reorderQuantity: true,
  showInField: true,
  archivedAt: true,
  version: true,
  createdAt: true,
} satisfies Prisma.MaterialSelect;
export type MaterialRow = Prisma.MaterialGetPayload<{ select: typeof materialSelect }>;

export function materialSearch(m: { code: string; name: string; category?: string | null; brand?: string | null; model?: string | null; barcode?: string | null }) {
  return searchKey(m.code, m.name, m.category, m.brand, m.model, m.barcode);
}

/**
 * Maliyet içermeyen malzeme görünümü (teknisyen, ofis). Cenk 19.12.2026: kritik seviye yalnız depolardaki (merkez)
 * stokla karşılaştırılır; araçlardaki malzeme sayılmaz (araçları "araçta bulunması gerekenler" listesi izler).
 */
export function materialPublic(m: MaterialRow, total: Dec, central: Dec = total) {
  const critical = m.criticalLevel;
  const shortage = critical !== null && central.lessThan(critical) ? critical.minus(central.isNegative() ? ZERO : central) : null;
  return {
    id: m.id,
    code: m.code,
    name: m.name,
    category: m.category,
    unit: m.unit,
    brand: m.brand,
    model: m.model,
    barcode: m.barcode,
    criticalLevel: qty(critical),
    note: m.note,
    salePrice: money(m.salePrice),
    vatRate: m.vatRate === null ? null : Number(m.vatRate.toFixed(2)),
    currency: m.currency,
    accountingCode: m.accountingCode,
    receiptName: m.receiptName,
    warrantyYears: m.warrantyYears,
    defaultSupplier: m.defaultSupplier,
    shelfLocation: m.shelfLocation,
    reorderQuantity: qty(m.reorderQuantity),
    showInField: m.showInField,
    archivedAt: m.archivedAt,
    version: m.version,
    createdAt: m.createdAt,
    totalQuantity: qty(total)!,
    /** Depolardaki (araçlar hariç) miktar: kritik seviye bununla karşılaştırılır. */
    centralQuantity: qty(central)!,
    belowCritical: critical !== null && central.lessThan(critical),
    /** Kritik seviyeye ulaşmak için eksik miktar (kritik altında değilse null). */
    shortage: shortage === null ? null : qty(shortage),
    /** Sipariş önerisi: eksik miktar, en az sipariş miktarından azsa en az sipariş miktarı. */
    orderQuantity: shortage === null ? null : qty(m.reorderQuantity && m.reorderQuantity.greaterThan(shortage) ? m.reorderQuantity : shortage),
    negative: total.isNegative(),
  };
}

export function materialView(m: MaterialRow, t: { total: Dec; central: Dec }, withCost: boolean, withPurchasePrice = withCost) {
  const total = t.total;
  const base = materialPublic(m, total, t.central);
  if (!withCost) return withPurchasePrice ? { ...base, purchasePrice: money(m.purchasePrice) } : base;
  return { ...base, purchasePrice: money(m.purchasePrice), stockValue: m.purchasePrice ? money(m.purchasePrice.times(total.isNegative() ? ZERO : total)) : null };
}

export const userRef = { select: { id: true, firstName: true, lastName: true } } as const;

export const depotSelect = {
  id: true,
  name: true,
  type: true,
  isDefault: true,
  plate: true,
  note: true,
  archivedAt: true,
  version: true,
  createdAt: true,
  user: userRef,
} satisfies Prisma.DepotSelect;
export type DepotRow = Prisma.DepotGetPayload<{ select: typeof depotSelect }>;

export const depotRef = { select: { id: true, name: true, type: true, plate: true, user: userRef } } as const;
export const materialRef = { select: { id: true, code: true, name: true, unit: true } } as const;

export const movementSelect = {
  id: true,
  number: true,
  type: true,
  reason: true,
  supplier: true,
  documentNo: true,
  refType: true,
  refId: true,
  reversedById: true,
  reversalOfId: true,
  createdAt: true,
  deletedAt: true,
  deletedById: true,
  createdBy: userRef,
  sourceDepot: depotRef,
  targetDepot: depotRef,
  purchaseOrder: { select: { id: true, number: true } },
  lines: {
    select: { id: true, depotId: true, quantity: true, unitCost: true, expectedQuantity: true, countedQuantity: true, material: materialRef },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.StockMovementSelect;
export type MovementRow = Prisma.StockMovementGetPayload<{ select: typeof movementSelect }>;

/** Kaynak kaydın numarası; iş emri hareketinde (Aşama 8) iş emrinin kimliği de döner. */
export type RefInfo = { number: string | null; workOrderId?: string };

export function movementView(m: MovementRow, withCost: boolean, refInfo: RefInfo | null = null) {
  return {
    id: m.id,
    number: m.number,
    type: m.type,
    sourceDepot: m.sourceDepot,
    targetDepot: m.targetDepot,
    reason: m.reason,
    supplier: m.supplier,
    documentNo: m.documentNo,
    ref: m.refType && m.refId ? { type: m.refType, id: m.refId, number: refInfo?.number ?? null, ...(refInfo?.workOrderId ? { workOrderId: refInfo.workOrderId } : {}) } : null,
    purchaseOrder: m.purchaseOrder,
    reversedById: m.reversedById,
    reversalOfId: m.reversalOfId,
    createdBy: m.createdBy,
    createdAt: m.createdAt,
    lines: m.lines.map((l) => {
      const line = {
        id: l.id,
        material: l.material,
        depotId: l.depotId,
        quantity: qty(l.quantity)!,
        expectedQuantity: qty(l.expectedQuantity),
        countedQuantity: qty(l.countedQuantity),
      };
      return withCost ? { ...line, unitCost: money(l.unitCost) } : line;
    }),
  };
}
