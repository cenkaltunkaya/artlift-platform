import type { Tx } from '../db/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import { Prisma } from '../generated/prisma/client.js';

/**
 * Onaylanan ek teklif (quote.work_order_id dolu): malzeme kalemleri iş emrinin malzeme ihtiyacına eklenir ve teklif
 * "İşe dönüştü" olur. Onay işlemiyle aynı transaction içinde çağrılır (portal veya ofis kararı). İş emri teslim
 * edilmiş/iptal edilmişse kalemler eklenmez, teklif onaylı kalır. Onaylanmayan ek teklifin kalemleri hiç eklenmez.
 */
export async function applyApprovedExtraQuote(tx: Tx, audit: AuditService, ctx: { tenantId: string; userId: string | null; ip?: string }, quoteId: string) {
  const q = await tx.quote.findUnique({
    where: { id: quoteId },
    select: {
      id: true,
      number: true,
      status: true,
      workOrderId: true,
      lines: { select: { materialId: true, quantity: true, unitCost: true }, orderBy: { position: 'asc' } },
      workOrder: { select: { id: true, status: true, number: true } },
    },
  });
  if (!q?.workOrder || q.status !== 'APPROVED') return null;
  if (q.workOrder.status === 'DELIVERED' || q.workOrder.status === 'CANCELLED') return null;
  const added: { materialId: string; quantity: string }[] = [];
  for (const l of q.lines) {
    if (!l.materialId) continue;
    await upsertQuoted(tx, ctx.tenantId, q.workOrder.id, l.materialId, l.quantity, l.unitCost);
    added.push({ materialId: l.materialId, quantity: l.quantity.toString() });
  }
  await tx.quote.update({ where: { id: q.id }, data: { status: 'CONVERTED', convertedAt: new Date(), version: { increment: 1 } } });
  // Malzeme ihtiyacı değişti: eksik bildirimi yeniden değerlendirilsin.
  await tx.workOrder.update({ where: { id: q.workOrder.id }, data: { materialWarnedAt: null, version: { increment: 1 } } });
  await audit.log(tx, {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    action: 'workorder.extra_quote_applied',
    entityType: 'work_order',
    entityId: q.workOrder.id,
    after: { quoteId: q.id, number: q.number, materials: added },
    ip: ctx.ip,
  });
  return { workOrderId: q.workOrder.id, added };
}

/** İhtiyaç satırına teklif miktarı ekler (malzeme başına tek satır). */
export async function upsertQuoted(tx: Tx, tenantId: string, workOrderId: string, materialId: string, quantity: Prisma.Decimal, unitCost: Prisma.Decimal | null) {
  const existing = await tx.workOrderMaterial.findUnique({ where: { workOrderId_materialId: { workOrderId, materialId } } });
  if (existing) {
    await tx.workOrderMaterial.update({
      where: { id: existing.id },
      data: { quotedQty: existing.quotedQty.plus(quantity), outOfQuote: false, unitCost: existing.unitCost ?? unitCost, updatedAt: new Date() },
    });
  } else {
    await tx.workOrderMaterial.create({ data: { tenantId, workOrderId, materialId, quotedQty: quantity, unitCost } });
  }
}
