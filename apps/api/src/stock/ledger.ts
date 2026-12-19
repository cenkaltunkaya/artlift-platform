import { HttpStatus } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { StockMovementType } from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';
import { nextDocumentNumber } from '../db/document-sequence.js';
import { AppError } from '../common/errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { notifyBelowCritical } from './alerts.js';

export const Decimal = Prisma.Decimal;
export type Dec = Prisma.Decimal;
export const ZERO = new Prisma.Decimal(0);
export const dec = (v: number | string | Prisma.Decimal) => new Prisma.Decimal(v.toString());
/** API yanıtlarında miktar sayı olarak döner (3 ondalık). */
export const qty = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : Number(d.toFixed(3)));
/** Para metin olarak döner ("1250.50"): kayan nokta yuvarlaması olmasın. */
export const money = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : d.toFixed(2));

export const MOVEMENT_SEQUENCE = 'STOCK_MOVEMENT';
export const MOVEMENT_PREFIX = 'SH';

export interface BalanceKey {
  depotId: string;
  materialId: string;
}
const keyOf = (k: BalanceKey) => `${k.materialId}|${k.depotId}`;

/**
 * Bakiyeleri kilitler (yoksa 0 ile açar) ve mevcut miktarları döner.
 * Kilit sırası malzeme, sonra depo kimliğine göredir: eşzamanlı iki hareket birbirini kilitlemez (deadlock yok).
 */
export async function lockBalances(tx: Tx, tenantId: string, keys: BalanceKey[]): Promise<Map<string, Dec>> {
  const uniq = [...new Map(keys.map((k) => [keyOf(k), k])).values()].sort((a, b) =>
    a.materialId === b.materialId ? a.depotId.localeCompare(b.depotId) : a.materialId.localeCompare(b.materialId),
  );
  const result = new Map<string, Dec>();
  if (!uniq.length) return result;
  const ids = uniq.map(() => uuidv7());
  const depots = uniq.map((k) => k.depotId);
  const materials = uniq.map((k) => k.materialId);
  await tx.$executeRaw`
    INSERT INTO stock_balance (id, tenant_id, depot_id, material_id, quantity, updated_at)
    SELECT i, ${tenantId}::uuid, d, m, 0, now()
    FROM unnest(${ids}::uuid[], ${depots}::uuid[], ${materials}::uuid[]) AS v(i, d, m)
    ON CONFLICT (tenant_id, depot_id, material_id) DO NOTHING`;
  const rows = await tx.$queryRaw<{ depot_id: string; material_id: string; quantity: unknown }[]>`
    SELECT b.depot_id, b.material_id, b.quantity::text AS quantity
    FROM stock_balance b
    JOIN unnest(${depots}::uuid[], ${materials}::uuid[]) AS v(d, m) ON b.depot_id = v.d AND b.material_id = v.m
    ORDER BY b.material_id, b.depot_id
    FOR UPDATE OF b`;
  for (const r of rows) result.set(keyOf({ depotId: r.depot_id, materialId: r.material_id }), dec(String(r.quantity)));
  return result;
}

export const balanceOf = (locked: Map<string, Dec>, k: BalanceKey) => locked.get(keyOf(k)) ?? ZERO;

export interface LedgerLine extends BalanceKey {
  /** İmzalı değişim: giriş +, çıkış − */
  quantity: Dec;
  unitCost?: Dec | null;
  expectedQuantity?: Dec | null;
  countedQuantity?: Dec | null;
}

export interface PostMovementInput {
  tenantId: string;
  userId: string;
  type: StockMovementType;
  sourceDepotId?: string | null;
  targetDepotId?: string | null;
  reason?: string;
  supplier?: string | null;
  documentNo?: string | null;
  refType?: string | null;
  refId?: string | null;
  reversalOfId?: string | null;
  lines: LedgerLine[];
  /** Kapalıyken azalan satır bakiyeyi eksiye düşüremez (eksi stok ayarı kapalı). Saha kullanımında hep false. */
  enforceNonNegative: boolean;
  /** Hata mesajında malzeme adı için. */
  materialNames?: Map<string, { code: string; name: string }>;
}

export interface NegativeBalance extends BalanceKey {
  quantity: Dec;
}

/**
 * Hareketi ve satırlarını yazar, bakiyeleri aynı işlemde günceller. Bakiye = satırların toplamı.
 * Dönen `crossedNegative`: bu hareketle sıfır veya üstünden eksiye düşen bakiyeler (uyarı için).
 */
