import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  createSupplierSchema,
  partnerLookupSchema,
  supplierContactSchema,
  supplierListSchema,
  supplierNameKey,
  updateSupplierContactSchema,
  updateSupplierSchema,
  searchWords,
} from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { canViewCost, userRef } from './views.js';
import { orderSelect, orderView, receivedMap } from './purchase-orders.service.js';

type CreateInput = z.output<typeof createSupplierSchema>;
type UpdateInput = z.output<typeof updateSupplierSchema>;
type ListQuery = z.output<typeof supplierListSchema>;
type ContactInput = z.output<typeof supplierContactSchema>;
type ContactUpdate = z.output<typeof updateSupplierContactSchema>;

const contactSelect = { id: true, name: true, department: true, phone: true, email: true, version: true } satisfies Prisma.SupplierContactSelect;
const DEPT_ORDER = ['TECHNICAL', 'SALES', 'ACCOUNTING', 'MANAGEMENT', 'OTHER'];
const byDept = <T extends { department: string; name: string }>(a: T, b: T) =>
  DEPT_ORDER.indexOf(a.department) - DEPT_ORDER.indexOf(b.department) || a.name.localeCompare(b.name, 'tr');

/**
 * Serbest yazılmış tedarikçi adını karşılaştırma biçimi (SQL): kırpılmış, boşluklar teke inmiş, küçük harf.
 * İki taraf da veritabanında aynı işlevle küçültülür; "İ/ı" gibi harfler iki tarafta aynı davranır.
 */
const norm = (col: Prisma.Sql) => Prisma.sql`lower(regexp_replace(btrim(${col}), '\\s+', ' ', 'g'))`;
const normValue = (v: string) => Prisma.sql`lower(regexp_replace(btrim(${v}::text), '\\s+', ' ', 'g'))`;

const supplierSelect = {
  id: true,
  name: true,
  contactName: true,
  phone: true,
  email: true,
  taxOffice: true,
  taxNumber: true,
  address: true,
  note: true,
  kind: true,
  district: true,
  website: true,
  iban: true,
  archivedAt: true,
  createdAt: true,
  version: true,
} satisfies Prisma.SupplierSelect;
type SupplierRow = Prisma.SupplierGetPayload<{ select: typeof supplierSelect }>;

