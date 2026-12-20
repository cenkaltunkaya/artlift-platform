import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { createMaterialSchema, formatMaterialCode, MATERIAL_LABELS_MAX, materialLabelsSchema, materialListSchema, searchWords, updateMaterialSchema } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { reserveSequence } from '../db/document-sequence.js';
import { Errors } from '../common/errors.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { dec, money, qty, ZERO, type Dec } from './ledger.js';
import { canViewCost, canViewPurchasePrice, depotRef, materialSearch, materialSelect, materialView } from './views.js';
import { onOrderQuantities } from './purchase-orders.service.js';

type CreateInput = z.output<typeof createMaterialSchema>;
type UpdateInput = z.output<typeof updateMaterialSchema>;
type ListQuery = z.output<typeof materialListSchema>;
type LabelsQuery = z.output<typeof materialLabelsSchema>;

export const MATERIAL_SEQUENCE = 'MATERIAL';

/** Toplam ve depolardaki (araçlar hariç; kritik seviye bununla karşılaştırılır) miktar. */
export async function materialStock(tx: Tx, ids: string[]): Promise<Map<string, { total: Dec; central: Dec }>> {
  const map = new Map<string, { total: Dec; central: Dec }>();
  if (!ids.length) return map;
  const rows = await tx.$queryRaw<{ material_id: string; total: string; central: string }[]>`
    SELECT b.material_id, sum(b.quantity)::text AS total, coalesce(sum(b.quantity) FILTER (WHERE d.type = 'CENTRAL'), 0)::text AS central
    FROM stock_balance b JOIN depot d ON d.id = b.depot_id
    WHERE b.material_id = ANY(${ids}::uuid[]) AND d.archived_at IS NULL
    GROUP BY b.material_id`;
  for (const r of rows) map.set(r.material_id, { total: dec(r.total), central: dec(r.central) });
  return map;
}

const NO_STOCK = { total: ZERO, central: ZERO };

/**
 * Malzemelerin son (iptal edilmemiş) stok girişi: tedarikçi, tarih ve birim alış fiyatı.
 * Kritik stok / sipariş listesi için. Fiyat iç bilgidir; yalnız maliyet yetkisiyle yanıta girer.
 */
export async function lastPurchases(tx: Tx, ids: string[]) {
  const map = new Map<string, { supplier: string | null; at: Date; unitCost: Dec | null }>();
  if (!ids.length) return map;
  const rows = await tx.$queryRaw<{ material_id: string; supplier: string | null; at: Date; unit_cost: string | null }[]>`
    SELECT DISTINCT ON (l.material_id) l.material_id, mv.supplier, mv.created_at AS at, l.unit_cost::text AS unit_cost
    FROM stock_movement_line l JOIN stock_movement mv ON mv.id = l.movement_id
    WHERE l.material_id = ANY(${ids}::uuid[]) AND mv.type = 'IN'
      AND mv.reversed_by_id IS NULL AND mv.reversal_of_id IS NULL
    ORDER BY l.material_id, mv.created_at DESC`;
  for (const r of rows) map.set(r.material_id, { supplier: r.supplier, at: r.at, unitCost: r.unit_cost === null ? null : dec(r.unit_cost) });
  return map;
}

/**
 * Boş kod için sıradaki MZ-0001 biçimli kodları ayırır. Elle girilmiş aynı kod varsa
 * o numara atlanır (sıra tablosu; numara sunucuda üretilir).
 */
export async function allocateMaterialCodes(tx: Tx, tenantId: string, count: number, taken: Set<string>): Promise<string[]> {
  const codes: string[] = [];
  for (let guard = 0; codes.length < count && guard < 50; guard++) {
    const need = count - codes.length;
    const first = await reserveSequence(tx, tenantId, MATERIAL_SEQUENCE, need);
    for (let i = 0; i < need; i++) {
      const code = formatMaterialCode(first + i);
      if (!taken.has(code.toUpperCase())) {
        codes.push(code);
        taken.add(code.toUpperCase());
      }
    }
  }
  if (codes.length < count) throw Errors.conflict('MATERIAL_CODE_TAKEN');
  return codes;
}

/**
 * Kategori serbest yazılır; "Kapı" ile "kapı " iki ayrı kategori olmasın diye boşluk sadeleşir ve büyük-küçük harf farkıyla
 * var olan kategori yazımı kullanılır (ilk yazılan yazım kalır). `known` verilirse içe aktarmada satırlar arasında da birleşir.
 */
