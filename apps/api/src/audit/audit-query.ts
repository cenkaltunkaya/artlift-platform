import { istanbulDayStart, type AuditListQuery } from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { toPage } from '../common/pagination.js';

const DAY_MS = 86_400_000;

/**
 * Kayıt numarasından kayıt kimlikleri: belge numaralı tablolar ve kodlu kartlar (asansör, malzeme, cari).
 * Tam eşleşme (büyük/küçük harf farkı yok); kısmi numara binlerce kayda yayılmasın.
 */
async function idsByNumber(tx: Tx, raw: string): Promise<string[]> {
  const n = { equals: raw, mode: 'insensitive' as const };
  const pick = { select: { id: true }, take: 50 } as const;
  const groups = await Promise.all([
    tx.fault.findMany({ where: { number: n }, ...pick }),
    tx.maintenance.findMany({ where: { number: n }, ...pick }),
    tx.quote.findMany({ where: { number: n }, ...pick }),
    tx.contract.findMany({ where: { number: n }, ...pick }),
    tx.workOrder.findMany({ where: { number: n }, ...pick }),
    tx.inspection.findMany({ where: { number: n }, ...pick }),
    tx.stockMovement.findMany({ where: { number: n }, ...pick }),
    tx.payment.findMany({ where: { number: n }, ...pick }),
    tx.accountEntry.findMany({ where: { number: n }, ...pick }),
    tx.leaveRequest.findMany({ where: { number: n }, ...pick }),
    tx.advance.findMany({ where: { number: n }, ...pick }),
    tx.expense.findMany({ where: { number: n }, ...pick }),
    tx.assetAssignment.findMany({ where: { number: n }, ...pick }),
    tx.elevator.findMany({ where: { code: n }, ...pick }),
    tx.material.findMany({ where: { code: n }, ...pick }),
    tx.customer.findMany({ where: { code: n }, ...pick }),
  ]);
  return [...new Set(groups.flat().map((r) => r.id))];
}

/** Süzgeçlerden sorgu koşulu (liste ucu ve Excel aynı koşulu kullanır). */
export async function auditWhere(tx: Tx, q: AuditListQuery): Promise<Prisma.AuditLogWhereInput> {
  const where: Prisma.AuditLogWhereInput = {
    ...(q.entityType ? { entityType: q.entityType } : {}),
    ...(q.entityId ? { entityId: q.entityId } : {}),
    ...(q.userId ? { userId: q.userId } : {}),
  };
  if (q.from || q.to) {
    where.createdAt = {
      ...(q.from ? { gte: istanbulDayStart(q.from) } : {}),
      ...(q.to ? { lt: new Date(istanbulDayStart(q.to).getTime() + DAY_MS) } : {}),
    };
  }
  if (q.number) {
    const upper = q.number.toUpperCase();
    // Kaydın kendisi ya da numarası kayıt içeriğinde yazan işlem (ör. silinmiş/ters kayıt, makbuz numarası).
    where.OR = [
      { entityId: { in: await idsByNumber(tx, q.number) } },
      { after: { path: ['number'], equals: upper } },
      { before: { path: ['number'], equals: upper } },
    ];
  }
  return where;
}

/** İşlem geçmişi sayfası: en yeniden eskiye, kişinin adıyla. */
export async function auditPage(tx: Tx, q: AuditListQuery) {
  const rows = await tx.auditLog.findMany({
    where: await auditWhere(tx, q),
    orderBy: { id: 'desc' },
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  });
  const userIds = [...new Set(rows.map((r) => r.userId).filter((v): v is string => !!v))];
  const users = await tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true } });
  const names = new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`]));
  return toPage(
    rows.map((r) => ({ ...r, userName: r.userId ? (names.get(r.userId) ?? null) : null })),
    q.limit,
  );
}

/** Kayıt içeriğinde yazan belge numarası (Excel'deki "Kayıt no" sütunu). */
export function auditRecordNumber(r: { before: unknown; after: unknown }): string | null {
  for (const v of [r.after, r.before]) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const n = (v as Record<string, unknown>).number ?? (v as Record<string, unknown>).code;
      if (typeof n === 'string' && n) return n;
    }
  }
  return null;
}
