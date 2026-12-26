import type { RedLabel } from '../inspections/red-label.js';
import { calculateQuoteTotals, daysBetween, quoteDisplayNumber, type QuoteLineTotals, type QuoteTotals } from '@artlift/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { dayOrNull, moneyText, userRef } from '../contracts/common.js';

/**
 * Teklif yanıtları. Kalem maliyeti, işçilik maliyeti ve kâr yalnızca `quote.view_cost` olan isteğe eklenir;
 * müşteri yanıtı (portal) ve PDF ayrı, maliyetsiz görünümdür (mimari §6 Aşama 7).
 */
export const lineSelect = {
  id: true,
  position: true,
  materialId: true,
  elevatorId: true,
  name: true,
  description: true,
  quantity: true,
  unit: true,
  unitPrice: true,
  discountType: true,
  discountValue: true,
  vatRate: true,
  unitCost: true,
  laborCost: true,
  currency: true,
  elevator: { select: { id: true, code: true, name: true } },
} satisfies Prisma.QuoteLineSelect;
export type LineRow = Prisma.QuoteLineGetPayload<{ select: typeof lineSelect }>;

export const quoteSelect = {
  id: true,
  number: true,
  revision: true,
  type: true,
  status: true,
  customerId: true,
  buildingId: true,
  elevatorIds: true,
  faultId: true,
  title: true,
  note: true,
  terms: true,
  currency: true,
  addVat: true,
  withholdingTenths: true,
  discountType: true,
  discountValue: true,
  validityDays: true,
  validUntil: true,
  sentAt: true,
  reminderSentAt: true,
  netTotal: true,
  vatTotal: true,
  withholdingTotal: true,
  grandTotal: true,
  costTotal: true,
  decisionSource: true,
  decisionChannel: true,
  decidedAt: true,
  decisionNote: true,
  decisionUserAgent: true,
  decisionFileId: true,
  decisionByName: true,
  decisionByRole: true,
  decisionPhone: true,
  urgent: true,
  partRequest: { select: { id: true, status: true } },
  cancelledAt: true,
  cancelReason: true,
  convertedAt: true,
  orderedAt: true,
  deletedAt: true,
  deletedById: true,
  contractId: true,
  renewalPeriodStart: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  customer: { select: { id: true, name: true, status: true, phone: true, addVat: true, smsEnabled: true, address: true, taxNumber: true, taxOffice: true } },
  building: { select: { id: true, name: true, address: true, district: true, city: true, managerName: true, managerPhone: true } },
  createdBy: userRef,
  decidedBy: userRef,
  contract: { select: { id: true, number: true, status: true } },
  fault: { select: { id: true, number: true, status: true, assignee: userRef } },
  lines: { select: lineSelect, orderBy: { position: 'asc' } },
  workOrderId: true,
  workOrder: { select: { id: true, number: true, status: true } },
  sourceOf: { select: { id: true, number: true, status: true } },
  en81Items: {
    select: { id: true, position: true, itemId: true, elevator: { select: { id: true, code: true, name: true } }, groupTitle: true, title: true, description: true, color: true, note: true, linePosition: true },
    orderBy: { position: 'asc' },
  },
  customerTasks: { select: { id: true, position: true, templateId: true, title: true }, orderBy: { position: 'asc' } },
} satisfies Prisma.QuoteSelect;
export type QuoteRow = Prisma.QuoteGetPayload<{ select: typeof quoteSelect }>;

const str = (d: Prisma.Decimal | null) => (d === null ? null : d.toString());

export function totalsOf(q: Pick<QuoteRow, 'lines' | 'discountType' | 'discountValue' | 'withholdingTenths' | 'addVat'>): QuoteTotals {
  return calculateQuoteTotals({
    lines: q.lines.map((l) => ({
      quantity: l.quantity.toString(),
      unitPrice: l.unitPrice.toString(),
      discountType: (l.discountType as 'PERCENT' | 'AMOUNT' | null) ?? null,
      discountValue: str(l.discountValue),
      vatRate: l.vatRate.toString(),
      unitCost: str(l.unitCost),
      laborCost: str(l.laborCost),
    })),
    discountType: (q.discountType as 'PERCENT' | 'AMOUNT' | null) ?? null,
    discountValue: str(q.discountValue),
    withholdingTenths: q.withholdingTenths,
    addVat: q.addVat,
  });
}

