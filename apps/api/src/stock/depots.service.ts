import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { createDepotSchema, depotListSchema, updateDepotSchema } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { money, qty, ZERO, type Dec } from './ledger.js';
import { canViewCost, depotSelect, type DepotRow } from './views.js';

type CreateInput = z.output<typeof createDepotSchema>;
type UpdateInput = z.output<typeof updateDepotSchema>;
type ListQuery = z.output<typeof depotListSchema>;

interface DepotStats {
  itemCount: number;
  negativeCount: number;
  value: Dec;
}

/** Teknisyenin aktif araç deposu. */
export function vehicleDepotOf(tx: Tx, userId: string) {
  return tx.depot.findFirst({ where: { type: 'VEHICLE', userId, archivedAt: null }, select: { id: true, name: true, plate: true } });
}

/** Varsayılan merkez depo (firma kurulurken açılır). */
export function defaultDepot(tx: Tx) {
  return tx.depot.findFirst({ where: { isDefault: true, archivedAt: null }, select: { id: true, name: true, plate: true } });
}

@Injectable()
export class DepotsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list(auth: AuthContext, q: ListQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.depot.findMany({
        where: { ...(q.archived === 'all' ? {} : q.archived === 'true' ? { archivedAt: { not: null } } : { archivedAt: null }), ...(q.type ? { type: q.type } : {}) },
        select: depotSelect,
        orderBy: [{ isDefault: 'desc' }, { type: 'asc' }, { name: 'asc' }],
      });
      const stats = await this.stats(tx, rows.map((r) => r.id));
      return rows.map((d) => this.view(auth, d, stats.get(d.id)));
    });
  }

  /** Depo ayrıntısı ve içindeki malzemeler (miktarı sıfır olmayanlar). */
  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const d = await tx.depot.findUnique({ where: { id }, select: depotSelect });
      if (!d) throw Errors.notFound();
      return { ...this.view(auth, d, (await this.stats(tx, [id])).get(id)), items: await depotItems(tx, id, canViewCost(auth)) };
    });
  }

  create(auth: AuthContext, input: CreateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const userId = input.type === 'VEHICLE' ? input.userId! : null;
      if (userId) await this.assertVehicleFree(tx, userId);
      const created = await this.catchVehicle(
        tx.depot.create({
          data: { tenantId: auth.tenantId, type: input.type, name: input.name, userId, plate: input.plate ?? null, note: input.note ?? null },
          select: depotSelect,
        }),
      );
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'depot.create', entityType: 'depot', entityId: created.id, after: created, ip });
      return this.view(auth, created, undefined);
    });
  }

  update(auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.depot.findUnique({ where: { id }, select: { ...depotSelect, userId: true } });
      if (!before) throw Errors.notFound();
      if (before.version !== input.version) throw Errors.versionConflict();
      const data: Prisma.DepotUncheckedUpdateInput = { version: { increment: 1 } };
      if (input.name !== undefined) data.name = input.name;
      if (input.plate !== undefined) data.plate = input.plate;
      if (input.note !== undefined) data.note = input.note;
      if (input.userId !== undefined && before.type === 'VEHICLE') {
        if (!input.userId) throw Errors.badRequest('STAFF_NOT_FOUND');
        if (input.userId !== before.userId) {
          if (!before.archivedAt) await this.assertVehicleFree(tx, input.userId);
          else await this.assertStaff(tx, input.userId);
          data.userId = input.userId;
        }
      }
      if (input.isDefault && !before.isDefault) {
        if (before.type !== 'CENTRAL' || before.archivedAt) throw Errors.badRequest('DEPOT_DEFAULT_CENTRAL_ONLY');
        await tx.depot.updateMany({ where: { isDefault: true }, data: { isDefault: false, version: { increment: 1 } } });
        data.isDefault = true;
      }
      const after = await this.catchVehicle(tx.depot.update({ where: { id }, data, select: depotSelect }));
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'depot.update', entityType: 'depot', entityId: id, before, after, ip });
      return this.view(auth, after, (await this.stats(tx, [id])).get(id));
    });
  }

  /** Depo silinmez; yalnızca boşken arşivlenir. Varsayılan merkez depo arşivlenmez. */
  setArchived(auth: AuthContext, id: string, archived: boolean, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.depot.findUnique({ where: { id }, select: { ...depotSelect, userId: true } });
      if (!before) throw Errors.notFound();
      if (Boolean(before.archivedAt) !== archived) {
        if (archived) {
          if (before.isDefault) throw Errors.conflict('DEPOT_DEFAULT_LOCKED');
          const nonZero = await tx.stockBalance.count({ where: { depotId: id, quantity: { not: 0 } } });
          if (nonZero) throw Errors.conflict('DEPOT_HAS_STOCK');
        } else if (before.type === 'VEHICLE' && before.userId) {
          await this.assertVehicleFree(tx, before.userId);
        }
        await this.catchVehicle(tx.depot.update({ where: { id }, data: { archivedAt: archived ? new Date() : null, version: { increment: 1 } } }));
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.userId,
          action: archived ? 'depot.archive' : 'depot.restore',
          entityType: 'depot',
          entityId: id,
          before: { archivedAt: before.archivedAt },
          after: { archived },
          ip,
        });
      }
      const d = await tx.depot.findUniqueOrThrow({ where: { id }, select: depotSelect });
      return this.view(auth, d, (await this.stats(tx, [id])).get(id));
    });
  }

  private view(auth: AuthContext, d: DepotRow, s: DepotStats | undefined) {
    const base = { ...d, itemCount: s?.itemCount ?? 0, negativeCount: s?.negativeCount ?? 0 };
    return canViewCost(auth) ? { ...base, stockValue: money(s?.value ?? ZERO) } : base;
  }

  private async stats(tx: Tx, ids: string[]) {
    const map = new Map<string, DepotStats>();
    if (!ids.length) return map;
    const rows = await tx.$queryRaw<{ depot_id: string; items: bigint; negatives: bigint; value: string }[]>`
      SELECT b.depot_id,
             count(*) FILTER (WHERE b.quantity <> 0) AS items,
             count(*) FILTER (WHERE b.quantity < 0) AS negatives,
             coalesce(sum(greatest(b.quantity, 0) * coalesce(m.purchase_price, 0)), 0)::text AS value
      FROM stock_balance b JOIN material m ON m.id = b.material_id
      WHERE b.depot_id = ANY(${ids}::uuid[])
      GROUP BY b.depot_id`;
    for (const r of rows) map.set(r.depot_id, { itemCount: Number(r.items), negativeCount: Number(r.negatives), value: new Prisma.Decimal(r.value) });
    return map;
  }

  private async assertStaff(tx: Tx, userId: string) {
    if (!(await tx.user.count({ where: { ...staffWhere, id: userId } }))) throw Errors.badRequest('STAFF_NOT_FOUND');
  }

  private async assertVehicleFree(tx: Tx, userId: string) {
    await this.assertStaff(tx, userId);
    if (await vehicleDepotOf(tx, userId)) throw Errors.conflict('DEPOT_USER_HAS_VEHICLE');
  }

  private async catchVehicle<T>(p: Promise<T>): Promise<T> {
    try {
      return await p;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw Errors.conflict('DEPOT_USER_HAS_VEHICLE');
      throw e;
    }
  }
}

/** Depodaki malzemeler; maliyet yalnızca yetkiliye. */
export async function depotItems(tx: Tx, depotId: string, withCost: boolean) {
  const rows = await tx.stockBalance.findMany({
    where: { depotId, quantity: { not: 0 } },
    select: { quantity: true, material: { select: { id: true, code: true, name: true, unit: true, category: true, brand: true, criticalLevel: true, archivedAt: true, purchasePrice: true } } },
  });
  rows.sort((a, b) => a.material.name.localeCompare(b.material.name, 'tr'));
  return rows.map(({ quantity, material: { purchasePrice, criticalLevel, ...m } }) => {
    const item = { material: { ...m, criticalLevel: qty(criticalLevel) }, quantity: qty(quantity)! };
    return withCost ? { ...item, value: purchasePrice ? money(purchasePrice.times(quantity.isNegative() ? ZERO : quantity)) : null } : item;
  });
}