/** Siparişte/girişte yazılan ada uyan tedarikçi kartı (arşivdeki dahil). */
export async function supplierByName(tx: Tx, name: string | null | undefined) {
  if (!name?.trim()) return null;
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM supplier WHERE ${norm(Prisma.sql`name`)} = ${normValue(name)} LIMIT 1`;
  if (!rows[0]) return null;
  return tx.supplier.findUnique({ where: { id: rows[0].id }, select: { id: true, name: true, contactName: true, phone: true, email: true, archivedAt: true } });
}

@Injectable()
export class SuppliersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Kartlar ve kartı açılmamış adlar (girişlerde, malzeme kartlarında ve siparişlerde yazılıp kartı olmayanlar):
   * ofis eski adlardan tek tuşla kart açabilsin.
   */
  list(auth: AuthContext, q: ListQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const words = searchWords(q.q);
      const rows = await tx.supplier.findMany({
        where: {
          ...(q.archived === 'all' ? {} : q.archived === 'true' ? { archivedAt: { not: null } } : { archivedAt: null }),
          ...(q.kind ? { kind: q.kind } : {}),
          AND: words.map((w) => ({
            OR: [
              { name: { contains: w, mode: 'insensitive' } },
              { contactName: { contains: w, mode: 'insensitive' } },
              { phone: { contains: w } },
              { contacts: { some: { archivedAt: null, OR: [{ name: { contains: w, mode: 'insensitive' } }, { phone: { contains: w } }] } } },
            ],
          })),
        },
        select: supplierSelect,
        orderBy: { name: 'asc' },
        take: 500,
      });
      const stats = await this.stats(tx);
      const items = rows.map((r) => ({ ...r, ...(stats.get(supplierNameKey(r.name)) ?? { openOrders: 0, lastPurchaseAt: null, materialCount: 0 }) }));
      let unlinked: { name: string; openOrders: number; lastPurchaseAt: Date | null; materialCount: number }[] = [];
      if (q.archived !== 'true' && !q.kind) {
        const all = await tx.supplier.findMany({ select: { name: true } });
        const carded = new Set(all.map((s) => supplierNameKey(s.name)));
        unlinked = [...stats.entries()]
          .filter(([k]) => !carded.has(k))
          .map(([, v]) => v)
          .filter((v) => words.every((w) => v.name.toLocaleLowerCase('tr').includes(w.toLocaleLowerCase('tr'))))
          .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
      }
      return { items, unlinked };
    });
  }

  /** Ad anahtarına göre: açık sipariş sayısı, son giriş tarihi, varsayılan tedarikçisi olduğu malzeme sayısı. */
  private async stats(tx: Tx) {
    const rows = await tx.$queryRaw<{ name: string; kind: string; n: number; at: Date | null }[]>`
      SELECT min(btrim(supplier)) AS name, 'order' AS kind, count(*)::int AS n, NULL::timestamptz AS at, ${norm(Prisma.sql`supplier`)} AS k
      FROM purchase_order WHERE closed_at IS NULL AND btrim(supplier) <> '' GROUP BY k
      UNION ALL
      SELECT min(btrim(supplier)), 'in', count(*)::int, max(created_at), ${norm(Prisma.sql`supplier`)} AS k
      FROM stock_movement WHERE type = 'IN' AND reversed_by_id IS NULL AND supplier IS NOT NULL AND btrim(supplier) <> '' GROUP BY k
      UNION ALL
      SELECT min(btrim(default_supplier)), 'material', count(*)::int, NULL, ${norm(Prisma.sql`default_supplier`)} AS k
      FROM material WHERE archived_at IS NULL AND default_supplier IS NOT NULL AND btrim(default_supplier) <> '' GROUP BY k`;
    const out = new Map<string, { name: string; openOrders: number; lastPurchaseAt: Date | null; materialCount: number }>();
    for (const r of rows) {
      const key = supplierNameKey(r.name);
      const cur = out.get(key) ?? { name: r.name, openOrders: 0, lastPurchaseAt: null, materialCount: 0 };
      if (r.kind === 'order') cur.openOrders += r.n;
      if (r.kind === 'in') cur.lastPurchaseAt = r.at;
      if (r.kind === 'material') cur.materialCount += r.n;
      out.set(key, cur);
    }
    // "Açık" sipariş: kapatılmamış; tamamı gelmiş olanlar da sayılır mı? Kart listesinde yalnız ipucu, ayrıntıda durumla gösterilir.
    return out;
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const s = await tx.supplier.findUnique({ where: { id }, select: supplierSelect });
      if (!s) throw Errors.notFound();
      return this.detail(tx, auth, s);
    });
  }

  private async detail(tx: Tx, auth: AuthContext, s: SupplierRow) {
    const withCost = canViewCost(auth);
    const orderIds = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM purchase_order WHERE ${norm(Prisma.sql`supplier`)} = ${normValue(s.name)} ORDER BY id DESC LIMIT 30`;
    const orders = orderIds.length ? await tx.purchaseOrder.findMany({ where: { id: { in: orderIds.map((o) => o.id) } }, select: orderSelect, orderBy: { id: 'desc' } }) : [];
    const received = await receivedMap(tx, orders.map((o) => o.id));
    const movementIds = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM stock_movement WHERE type = 'IN' AND deleted_at IS NULL AND ${norm(Prisma.sql`supplier`)} = ${normValue(s.name)} ORDER BY id DESC LIMIT 30`;
    const movements = movementIds.length
      ? await tx.stockMovement.findMany({
          where: { id: { in: movementIds.map((m) => m.id) } },
          select: { id: true, number: true, documentNo: true, reversedById: true, createdAt: true, createdBy: userRef, purchaseOrder: { select: { id: true, number: true } }, _count: { select: { lines: true } } },
          orderBy: { id: 'desc' },
        })
      : [];
    const materialIds = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM material WHERE archived_at IS NULL AND ${norm(Prisma.sql`default_supplier`)} = ${normValue(s.name)} ORDER BY name LIMIT 200`;
    const materials = materialIds.length
      ? await tx.material.findMany({ where: { id: { in: materialIds.map((m) => m.id) } }, select: { id: true, code: true, name: true, unit: true }, orderBy: { name: 'asc' } })
      : [];
    const contacts = (await tx.supplierContact.findMany({ where: { supplierId: s.id, archivedAt: null }, select: contactSelect })).sort(byDept);
    // Firmayla ilgili görevler (görev yöneticisi görür; açıklar önce, son 30).
    const tasks = auth.permissions.has('task.manage')
      ? await tx.task.findMany({
          where: { partnerId: s.id, deletedAt: null, archivedAt: null, parentId: null },
          select: { id: true, title: true, status: true, dueAt: true, allDay: true, priority: true, completedAt: true, assignee: { select: { firstName: true, lastName: true } } },
          orderBy: [{ status: 'desc' }, { dueAt: { sort: 'asc', nulls: 'last' } }, { id: 'desc' }],
          take: 30,
        })
      : null;
    return {
      ...s,
      contacts,
      tasks: tasks?.map(({ assignee, ...t }) => ({ ...t, assigneeName: `${assignee.firstName} ${assignee.lastName}`.trim() })) ?? null,
      orders: orders.map((o) => {
        const v = orderView(o, received, withCost);
        return { id: v.id, number: v.number, status: v.status, expectedDate: v.expectedDate, overdue: v.overdue, createdAt: v.createdAt, lineCount: v.lineCount, receivedLineCount: v.receivedLineCount, ...(withCost ? { total: v.total, currency: v.currency } : {}) };
      }),
      movements: movements.map(({ _count, ...m }) => ({ ...m, lineCount: _count.lines })),
      materials,
    };
  }

  create(auth: AuthContext, input: CreateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const key = supplierNameKey(input.name);
      if (await tx.supplier.findFirst({ where: { nameKey: key }, select: { id: true } })) throw Errors.conflict('SUPPLIER_NAME_TAKEN');
      const created = await tx.supplier.create({
        data: {
          tenantId: auth.tenantId,
          name: input.name.trim().replace(/\s+/g, ' '),
          nameKey: key,
          contactName: input.contactName ?? null,
          phone: input.phone ?? null,
          email: input.email ?? null,
          taxOffice: input.taxOffice ?? null,
          taxNumber: input.taxNumber ?? null,
          address: input.address ?? null,
          note: input.note ?? null,
          kind: input.kind ?? 'SUPPLIER',
          district: input.district ?? null,
          website: input.website ?? null,
          iban: input.iban ?? null,
        },
        select: supplierSelect,
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'supplier.create', entityType: 'supplier', entityId: created.id, after: created, ip });
      return this.detail(tx, auth, created);
    });
  }

  /** Ad değişirse aynı adı taşıyan malzeme kartları ve siparişler de yeni adı alır (stok girişleri geçmiş kayıttır, değişmez). */
  update(auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.supplier.findUnique({ where: { id }, select: supplierSelect });
      if (!before) throw Errors.notFound();
      if (before.version !== input.version) throw Errors.versionConflict();
      const data: Prisma.SupplierUpdateInput = { version: { increment: 1 } };
      let renamed: string | null = null;
      if (input.name !== undefined) {
        const name = input.name.trim().replace(/\s+/g, ' ');
        const key = supplierNameKey(name);
        if (key !== supplierNameKey(before.name) && (await tx.supplier.findFirst({ where: { nameKey: key, id: { not: id } }, select: { id: true } }))) {
          throw Errors.conflict('SUPPLIER_NAME_TAKEN');
        }
        if (name !== before.name) renamed = name;
        data.name = name;
        data.nameKey = key;
      }
      for (const k of ['contactName', 'phone', 'email', 'taxOffice', 'taxNumber', 'address', 'note', 'district', 'website', 'iban'] as const) if (input[k] !== undefined) data[k] = input[k];
      if (input.kind) data.kind = input.kind;
      const after = await tx.supplier.update({ where: { id }, data, select: supplierSelect });
      let carried = { materials: 0, orders: 0 };
      if (renamed) {
        const m = await tx.$executeRaw`
          UPDATE material SET default_supplier = ${renamed}, version = version + 1
          WHERE ${norm(Prisma.sql`default_supplier`)} = ${normValue(before.name)}`;
        const o = await tx.$executeRaw`
          UPDATE purchase_order SET supplier = ${renamed}, version = version + 1
          WHERE ${norm(Prisma.sql`supplier`)} = ${normValue(before.name)}`;
        carried = { materials: m, orders: o };
      }
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'supplier.update', entityType: 'supplier', entityId: id, before, after: { ...after, ...(renamed ? { carried } : {}) }, ip });
      return this.detail(tx, auth, after);
    });
  }

  setArchived(auth: AuthContext, id: string, archived: boolean, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.supplier.findUnique({ where: { id }, select: supplierSelect });
      if (!before) throw Errors.notFound();
      const after = await tx.supplier.update({ where: { id }, data: { archivedAt: archived ? new Date() : null, version: { increment: 1 } }, select: supplierSelect });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: archived ? 'supplier.archive' : 'supplier.restore', entityType: 'supplier', entityId: id, before: { archivedAt: before.archivedAt }, after: { name: after.name, archivedAt: after.archivedAt }, ip });
      return this.detail(tx, auth, after);
    });
  }

  // ---------- Kişiler (24.12.2026) ----------

  addContact(auth: AuthContext, supplierId: string, input: ContactInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const s = await tx.supplier.findUnique({ where: { id: supplierId }, select: { id: true } });
      if (!s) throw Errors.notFound();
      const c = await tx.supplierContact.create({
        data: { tenantId: auth.tenantId, supplierId, name: input.name, department: input.department, phone: input.phone ?? null, email: input.email ?? null },
        select: contactSelect,
      });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'supplier.contact_add', entityType: 'supplier', entityId: supplierId, after: c, ip });
      return c;
    });
  }

  updateContact(auth: AuthContext, supplierId: string, contactId: string, input: ContactUpdate, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.supplierContact.findFirst({ where: { id: contactId, supplierId, archivedAt: null }, select: contactSelect });
      if (!before) throw Errors.notFound();
      if (before.version !== input.version) throw Errors.versionConflict();
      const data: Prisma.SupplierContactUpdateInput = { version: { increment: 1 } };
      if (input.name !== undefined) data.name = input.name;
      if (input.department !== undefined) data.department = input.department;
      if (input.phone !== undefined) data.phone = input.phone;
      if (input.email !== undefined) data.email = input.email;
      const after = await tx.supplierContact.update({ where: { id: contactId }, data, select: contactSelect });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'supplier.contact_update', entityType: 'supplier', entityId: supplierId, before, after, ip });
      return after;
    });
  }

  /** Kişi kaldırma: kayıt silinmez, arşivlenir. */
  archiveContact(auth: AuthContext, supplierId: string, contactId: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.supplierContact.findFirst({ where: { id: contactId, supplierId, archivedAt: null }, select: contactSelect });
      if (!before) throw Errors.notFound();
      await tx.supplierContact.update({ where: { id: contactId }, data: { archivedAt: new Date(), version: { increment: 1 } } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'supplier.contact_remove', entityType: 'supplier', entityId: supplierId, before, ip });
      return { ok: true };
    });
  }

  // ---------- Görevden arama ve hızlı ekleme (24.12.2026) ----------

  /** Görev formundaki "Çözüm ortağı" kutusu: ad ile arar (arşivdekiler hariç). IBAN/vergi bilgisi dönmez. */
  lookup(auth: AuthContext, q: z.output<typeof partnerLookupSchema>) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const words = searchWords(q.q);
      const items = await tx.supplier.findMany({
        where: { archivedAt: null, AND: words.map((w) => ({ name: { contains: w, mode: 'insensitive' as const } })) },
        select: { id: true, name: true, kind: true, phone: true },
        orderBy: { name: 'asc' },
        take: 12,
      });
      return { items };
    });
  }

  /** "Ekle": yalnız adla kart açar; aynı ad varsa (arşivde değilse) o kart döner. */
  quickCreate(auth: AuthContext, name: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const clean = name.trim().replace(/\s+/g, ' ');
      const key = supplierNameKey(clean);
      const existing = await tx.supplier.findFirst({ where: { nameKey: key }, select: { id: true, name: true, kind: true, phone: true, archivedAt: true } });
      if (existing) {
        if (existing.archivedAt) throw Errors.conflict('SUPPLIER_NAME_TAKEN');
        const { archivedAt: _a, ...rest } = existing;
        return rest;
      }
      const created = await tx.supplier.create({ data: { tenantId: auth.tenantId, name: clean, nameKey: key }, select: { id: true, name: true, kind: true, phone: true } });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'supplier.create', entityType: 'supplier', entityId: created.id, after: { ...created, source: 'task' }, ip });
      return created;
    });
  }
}