/** EN 81-20 maddeleri ve müşteriye ait işler (Aşama 8): iç bilgi içermez, portal ve PDF'te de aynı. */
export function workItemsView(q: Pick<QuoteRow, 'en81Items' | 'customerTasks'> & { lines?: Pick<LineRow, 'id' | 'position'>[] }) {
  // Bağlı kalemin kimliği de döner: istemci kalem silip sıraladığında bağlantıyı sıra numarası yerine kimlikle gönderebilir.
  const lineIdAt = new Map((q.lines ?? []).map((l) => [l.position, l.id]));
  return {
    en81Items: q.en81Items.map((i) => ({
      id: i.id,
      position: i.position,
      itemId: i.itemId,
      elevator: i.elevator,
      group: i.groupTitle,
      title: i.title,
      description: i.description,
      color: i.color,
      note: i.note,
      linePosition: i.linePosition,
      lineId: i.linePosition ? (lineIdAt.get(i.linePosition) ?? null) : null,
    })),
    customerTasks: q.customerTasks.map((t) => ({ id: t.id, position: t.position, templateId: t.templateId, title: t.title })),
  };
}

/** Müşteriye açık kalem görünümü (maliyet yok). */
function publicLine(l: LineRow, t: QuoteLineTotals) {
  return {
    id: l.id,
    position: l.position,
    elevator: l.elevator,
    name: l.name,
    description: l.description,
    quantity: Number(l.quantity.toFixed(3)),
    unit: l.unit,
    unitPrice: l.unitPrice.toFixed(2),
    discountType: l.discountType,
    discountValue: moneyText(l.discountValue),
    vatRate: t.vatRate,
    gross: t.gross,
    lineDiscount: t.lineDiscount,
    amount: t.amount,
    generalDiscount: t.generalDiscount,
    net: t.net,
    vat: t.vat,
    total: t.total,
  };
}

export function publicTotals(t: QuoteTotals) {
  return {
    gross: t.gross,
    lineDiscount: t.lineDiscount,
    subtotal: t.subtotal,
    generalDiscount: t.generalDiscount,
    net: t.net,
    vatBreakdown: t.vatBreakdown,
    vat: t.vat,
    totalWithVat: t.totalWithVat,
    withholdingTenths: t.withholdingTenths,
    withholding: t.withholding,
    grandTotal: t.grandTotal,
  };
}

/** Ofis ayrıntısı; maliyet alanları yalnızca withCost ile. */
export function officeView(q: QuoteRow, withCost: boolean, day: string) {
  const t = totalsOf(q);
  const lines = q.lines.map((l, i) => {
    const base = { ...publicLine(l, t.lines[i]!), materialId: l.materialId };
    return withCost ? { ...base, unitCost: moneyText(l.unitCost), laborCost: moneyText(l.laborCost), cost: t.lines[i]!.cost, profit: t.lines[i]!.profit } : base;
  });
  const totals = withCost ? { ...publicTotals(t), cost: t.cost, profit: t.profit, profitRate: t.profitRate } : publicTotals(t);
  return {
    id: q.id,
    number: q.number,
    revision: q.revision,
    displayNumber: quoteDisplayNumber(q.number, q.revision),
    type: q.type,
    status: q.status,
    customer: { id: q.customer.id, name: q.customer.name, status: q.customer.status, addVat: q.customer.addVat },
    building: q.building ? { id: q.building.id, name: q.building.name } : null,
    elevatorIds: q.elevatorIds,
    fault: q.fault,
    title: q.title,
    note: q.note,
    terms: q.terms,
    currency: q.currency,
    addVat: q.addVat,
    withholdingTenths: q.withholdingTenths,
    discountType: q.discountType,
    discountValue: moneyText(q.discountValue),
    validityDays: q.validityDays,
    validUntil: dayOrNull(q.validUntil),
    daysLeft: q.status === 'SENT' && q.validUntil ? daysBetween(day, dayOrNull(q.validUntil)!) : null,
    sentAt: q.sentAt,
    decision: q.decidedAt
      ? {
          source: q.decisionSource,
          channel: q.decisionChannel,
          decidedAt: q.decidedAt,
          decidedBy: q.decidedBy,
          note: q.decisionNote,
          userAgent: q.decisionUserAgent,
          hasFile: Boolean(q.decisionFileId),
          /** Ek istekler 1: müşteri adına kararda onay veren kişi, sıfatı ve aranan numara */
          byName: q.decisionByName,
          byRole: q.decisionByRole,
          phone: q.decisionPhone,
        }
      : null,
    /** Ek istekler 1: sahadan acil parça talebinden açıldı */
    urgent: q.urgent,
    partRequest: q.partRequest,
    cancelledAt: q.cancelledAt,
    cancelReason: q.cancelReason,
    convertedAt: q.convertedAt,
    /** Yedek parça: siparişi verildi (Cenk 19.12.2026) */
    orderedAt: q.orderedAt,
    contract: q.contract,
    renewalPeriodStart: dayOrNull(q.renewalPeriodStart),
    /** Ek teklifin bağlı olduğu iş emri / teklifden açılan iş emri (Aşama 8) */
    workOrder: q.workOrder,
    sourceOfWorkOrder: q.sourceOf,
    createdBy: q.createdBy,
    createdAt: q.createdAt,
    updatedAt: q.updatedAt,
    version: q.version,
    lines,
    totals,
    ...workItemsView(q),
  };
}

