'use client';
import { parseDecimalInput, type DepotType, type PurchaseOrderStatus, type StockMovementType, type StockRefType, type StockUnit, type SupplierDepartment, type SupplierKind, type TaskPriority, type TaskStatus } from '@artlift/shared';
import { useFormatter, useTranslations } from 'next-intl';
import type { StaffRef } from './types';

/** Malzeme listesi satırı. Maliyet alanları yalnızca stock.view_cost olan isteğe döner. */
export type Material = {
  id: string;
  code: string;
  name: string;
  category: string | null;
  unit: StockUnit;
  brand: string | null;
  model: string | null;
  barcode: string | null;
  criticalLevel: number | null;
  note: string | null;
  salePrice: number | null;
  vatRate: number | null;
  currency: 'TRY' | 'USD' | 'EUR';
  /** Muhasebe programındaki ürün kodu (Paraşüt ID). */
  accountingCode: string | null;
  /** Fiş/makbuz kısa adı (en fazla 30 karakter). */
  receiptName: string | null;
  warrantyYears: number | null;
  /** Satın alma: varsayılan tedarikçi, raf yeri, en az sipariş miktarı. */
  defaultSupplier: string | null;
  shelfLocation: string | null;
  reorderQuantity: number | null;
  /** "Arıza ve bakım listesinde göster". */
  showInField: boolean;
  archivedAt: string | null;
  version: number;
  createdAt: string;
  totalQuantity: number;
  /** Depolardaki (araçlar hariç) miktar: kritik seviye bununla karşılaştırılır. */
  centralQuantity: number;
  belowCritical: boolean;
  negative: boolean;
  purchasePrice?: number | null;
  stockValue?: number | null;
  /** Kritik seviyeye ulaşmak için eksik miktar (kritik altında değilse null). */
  shortage?: number | null;
  /** Sipariş önerisi: eksik miktar ya da (daha büyükse) en az sipariş miktarı. */
  orderQuantity?: number | null;
  /** Açık satın alma siparişlerinde gelmesi beklenen miktar (yalnız listede). Sipariş önerisi bundan sonra hesaplanır. */
  onOrderQuantity?: number | null;
  /** Son stok girişi (yalnız listede). Fiyat yalnız maliyet yetkisiyle gelir. */
  lastPurchase?: { supplier: string | null; at: string; unitCost?: number | null } | null;
};

export type DepotRef = { id: string; name: string; type: DepotType; plate: string | null; user: StaffRef | null };

export type MaterialDetail = Material & {
  balances: { depot: DepotRef & { isDefault: boolean }; quantity: number; value?: number | null }[];
};

export type Depot = {
  id: string;
  name: string;
  type: DepotType;
  isDefault: boolean;
  plate: string | null;
  note: string | null;
  archivedAt: string | null;
  version: number;
  createdAt: string;
  user: StaffRef | null;
  itemCount: number;
  negativeCount: number;
  /** Araçta bulunması gereken miktarın altında kalan malzeme sayısı. */
  missingCount: number;
  stockValue?: number | null;
};

export type DepotItem = {
  material: { id: string; code: string; name: string; unit: StockUnit; category: string | null; brand: string | null; criticalLevel: number | null; archivedAt: string | null };
  quantity: number;
  /** Araçta bulunması gereken miktar (araç donanım listesi); yoksa null. */
  target: number | null;
  /** Hedefe ulaşmak için gereken miktar; hedef yoksa null. */
  missing: number | null;
  value?: number | null;
};

export type DepotDetail = Depot & { items: DepotItem[] };

export type MovementLine = {
  id: string;
  material: { id: string; code: string; name: string; unit: StockUnit };
  depotId: string;
  quantity: number;
  expectedQuantity: number | null;
  countedQuantity: number | null;
  unitCost?: number | null;
};

export type Movement = {
  id: string;
  number: string;
  type: StockMovementType;
  sourceDepot: DepotRef | null;
  targetDepot: DepotRef | null;
  reason: string;
  supplier: string | null;
  documentNo: string | null;
  ref: { type: StockRefType; id: string; number: string | null; workOrderId?: string } | null;
  /** Satın alma siparişinin teslim alınması. */
  purchaseOrder?: { id: string; number: string } | null;
  reversedById: string | null;
  reversalOfId: string | null;
  createdBy: StaffRef | null;
  createdAt: string;
  lines: MovementLine[];
};

export type PurchaseOrderLine = {
  id: string;
  material: { id: string; code: string; name: string; unit: StockUnit };
  vatRate: number | null;
  quantity: number;
  receivedQuantity: number;
  remainingQuantity: number;
  /** Yalnız stock.view_cost */
  unitPrice?: string | null;
};