export async function postMovement(tx: Tx, input: PostMovementInput) {
  const deltas = new Map<string, { key: BalanceKey; delta: Dec }>();
  for (const l of input.lines) {
    const k = keyOf(l);
    const cur = deltas.get(k);
    deltas.set(k, { key: { depotId: l.depotId, materialId: l.materialId }, delta: (cur?.delta ?? ZERO).plus(l.quantity) });
  }
  const locked = await lockBalances(tx, input.tenantId, [...deltas.values()].map((d) => d.key));

  const crossedNegative: NegativeBalance[] = [];
  for (const { key, delta } of deltas.values()) {
    const before = balanceOf(locked, key);
    const after = before.plus(delta);
    if (delta.isNegative() && after.isNegative()) {
      if (input.enforceNonNegative) {
        const m = input.materialNames?.get(key.materialId);
        throw new AppError(HttpStatus.CONFLICT, 'INSUFFICIENT_STOCK', {
          meta: { materialId: key.materialId, depotId: key.depotId, code: m?.code, name: m?.name, available: qty(before), requested: qty(delta.negated()) },
        });
      }
      if (!before.isNegative()) crossedNegative.push({ ...key, quantity: after });
    }
  }

  const changed = [...deltas.values()].filter((d) => !d.delta.isZero());
  if (changed.length) {
    await tx.$executeRaw`
      UPDATE stock_balance b SET quantity = b.quantity + v.q, updated_at = now()
      FROM unnest(${changed.map((c) => c.key.depotId)}::uuid[], ${changed.map((c) => c.key.materialId)}::uuid[], ${changed.map((c) => c.delta.toString())}::numeric[]) AS v(d, m, q)
      WHERE b.tenant_id = ${input.tenantId}::uuid AND b.depot_id = v.d AND b.material_id = v.m`;
  }

  // Aşama 13: çıkış ve kullanım satırlarına o anki alış fiyatı yazılır (kârlılık raporu "o günkü maliyet"le hesaplar;
  // sonradan alış fiyatı değişse de geçmiş maliyet değişmez). Alış fiyatı boşsa satır boş kalır ("maliyet eksik").
  if (input.type === 'OUT' || input.type === 'USAGE') {
    const need = [...new Set(input.lines.filter((l) => l.quantity.isNegative() && l.unitCost === undefined).map((l) => l.materialId))];
    if (need.length) {
      const prices = new Map((await tx.material.findMany({ where: { id: { in: need } }, select: { id: true, purchasePrice: true } })).map((m) => [m.id, m.purchasePrice]));
      for (const l of input.lines) if (l.quantity.isNegative() && l.unitCost === undefined) l.unitCost = prices.get(l.materialId) ?? null;
    }
  }

  const number = await nextDocumentNumber(tx, input.tenantId, MOVEMENT_SEQUENCE, MOVEMENT_PREFIX);
  const movement = await tx.stockMovement.create({
    data: {
      tenantId: input.tenantId,
      number,
      type: input.type,
      sourceDepotId: input.sourceDepotId ?? null,
      targetDepotId: input.targetDepotId ?? null,
      reason: input.reason ?? '',
      supplier: input.supplier ?? null,
      documentNo: input.documentNo ?? null,
      refType: input.refType ?? null,
      refId: input.refId ?? null,
      reversalOfId: input.reversalOfId ?? null,
      createdById: input.userId,
    },
  });
  await tx.stockMovementLine.createMany({
    data: input.lines.map((l) => ({
      id: uuidv7(),
      tenantId: input.tenantId,
      movementId: movement.id,
      materialId: l.materialId,
      depotId: l.depotId,
      quantity: l.quantity,
      unitCost: l.unitCost ?? null,
      expectedQuantity: l.expectedQuantity ?? null,
      countedQuantity: l.countedQuantity ?? null,
    })),
  });
  // Kritik seviyenin altına inen malzeme için stok sorumlularına bildirim (tüm hareket türleri: çıkış, kullanım, sayım...).
  const net = new Map<string, Dec>();
  for (const { key, delta } of deltas.values()) net.set(key.materialId, (net.get(key.materialId) ?? ZERO).plus(delta));
  await notifyBelowCritical(tx, input.tenantId, movement, net);
  return { movement, crossedNegative };
}