export const listSelect = {
  id: true,
  number: true,
  revision: true,
  type: true,
  status: true,
  title: true,
  currency: true,
  netTotal: true,
  vatTotal: true,
  withholdingTotal: true,
  grandTotal: true,
  costTotal: true,
  validUntil: true,
  sentAt: true,
  decidedAt: true,
  decisionSource: true,
  convertedAt: true,
  orderedAt: true,
  urgent: true,
  createdAt: true,
  version: true,
  customer: { select: { id: true, name: true, status: true } },
  building: { select: { id: true, name: true } },
  contract: { select: { id: true, number: true } },
  workOrderId: true,
  sourceOf: { select: { id: true, number: true } },
  createdBy: userRef,
} satisfies Prisma.QuoteSelect;
type ListRow = Prisma.QuoteGetPayload<{ select: typeof listSelect }>;

export function listView(q: ListRow, withCost: boolean, day: string) {
  const sentDay = q.sentAt ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(q.sentAt) : null;
  const base = {
    id: q.id,
    number: q.number,
    revision: q.revision,
    displayNumber: quoteDisplayNumber(q.number, q.revision),
    type: q.type,
    status: q.status,
    customer: q.customer,
    building: q.building,
    title: q.title,
    currency: q.currency,
    netTotal: q.netTotal.toFixed(2),
    vatTotal: q.vatTotal.toFixed(2),
    withholdingTotal: q.withholdingTotal.toFixed(2),
    grandTotal: q.grandTotal.toFixed(2),
    validUntil: dayOrNull(q.validUntil),
    sentAt: q.sentAt,
    /** Cevap bekleyen teklifte gönderimden bu yana geçen gün */
    daysWaiting: q.status === 'SENT' && sentDay ? daysBetween(sentDay, day) : null,
    daysLeft: q.status === 'SENT' && q.validUntil ? daysBetween(day, dayOrNull(q.validUntil)!) : null,
    decidedAt: q.decidedAt,
    decisionSource: q.decisionSource,
    convertedAt: q.convertedAt,
    orderedAt: q.orderedAt,
    urgent: q.urgent,
    contract: q.contract,
    workOrderId: q.workOrderId,
    sourceOfWorkOrder: q.sourceOf,
    createdBy: q.createdBy,
    createdAt: q.createdAt,
    version: q.version,
  };
  if (!withCost) return base;
  return { ...base, costTotal: moneyText(q.costTotal), profit: q.costTotal ? q.netTotal.minus(q.costTotal).toFixed(2) : null };
}

