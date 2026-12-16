import { weekStartOf } from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';
import { days1, leaveBalance, money, staffBalance, staffCash, toDay, todayIso, ZERO } from './common.js';

export type OffboardingItem =
  | { key: 'OPEN_ASSETS'; count: number; items: { assignmentId: string; number: string; asset: string }[] }
  | { key: 'ADVANCE_DEBT'; amount: string }
  | { key: 'OWED_TO_STAFF'; amount: string }
  | { key: 'PENDING_EXPENSES'; count: number }
  | { key: 'STAFF_CASH'; amount: string }
  | { key: 'VEHICLE_STOCK'; depots: { id: string; name: string; lines: number }[] }
  | { key: 'FUTURE_ON_CALL'; weeks: string[] }
  | { key: 'REMAINING_LEAVE'; days: string };

/**
 * İşten ayrılış kontrol listesi (B.1): arşive almadan önce gösterilir. Engel değil uyarıdır; arşive alan gerekçe yazar.
 * Kalan izin günü bilgi amaçlıdır (çıkışta ücreti ödenir).
 */
export async function offboardingChecklist(tx: Tx, userId: string): Promise<OffboardingItem[]> {
  const out: OffboardingItem[] = [];
  const open = await tx.assetAssignment.findMany({ where: { userId, returnedAt: null }, select: { id: true, number: true, asset: { select: { name: true } } } });
  if (open.length) out.push({ key: 'OPEN_ASSETS', count: open.length, items: open.map((a) => ({ assignmentId: a.id, number: a.number, asset: a.asset.name })) });
  const bal = await staffBalance(tx, userId);
  if (bal.gt(ZERO)) out.push({ key: 'ADVANCE_DEBT', amount: money(bal)! });
  if (bal.lt(ZERO)) out.push({ key: 'OWED_TO_STAFF', amount: money(bal.negated())! });
  const pending = await tx.expense.count({ where: { userId, status: 'SUBMITTED' } });
  if (pending) out.push({ key: 'PENDING_EXPENSES', count: pending });
  const cash = await staffCash(tx, userId);
  if (cash && !cash.balance.isZero()) out.push({ key: 'STAFF_CASH', amount: money(cash.balance)! });
  const depots = await tx.depot.findMany({ where: { userId, archivedAt: null }, select: { id: true, name: true } });
  if (depots.length) {
    const lines = await tx.stockBalance.groupBy({ by: ['depotId'], where: { depotId: { in: depots.map((d) => d.id) }, quantity: { not: 0 } }, _count: { _all: true } });
    const byDepot = new Map(lines.map((l) => [l.depotId, l._count._all]));
    const withStock = depots.filter((d) => (byDepot.get(d.id) ?? 0) > 0).map((d) => ({ ...d, lines: byDepot.get(d.id)! }));
    if (withStock.length) out.push({ key: 'VEHICLE_STOCK', depots: withStock });
  }
  const weeks = await tx.onCallWeek.findMany({ where: { userId, weekStart: { gte: toDay(weekStartOf(todayIso())) } }, select: { weekStart: true }, orderBy: { weekStart: 'asc' } });
  if (weeks.length) out.push({ key: 'FUTURE_ON_CALL', weeks: weeks.map((w) => w.weekStart.toISOString().slice(0, 10)) });
  const leave = await leaveBalance(tx, userId);
  if (leave.gt(ZERO)) out.push({ key: 'REMAINING_LEAVE', days: days1(leave)! });
  return out;
}
