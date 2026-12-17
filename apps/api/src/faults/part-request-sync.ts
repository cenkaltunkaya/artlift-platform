import { PENDING_PART_REQUEST_STATUSES, type PartRequestStatus } from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import { notifyUsers } from '../messaging/outbox.js';
import { usersWithPermission } from '../contracts/common.js';
import { vehicleDepotOf } from '../stock/depots.service.js';
import { Prisma } from '../generated/prisma/client.js';

/**
 * Ek istekler 1: acil parça talebinin durumu bağlı teklifin durumundan güncellenir. Teklif geçişleri (gönderim,
 * müşteri/ofis kararı, iptal, revizyon) bu işlevi AYNI işlem içinde çağırır; talep yoksa hiçbir şey yapmaz.
 */
export type QuoteEvent =
  | { type: 'SENT' }
  | { type: 'APPROVED' }
  | { type: 'REJECTED' }
  | { type: 'CANCELLED'; reason: string }
  | { type: 'REVISED'; newQuoteId: string };

export interface SyncContext {
  tenantId: string;
  userId: string | null;
  ip?: string;
}

/** Arızanın "Parça onayı bekliyor" rozeti: fiyat veya müşteri bekleyen talep varsa. */
export async function refreshFaultAwaitingParts(tx: Tx, faultId: string) {
  const n = await tx.faultPartRequest.count({
    where: { faultId, status: { in: [...PENDING_PART_REQUEST_STATUSES] } },
  });
  await tx.fault.update({ where: { id: faultId }, data: { awaitingParts: n > 0 } });
  return n > 0;
}

const faultInfo = {
  select: {
    id: true,
    number: true,
    status: true,
    assigneeId: true,
    elevator: { select: { name: true, building: { select: { name: true } } } },
  },
} as const;

export async function onQuoteEvent(
  tx: Tx,
  audit: AuditService,
  ctx: SyncContext,
  quoteId: string,
  event: QuoteEvent,
) {
  const r = await tx.faultPartRequest.findUnique({
    where: { quoteId },
    select: { id: true, status: true, faultId: true, requestedById: true, fault: faultInfo },
  });
  if (!r) return null;
  const now = new Date();
  let next: PartRequestStatus | null = null;
  const data: Prisma.FaultPartRequestUpdateInput = {};
  switch (event.type) {
    case 'SENT':
      if (r.status === 'AWAITING_PRICE') {
        next = 'QUOTED';
        Object.assign(data, { quotedAt: now, silentAlertAt: null });
      }
      break;
    case 'APPROVED':
    case 'REJECTED':
      if (r.status === 'QUOTED' || r.status === 'AWAITING_PRICE') {
        next = event.type;
        data.decidedAt = now;
      }
      break;
    case 'CANCELLED':
      if (r.status === 'AWAITING_PRICE' || r.status === 'QUOTED' || r.status === 'APPROVED') {
        next = 'CANCELLED';
        Object.assign(data, {
          cancelledAt: now,
          cancelReason: event.reason,
          ...(ctx.userId ? { cancelledBy: { connect: { id: ctx.userId } } } : {}),
        });
      }
      break;
    case 'REVISED':
      // Talep başına tek teklif zinciri: bağ yeni revizyona taşınır; yeni revizyon taslak olduğundan yeniden fiyat bekler.
      data.quote = { connect: { id: event.newQuoteId } };
      if (r.status === 'QUOTED' || r.status === 'REJECTED') {
        next = 'AWAITING_PRICE';
        Object.assign(data, { decidedAt: null, quotedAt: null });
      }
      break;
  }
  if (!next && event.type !== 'REVISED') return r.status;
  await tx.faultPartRequest.update({
    where: { id: r.id },
    data: { ...data, ...(next ? { status: next } : {}), version: { increment: 1 } },
  });
  await refreshFaultAwaitingParts(tx, r.faultId);
  await audit.log(tx, {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    action: 'fault_part_request.status',
    entityType: 'fault_part_request',
    entityId: r.id,
    before: { status: r.status, quoteId },
    after: {
      status: next ?? r.status,
      event: event.type,
      ...(event.type === 'REVISED' ? { quoteId: event.newQuoteId } : {}),
    },
    ip: ctx.ip,
  });

  // Teknisyene karar bildirimi (arıza açıksa). Anlık bildirimde kişi adı/telefon yok: arıza no + bina/asansör.
  const f = r.fault;
  const open = f.status !== 'RESOLVED' && f.status !== 'CANCELLED';
  const tech = f.assigneeId ?? r.requestedById;
  const payload = {
    faultId: f.id,
    number: f.number,
    building: f.elevator.building.name,
    elevator: f.elevator.name,
  };
  if (next === 'APPROVED' && open) {
    await notifyUsers(tx, ctx.tenantId, [tech], 'fault.parts_approved', payload);
    await warnIfNotInVehicle(tx, ctx.tenantId, r.id, quoteId, tech, payload);
  }
  if (next === 'REJECTED' && open)
    await notifyUsers(tx, ctx.tenantId, [tech], 'fault.parts_rejected', payload);
  return next ?? r.status;
}

/**
 * Onaylanan parça teknisyenin aracında yoksa (veya yetmiyorsa) ofise "Parça araçta yok — depodan transfer edin" uyarısı
 * (stok hareketi yetkisi olanlara). Teknisyenin aracı yoksa kapanışta merkez depodan düşer; uyarı gerekmez.
 */
async function warnIfNotInVehicle(
  tx: Tx,
  tenantId: string,
  requestId: string,
  quoteId: string,
  techId: string,
  payload: Record<string, unknown>,
) {
  const depot = await vehicleDepotOf(tx, techId);
  if (!depot) return;
  const lines = await tx.quoteLine.findMany({
    where: { quoteId, materialId: { not: null } },
    select: { materialId: true, quantity: true },
  });
  if (!lines.length) return;
  const need = new Map<string, Prisma.Decimal>();
  for (const l of lines)
    need.set(l.materialId!, (need.get(l.materialId!) ?? new Prisma.Decimal(0)).plus(l.quantity));
  const have = new Map(
    (
      await tx.stockBalance.findMany({
        where: { depotId: depot.id, materialId: { in: [...need.keys()] } },
        select: { materialId: true, quantity: true },
      })
    ).map((b) => [b.materialId, b.quantity]),
  );
  const missing = [...need.entries()]
    .filter(([id, q]) => (have.get(id) ?? new Prisma.Decimal(0)).lt(q))
    .map(([id]) => id);
  if (!missing.length) return;
  const office = await usersWithPermission(tx, 'stock.move');
  await notifyUsers(tx, tenantId, office, 'fault.parts_not_in_vehicle', {
    ...payload,
    partRequestId: requestId,
    depot: depot.name,
    count: missing.length,
  });
}