/** Portal (müşteri) görünümü: iç bilgi yok (maliyet, kâr, cihaz/IP, iç notlar). */
export function portalView(q: QuoteRow, day: string) {
  const t = totalsOf(q);
  const validUntil = dayOrNull(q.validUntil);
  return {
    id: q.id,
    number: q.number,
    revision: q.revision,
    displayNumber: quoteDisplayNumber(q.number, q.revision),
    type: q.type,
    status: q.status,
    customer: { id: q.customer.id, name: q.customer.name },
    building: q.building ? { id: q.building.id, name: q.building.name } : null,
    title: q.title,
    note: q.note,
    terms: q.terms,
    currency: q.currency,
    validUntil,
    sentAt: q.sentAt,
    canDecide: q.status === 'SENT' && !!validUntil && validUntil >= day,
    // Ofisin müşteri adına kaydında kaydeden personel ve iç not görünmez; yol ve onay veren (müşterinin kendi kişisi) görünür.
    decision: q.decidedAt
      ? {
          source: q.decisionSource,
          decidedAt: q.decidedAt,
          decidedBy: q.decisionSource === 'PORTAL' ? q.decidedBy : null,
          note: q.decisionSource === 'PORTAL' ? q.decisionNote : '',
          channel: q.decisionSource === 'OFFICE' ? q.decisionChannel : null,
          byName: q.decisionSource === 'OFFICE' ? q.decisionByName : '',
          byRole: q.decisionSource === 'OFFICE' ? q.decisionByRole : null,
        }
      : null,
    lines: q.lines.map((l, i) => publicLine(l, t.lines[i]!)),
    totals: publicTotals(t),
    ...workItemsView(q),
  };
}

/**
 * Teklif takip satırı (24.12.2026, docs/01 "Teklif takip"). Ayrı DTO: iç maliyet ve kâr alanı HİÇ yoktur
 * (maliyet görme izni olan istekte de). Asansör özeti teklifin asansörlerinden (başlık + kalemler).
 */
export const trackingSelect = {
  id: true,
  number: true,
  revision: true,
  type: true,
  status: true,
  title: true,
  currency: true,
  addVat: true,
  withholdingTenths: true,
  netTotal: true,
  vatTotal: true,
  grandTotal: true,
  validityDays: true,
  validUntil: true,
  sentAt: true,
  decidedAt: true,
  decisionSource: true,
  decisionNote: true,
  cancelledAt: true,
  cancelReason: true,
  createdAt: true,
  version: true,
  elevatorIds: true,
  lines: { select: { elevatorId: true } },
  customer: { select: { id: true, name: true, status: true } },
  building: { select: { id: true, name: true } },
} satisfies Prisma.QuoteSelect;
export type TrackingRow = Prisma.QuoteGetPayload<{ select: typeof trackingSelect }>;

/** Teklifin asansör kimlikleri (başlık + kalemler, tekil). */
export const trackingElevatorIds = (q: Pick<TrackingRow, 'elevatorIds' | 'lines'>) => [...new Set([...q.elevatorIds, ...q.lines.flatMap((l) => (l.elevatorId ? [l.elevatorId] : []))])];

const uniqSorted = (xs: (number | null)[]) => [...new Set(xs.filter((x): x is number => x !== null))].sort((a, b) => a - b);

export function trackingView(q: TrackingRow, elevators: Map<string, { stopCount: number | null; capacityKg: number | null }>, day: string, redLabel: RedLabel | null = null) {
  const ids = trackingElevatorIds(q);
  const known = ids.flatMap((id) => (elevators.has(id) ? [elevators.get(id)!] : []));
  const sentDay = q.sentAt ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(q.sentAt) : null;
  const waiting = q.status === 'SENT' || q.status === 'EXPIRED';
  return {
    id: q.id,
    number: q.number,
    revision: q.revision,
    displayNumber: quoteDisplayNumber(q.number, q.revision),
    type: q.type,
    status: q.status,
    title: q.title,
    customer: q.customer,
    building: q.building,
    currency: q.currency,
    addVat: q.addVat,
    totals: { grandTotal: q.grandTotal.toFixed(2), totalWithVat: q.netTotal.plus(q.vatTotal).toFixed(2), withholdingTenths: q.withholdingTenths },
    validityDays: q.validityDays,
    validUntil: dayOrNull(q.validUntil),
    createdAt: q.createdAt,
    sentAt: q.sentAt,
    daysWaiting: waiting && sentDay ? daysBetween(sentDay, day) : null,
    decidedAt: q.decidedAt,
    decisionSource: q.decisionSource,
    /** Reddedilende gerekçe (ofis notu ya da portalda yazılan) */
    rejectReason: q.status === 'REJECTED' ? q.decisionNote : null,
    cancelledAt: q.cancelledAt,
    cancelReason: q.status === 'CANCELLED' ? q.cancelReason : null,
    elevators: { count: ids.length, stops: uniqSorted(known.map((e) => e.stopCount)), capacities: uniqSorted(known.map((e) => e.capacityKg)) },
    /** Kırmızı etiketli asansörü olan revizyonda son tarih (26.12.2026). */
    redLabel,
    version: q.version,
  };
}
