import type { Tx } from '../db/prisma.service.js';
import { notifyUsers } from '../messaging/outbox.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { Prisma } from '../generated/prisma/client.js';

type Dec = Prisma.Decimal;
const qty3 = (d: Dec) => Number(d.toFixed(3));

/** Stok uyarılarını alacak kişiler: firma sahibi ve `stock.manage` yetkisi olanlar (yetkisi geri alınmış olanlar hariç). */
export async function stockManagerIds(tx: Tx): Promise<string[]> {
  const users = await tx.user.findMany({
    where: {
      ...staffWhere,
      OR: [
        { roleAssignments: { some: { role: { archivedAt: null, systemKey: 'owner' } } } },
        { roleAssignments: { some: { role: { archivedAt: null, permissions: { some: { permission: 'stock.manage' } } } } } },
        { permissionOverrides: { some: { permission: 'stock.manage', effect: 'GRANT' } } },
      ],
    },
    select: {
      id: true,
      roleAssignments: { select: { role: { select: { systemKey: true } } } },
      permissionOverrides: { where: { permission: 'stock.manage' }, select: { effect: true } },
    },
  });
  return users
    .filter((u) => u.roleAssignments.some((a) => a.role.systemKey === 'owner') || !u.permissionOverrides.some((o) => o.effect === 'REVOKE'))
    .map((u) => u.id);
}

/**
 * 19.12.2026 (kullanıcı denemesi): bir hareket malzemenin depolardaki (araçlar hariç) stokunu kritik seviyenin ALTINA indirdiyse
 * (önce ≥ kritik, sonra < kritik) stok sorumlularına tek bildirim. Zaten kritik altındaysa tekrar yazılmaz.
 * `deltas`: bu hareketin depo/malzeme başına değişimi; yalnız merkez depolardakiler sayılır (merkezden araca transfer düşüştür).
 */
export async function notifyBelowCritical(
  tx: Tx,
  tenantId: string,
  movement: { id: string; number: string },
  deltas: { depotId: string; materialId: string; delta: Dec }[],
) {
  // Cenk 19.12.2026: kritik seviye yalnız depolardaki (merkez) stokla karşılaştırılır; araca transfer depoyu azaltır.
  const depotIds = [...new Set(deltas.map((d) => d.depotId))];
  const central = new Set((await tx.depot.findMany({ where: { id: { in: depotIds }, type: 'CENTRAL' }, select: { id: true } })).map((d) => d.id));
  const netDelta = new Map<string, Dec>();
  for (const d of deltas) if (central.has(d.depotId)) netDelta.set(d.materialId, (netDelta.get(d.materialId) ?? new Prisma.Decimal(0)).plus(d.delta));
  const falling = [...netDelta.entries()].filter(([, d]) => d.isNegative()).map(([id]) => id);
  if (!falling.length) return;
  const rows = await tx.$queryRaw<{ id: string; code: string; name: string; unit: string; critical: string; total: string }[]>`
    SELECT m.id, m.code, m.name, m.unit, m.critical_level::text AS critical, coalesce(t.total, 0)::text AS total
    FROM material m
    LEFT JOIN (
      SELECT b.material_id, sum(b.quantity) AS total
      FROM stock_balance b JOIN depot d ON d.id = b.depot_id AND d.archived_at IS NULL AND d.type = 'CENTRAL'
      WHERE b.material_id = ANY(${falling}::uuid[])
      GROUP BY b.material_id
    ) t ON t.material_id = m.id
    WHERE m.id = ANY(${falling}::uuid[]) AND m.archived_at IS NULL AND m.critical_level IS NOT NULL`;
  const crossed = rows.filter((r) => {
    const after = new Prisma.Decimal(r.total);
    const before = after.minus(netDelta.get(r.id)!);
    const critical = new Prisma.Decimal(r.critical);
    return !before.lessThan(critical) && after.lessThan(critical);
  });
  if (!crossed.length) return;
  const ids = await stockManagerIds(tx);
  if (!ids.length) return;
  const items = crossed.map((r) => ({ materialId: r.id, code: r.code, name: r.name, unit: r.unit, quantity: qty3(new Prisma.Decimal(r.total)), criticalLevel: qty3(new Prisma.Decimal(r.critical)) }));
  await notifyUsers(tx, tenantId, ids, 'stock.below_critical', {
    material: items.map((i) => i.name).join(', '),
    count: items.length,
    movementId: movement.id,
    number: movement.number,
    items,
    url: '/stock/materials?belowCritical=true',
  });
}
