import { v7 as uuidv7 } from 'uuid';
import { istanbulDate } from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { Prisma } from '../generated/prisma/client.js';

/** @db.Date ↔ "2026-12-30" */
export const toDay = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const dayText = (d: Date) => d.toISOString().slice(0, 10);
export const dayOrNull = (d: Date | null | undefined) => (d ? dayText(d) : null);
/** Para metin olarak döner ("1250.50"). */
export const moneyText = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toFixed(2));
export const today = () => istanbulDate(new Date());

export const userRef = { select: { id: true, firstName: true, lastName: true } } as const;

/** İzni (rolü üzerinden) olan aktif personel + firma yetkilileri (bildirim alıcıları). */
export async function usersWithPermission(tx: Tx, permission: string): Promise<string[]> {
  const rows = await tx.user.findMany({
    where: {
      AND: [
        staffWhere,
        { roleAssignments: { some: { role: { archivedAt: null, OR: [{ systemKey: 'owner' }, { permissions: { some: { permission } } }] } } } },
      ],
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export async function notifyUsers(tx: Tx, tenantId: string, userIds: string[], type: string, data: Record<string, unknown>) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  await tx.notification.createMany({
    data: ids.map((userId) => ({ id: uuidv7(), tenantId, userId, type, title: `notifications.${type}`, data: data as Prisma.InputJsonValue })),
  });
}

/**
 * Asansörün belirli bir günde (Türkiye saatine göre) geçerli aylık bakım ücreti.
 * Sözleşme o gün kapsıyorsa (başlangıç ≤ gün ≤ bitiş, fesih günü dahil, çıkarılma gününden önce)
 * o güne kadar geçerli olan son fiyat; ilk fiyatın tarihi başlangıçtan sonraysa ilk fiyat.
 * Sözleşme yoksa null (çağıran geçiş dönemi için Liftdesk değerine düşer).
 */
export async function contractPriceOn(tx: Tx, elevatorId: string, day: string): Promise<{ price: Prisma.Decimal; currency: string; contractId: string } | null> {
  const rows = await tx.$queryRaw<{ monthly_price: string; currency: string; contract_id: string }[]>`
    SELECT p.monthly_price::text AS monthly_price, p.currency, c.id AS contract_id
    FROM contract_price p
    JOIN contract_elevator ce ON ce.id = p.contract_elevator_id
    JOIN contract c ON c.id = ce.contract_id
    WHERE ce.elevator_id = ${elevatorId}::uuid
      AND c.status IN ('ACTIVE', 'EXPIRED', 'TERMINATED')
      AND c.start_date <= ${day}::date AND c.end_date >= ${day}::date
      AND (c.terminated_on IS NULL OR c.terminated_on >= ${day}::date)
      AND (ce.removed_on IS NULL OR ce.removed_on > ${day}::date)
    ORDER BY c.start_date DESC,
             CASE WHEN p.valid_from <= ${day}::date THEN 0 ELSE 1 END,
             CASE WHEN p.valid_from <= ${day}::date THEN p.valid_from END DESC NULLS LAST,
             p.valid_from ASC
    LIMIT 1`;
  const r = rows[0];
  return r ? { price: new Prisma.Decimal(r.monthly_price), currency: r.currency, contractId: r.contract_id } : null;
}

/** Sözleşme satırının bir gündeki fiyatı (yüklenmiş fiyat listesinden). */
export function priceAt<T extends { validFrom: Date; monthlyPrice: Prisma.Decimal }>(prices: T[], day: string): T | null {
  const sorted = [...prices].sort((a, b) => a.validFrom.getTime() - b.validFrom.getTime());
  let found: T | null = null;
  for (const p of sorted) if (dayText(p.validFrom) <= day) found = p;
  return found ?? sorted[0] ?? null;
}
