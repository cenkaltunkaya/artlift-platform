import type { Prisma } from '../generated/prisma/client.js';

/** Ek istekler 1: acil parça talebi görünümleri. Saha (teknisyen) görünümünde fiyat/maliyet/teklif bilgisi yoktur. */
export const userRef = { select: { id: true, firstName: true, lastName: true } } as const;
const lineSelect = {
  id: true,
  position: true,
  materialId: true,
  name: true,
  quantity: true,
  unit: true,
} as const;

/** Saha görünümünün alanları. */
export const fieldSelect = {
  id: true,
  faultId: true,
  status: true,
  requestedAt: true,
  receivedAt: true,
  note: true,
  photoFileIds: true,
  late: true,
  quotedAt: true,
  decidedAt: true,
  cancelledAt: true,
  cancelReason: true,
  installedAt: true,
  version: true,
  quoteId: true,
  requestedById: true,
  requestedBy: userRef,
  lines: { select: lineSelect, orderBy: { position: 'asc' } },
} satisfies Prisma.FaultPartRequestSelect;
export type FieldRow = Prisma.FaultPartRequestGetPayload<{ select: typeof fieldSelect }>;

export const qtyNum = (d: Prisma.Decimal) => Number(d.toFixed(3));

/**
 * Teknisyen (saha) görünümü: fiyat, maliyet, tutar ve teklif bilgisi YOK (ayrı DTO; mimari C.3).
 * Durum canlı görünür: Fiyat bekliyor → Müşteriye gönderildi → Onaylandı / Reddedildi.
 */
export function fieldView(r: FieldRow) {
  return {
    id: r.id,
    faultId: r.faultId,
    status: r.status,
    requestedAt: r.requestedAt,
    receivedAt: r.receivedAt,
    note: r.note,
    photoFileIds: r.photoFileIds,
    late: r.late,
    quotedAt: r.quotedAt,
    decidedAt: r.decidedAt,
    cancelledAt: r.cancelledAt,
    cancelReason: r.cancelReason,
    installedAt: r.installedAt,
    requestedBy: r.requestedBy,
    lines: r.lines.map((l) => ({
      id: l.id,
      position: l.position,
      materialId: l.materialId,
      name: l.name,
      quantity: qtyNum(l.quantity),
      unit: l.unit,
    })),
    version: r.version,
  };
}