/** Satın alma siparişi. Durum sunucuda gelen girişlerden hesaplanır. */
export type PurchaseOrder = {
  id: string;
  number: string;
  supplier: string;
  depot: { id: string; name: string; type: DepotType };
  expectedDate: string | null;
  overdue: boolean;
  note: string;
  currency: 'TRY' | 'USD' | 'EUR';
  status: PurchaseOrderStatus;
  closedAt: string | null;
  closeReason: string | null;
  createdAt: string;
  createdBy: StaffRef;
  version: number;
  lineCount: number;
  receivedLineCount: number;
  lines: PurchaseOrderLine[];
  total?: string | null;
};

export type Supplier = {
  id: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  taxOffice: string | null;
  taxNumber: string | null;
  address: string | null;
  note: string | null;
  /** Çözüm ortağı türü (24.12.2026). */
  kind: SupplierKind;
  district: string | null;
  website: string | null;
  iban: string | null;
  archivedAt: string | null;
  createdAt: string;
  version: number;
};
export type SupplierContact = { id: string; name: string; department: SupplierDepartment; phone: string | null; email: string | null; version: number };
export type SupplierStats = { openOrders: number; lastPurchaseAt: string | null; materialCount: number };
export type SupplierList = { items: (Supplier & SupplierStats)[]; unlinked: ({ name: string } & SupplierStats)[] };
export type SupplierDetail = Supplier & {
  orders: Pick<PurchaseOrder, 'id' | 'number' | 'status' | 'expectedDate' | 'overdue' | 'createdAt' | 'lineCount' | 'receivedLineCount' | 'total' | 'currency'>[];
  movements: { id: string; number: string; documentNo: string | null; reversedById: string | null; createdAt: string; createdBy: StaffRef; purchaseOrder: { id: string; number: string } | null; lineCount: number }[];
  materials: { id: string; code: string; name: string; unit: StockUnit }[];
  contacts: SupplierContact[];
  /** Firmayla ilgili görevler (yalnız görev yöneticisine; yoksa null). */
  tasks: { id: string; title: string; status: TaskStatus; dueAt: string | null; allDay: boolean; priority: TaskPriority; completedAt: string | null; assigneeName: string }[] | null;
};

export type PurchaseOrderDetail = PurchaseOrder & {
  supplierCard: Pick<Supplier, 'id' | 'name' | 'contactName' | 'phone' | 'email' | 'archivedAt'> | null;
  movements: { id: string; number: string; type: StockMovementType; documentNo: string | null; reversedById: string | null; createdAt: string; createdBy: StaffRef }[];
};

export type PartOption = {
  id: string;
  code: string;
  name: string;
  unit: StockUnit;
  category: string | null;
  brand: string | null;
  showInField: boolean;
  inMyStock: boolean;
  myQuantity: number | null;
};

export type MyStock = {
  depot: { id: string; name: string; plate: string | null } | null;
  items: DepotItem[];
  /** urun-25: son eksik isteğinin akıbeti (son 30 gün) */
  restockRequest?: { requestedAt: string; open: boolean; remaining: number; count: number } | null;
};

/** Miktar (en fazla 3 ondalık) ve para; rakamlar her dilde Latin (formlarla aynı). */
export function useStockFormat() {
  const f = useFormatter();
  const tu = useTranslations('stock.unit');
  const qty = (n: number | null | undefined) => (n === null || n === undefined ? '—' : f.number(n, { maximumFractionDigits: 3, numberingSystem: 'latn' }));
  return {
    qty,
    unit: (u: StockUnit | null | undefined) => (u ? tu(u) : ''),
    /** "12,5 metre" */
    qtyUnit: (n: number | null | undefined, u: StockUnit | null | undefined) => `${qty(n)}${u ? ` ${tu(u)}` : ''}`,
    money: (n: number | null | undefined, currency = 'TRY') =>
      n === null || n === undefined ? '—' : f.number(n, { style: 'currency', currency, currencyDisplay: 'narrowSymbol', numberingSystem: 'latn', maximumFractionDigits: 2 }),
  };
}

/** Depo adı + (araç ise) plaka. */
export const depotLabel = (d: { name: string; plate?: string | null } | null | undefined) => (d ? (d.plate ? `${d.name} (${d.plate})` : d.name) : '—');

/** Depo seçim listesi: araç deposunda (adında yoksa) teknisyen adı da yazılır. */
export function depotOption(d: { name: string; plate?: string | null; user?: StaffRef | null }) {
  const who = d.user ? `${d.user.firstName} ${d.user.lastName}` : '';
  return who && !d.name.includes(who) ? `${depotLabel(d)} · ${who}` : depotLabel(d);
}

/** Formdaki "12,5" / "1.500" gibi metni sayıya çevirir; geçersizse NaN. Kural için bkz. parseDecimalInput. */
export function toNumber(s: string): number {
  const t = parseDecimalInput(s);
  return t === null ? NaN : Number(t);
}