export async function canonicalCategories(tx: Tx, values: (string | null | undefined)[]): Promise<Map<string, string>> {
  const key = (v: string) => v.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
  const rows = await tx.material.findMany({ where: { category: { not: null } }, select: { category: true }, distinct: ['category'], orderBy: { createdAt: 'asc' } });
  const byKey = new Map<string, string>();
  for (const r of rows) if (!byKey.has(key(r.category!))) byKey.set(key(r.category!), r.category!.trim().replace(/\s+/g, ' '));
  const out = new Map<string, string>();
  for (const v of values) {
    if (!v?.trim()) continue;
    const k = key(v);
    if (!byKey.has(k)) byKey.set(k, v.trim().replace(/\s+/g, ' '));
    out.set(v, byKey.get(k)!);
  }
  return out;
}

@Injectable()
export class MaterialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list(auth: AuthContext, q: ListQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.MaterialWhereInput = {
        ...(q.archived === 'all' ? {} : q.archived === 'true' ? { archivedAt: { not: null } } : { archivedAt: null }),
        ...(q.category ? { category: { equals: q.category, mode: 'insensitive' } } : {}),
        AND: searchWords(q.q).map((w) => ({ search: { contains: w } })),
      };
      if (q.belowCritical) where.id = { in: await this.belowCriticalIds(tx) };
      const desc = q.sort.startsWith('-');
      const key = q.sort.replace('-', '') as 'name' | 'code' | 'quantity';
      let page: { items: Prisma.MaterialGetPayload<{ select: typeof materialSelect }>[]; nextCursor: string | null };
      if (key === 'quantity') {
        // Toplam miktar hesaplanan bir değer: eşleşen tüm kayıtlar sıralanır, sayfa sırası imleçte (konum) taşınır.
        const all = await tx.material.findMany({ where, select: { id: true, name: true } });
        // Kritik görünümde sütun yalnız depolardaki miktarı gösterir; sıralama da ona göre.
        const stock = await materialStock(tx, all.map((m) => m.id));
        const amount = (id: string) => { const s = stock.get(id) ?? NO_STOCK; return q.belowCritical ? s.central : s.total; };
        all.sort((a, b) => {
          const d = amount(a.id).comparedTo(amount(b.id));
          return (desc ? -d : d) || a.name.localeCompare(b.name, 'tr') || a.id.localeCompare(b.id);
        });
        const offset = Math.max(0, Number.parseInt(q.cursor ?? '0', 10) || 0);
        const slice = all.slice(offset, offset + q.limit).map((m) => m.id);
        const rows = await tx.material.findMany({ where: { id: { in: slice } }, select: materialSelect });
        const byId = new Map(rows.map((r) => [r.id, r]));
        page = { items: slice.map((id) => byId.get(id)!), nextCursor: offset + q.limit < all.length ? String(offset + q.limit) : null };
      } else {
        const dir = desc ? 'desc' : 'asc';
        const rows = await tx.material.findMany({
          where,
          select: materialSelect,
          orderBy: key === 'code' ? [{ code: dir }, { id: 'asc' }] : [{ name: dir }, { id: 'asc' }],
          take: q.limit + 1,
          ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
        });
        page = toPage(rows, q.limit);
      }
      const ids = page.items.map((m) => m.id);
      const totals = await materialStock(tx, ids);
      const last = await lastPurchases(tx, ids);
      const onOrder = await onOrderQuantities(tx, ids);
      const withCost = canViewCost(auth);
      const withPurchase = canViewPurchasePrice(auth);
      return {
        ...page,
        items: page.items.map((m) => {
          const l = last.get(m.id);
          const lastPurchase = l ? { supplier: l.supplier, at: l.at, ...(withCost ? { unitCost: money(l.unitCost) } : {}) } : null;
          const view = materialView(m, totals.get(m.id) ?? NO_STOCK, withCost, withPurchase);
          const ordered = onOrder.get(m.id) ?? null;
          // Açık siparişte gelmesi beklenen miktar eksikten düşülür: verilmiş sipariş ikinci kez önerilmez.
          const shortage = view.shortage === null ? null : dec(view.shortage).minus(ordered ?? ZERO);
          const orderQuantity =
            shortage === null ? null : !shortage.greaterThan(0) ? 0 : qty(m.reorderQuantity && m.reorderQuantity.greaterThan(shortage) ? m.reorderQuantity : shortage);
          return { ...view, orderQuantity, onOrderQuantity: qty(ordered), lastPurchase };
        }),
      };
    });
  }

  /** Toplam miktarı kritik seviyenin altında olan malzemeler. */
  private async belowCriticalIds(tx: Tx): Promise<string[]> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT m.id FROM material m
      LEFT JOIN (
        SELECT b.material_id, sum(b.quantity) AS total
        FROM stock_balance b JOIN depot d ON d.id = b.depot_id AND d.archived_at IS NULL AND d.type = 'CENTRAL'
        GROUP BY b.material_id
      ) t ON t.material_id = m.id
      WHERE m.critical_level IS NOT NULL AND coalesce(t.total, 0) < m.critical_level`;
    return rows.map((r) => r.id);
  }

  categories(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.material.findMany({ where: { archivedAt: null, category: { not: null } }, select: { category: true }, distinct: ['category'], orderBy: { category: 'asc' } });
      // Eski kayıtlarda kalan yazım farkları süzgeçte tek seçenek görünür (süzgeç zaten harf farkı gözetmez).
      const seen = new Set<string>();
      return rows
        .map((r) => r.category!.trim().replace(/\s+/g, ' '))
        .filter((c) => {
          const k = c.toLocaleLowerCase('tr');
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
    });
  }

  /**
   * Tedarikçi adları (stok girişinde otomatik tamamlama): iptal edilmemiş girişlerdeki ve malzeme kartlarındaki
   * varsayılan tedarikçiler; büyük-küçük harf farkı tek ad sayılır, en son kullanılan önce.
   */
  suppliers(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.$queryRaw<{ name: string }[]>`
        SELECT name FROM (
          -- Tedarikçi kartları önce (kartın adı doğru yazımdır)
          SELECT trim(name) AS name, 'infinity'::timestamptz AS at FROM supplier WHERE archived_at IS NULL
          UNION ALL
          SELECT trim(supplier), created_at FROM purchase_order
          UNION ALL
          SELECT trim(supplier), created_at FROM stock_movement
          WHERE type = 'IN' AND supplier IS NOT NULL AND trim(supplier) <> '' AND reversed_by_id IS NULL
          UNION ALL
          SELECT trim(default_supplier), updated_at FROM material
          WHERE archived_at IS NULL AND default_supplier IS NOT NULL AND trim(default_supplier) <> ''
        ) s
        GROUP BY name ORDER BY max(at) DESC LIMIT 300`;
      const seen = new Set<string>();
      return rows.map((r) => r.name).filter((n) => {
        const k = n.toLocaleLowerCase('tr');
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    });
  }

  /**
   * QR etiketi ya da barkod okutulunca: önce malzeme kodu (büyük-küçük harf farkı yok), sonra barkod (aynen).
   * Arşivdeki malzeme de bulunur (sayımda rafta duruyor olabilir); yanıt listedeki satırla aynı biçimdedir.
   */
  byCode(auth: AuthContext, raw: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const code = raw.trim();
      if (!code || code.length > 100) throw Errors.notFound();
      const order: Prisma.MaterialOrderByWithRelationInput[] = [{ archivedAt: { sort: 'desc', nulls: 'first' } }, { code: 'asc' }];
      const m =
        (await tx.material.findFirst({ where: { code: { equals: code, mode: 'insensitive' } }, select: materialSelect, orderBy: order })) ??
        (await tx.material.findFirst({ where: { barcode: code }, select: materialSelect, orderBy: order }));
      if (!m) throw Errors.notFound();
      const totals = await materialStock(tx, [m.id]);
      return materialView(m, totals.get(m.id) ?? NO_STOCK, canViewCost(auth), canViewPurchasePrice(auth));
    });
  }

  /** Raf etiketi (QR) için kod, ad, birim ve raf yeri: seçilen malzemeler ya da arama/kategori süzgeci; yalnız etkin olanlar. */
  labels(auth: AuthContext, q: LabelsQuery) {
    return this.prisma.tx(auth.tenantId, (tx) =>
      tx.material.findMany({
        where: {
          archivedAt: null,
          ...(q.ids ? { id: { in: q.ids } } : {}),
          ...(q.category ? { category: { equals: q.category, mode: 'insensitive' } } : {}),
          AND: searchWords(q.q).map((w) => ({ search: { contains: w } })),
        },
        select: { id: true, code: true, name: true, unit: true, shelfLocation: true, category: true },
        orderBy: [{ shelfLocation: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }],
        take: MATERIAL_LABELS_MAX,
      }),
    );
  }

  /** Ayrıntı: depo bazında bakiyeler. */
  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const m = await tx.material.findUnique({ where: { id }, select: materialSelect });
      if (!m) throw Errors.notFound();
      const balances = await tx.stockBalance.findMany({
        where: { materialId: id, depot: { archivedAt: null } },
        select: { quantity: true, depot: { select: { ...depotRef.select, isDefault: true } } },
      });
      balances.sort((a, b) => Number(b.depot.isDefault) - Number(a.depot.isDefault) || a.depot.type.localeCompare(b.depot.type) || a.depot.name.localeCompare(b.depot.name, 'tr'));
      const total = balances.reduce((s, b) => s.plus(b.quantity), ZERO);
      const central = balances.filter((b) => b.depot.type === 'CENTRAL').reduce((s, b) => s.plus(b.quantity), ZERO);
      const withCost = canViewCost(auth);
      return {
        ...materialView(m, { total, central }, withCost),
        balances: balances.map((b) => {
          const row = { depot: b.depot, quantity: qty(b.quantity)! };
          return withCost ? { ...row, value: m.purchasePrice ? money(m.purchasePrice.times(b.quantity.isNegative() ? ZERO : b.quantity)) : null } : row;
        }),
      };
    });
  }

  create(auth: AuthContext, input: CreateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const data = this.costGuard(auth, input);
      if (data.category) data.category = (await canonicalCategories(tx, [data.category])).get(data.category)!;
      let code = data.code;
      if (code) await this.assertCodeFree(tx, code);
      else code = (await allocateMaterialCodes(tx, auth.tenantId, 1, await this.takenAutoCodes(tx)))[0]!;
      const created = await this.catchCode(
        tx.material.create({
          data: { tenantId: auth.tenantId, ...data, code, search: materialSearch({ ...data, code }) },
          select: materialSelect,
        }),
      );
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'material.create', entityType: 'material', entityId: created.id, after: created, ip });
      return materialView(created, NO_STOCK, canViewCost(auth));
    });
  }

  update(auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.material.findUnique({ where: { id }, select: materialSelect });
      if (!before) throw Errors.notFound();
      if (before.version !== input.version) throw Errors.versionConflict();
      const { version: _v, ...rest } = input;
      const data = this.costGuard(auth, rest);
      if (data.category) data.category = (await canonicalCategories(tx, [data.category])).get(data.category)!;
      // Kod boşaltılamaz (malzeme kodu her zaman var); boş gönderilirse değişmez.
      if (data.code === null) delete data.code;
      if (data.code && data.code.toUpperCase() !== before.code.toUpperCase()) await this.assertCodeFree(tx, data.code);
      const merged = { ...before, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) } as typeof before;
      const after = await this.catchCode(
        tx.material.update({
          where: { id },
          data: { ...data, code: data.code ?? undefined, search: materialSearch(merged), version: { increment: 1 } },
          select: materialSelect,
        }),
      );
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'material.update', entityType: 'material', entityId: id, before, after, ip });
      const totals = await materialStock(tx, [id]);
      return materialView(after, totals.get(id) ?? NO_STOCK, canViewCost(auth));
    });
  }

  /** Malzeme silinmez, arşivlenir; arşivdeki malzeme yeni giriş/transferde ve saha listesinde görünmez. */
  setArchived(auth: AuthContext, id: string, archived: boolean, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.material.findUnique({ where: { id }, select: materialSelect });
      if (!before) throw Errors.notFound();
      const totals = await materialStock(tx, [id]);
      if (Boolean(before.archivedAt) === archived) return materialView(before, totals.get(id) ?? NO_STOCK, canViewCost(auth));
      const after = await tx.material.update({ where: { id }, data: { archivedAt: archived ? new Date() : null, version: { increment: 1 } }, select: materialSelect });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: archived ? 'material.archive' : 'material.restore',
        entityType: 'material',
        entityId: id,
        before: { archivedAt: before.archivedAt },
        after: { archivedAt: after.archivedAt },
        ip,
      });
      return materialView(after, totals.get(id) ?? NO_STOCK, canViewCost(auth));
    });
  }

  /** Alış fiyatını yalnızca maliyet görebilen yazar; diğerlerinden gelen değer yok sayılır. */
  private costGuard<T extends { purchasePrice?: number | null }>(auth: AuthContext, input: T): T {
    if (canViewCost(auth)) return input;
    const { purchasePrice: _p, ...rest } = input;
    return rest as T;
  }

  private async takenAutoCodes(tx: Tx) {
    const rows = await tx.material.findMany({ where: { code: { startsWith: 'MZ-', mode: 'insensitive' } }, select: { code: true } });
    return new Set(rows.map((r) => r.code.toUpperCase()));
  }

  private async assertCodeFree(tx: Tx, code: string) {
    if (await tx.material.count({ where: { code: { equals: code, mode: 'insensitive' } } })) throw Errors.conflict('MATERIAL_CODE_TAKEN');
  }

  private async catchCode<T>(p: Promise<T>): Promise<T> {
    try {
      return await p;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw Errors.conflict('MATERIAL_CODE_TAKEN');
      throw e;
    }
  }
}
