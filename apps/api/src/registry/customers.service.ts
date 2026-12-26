import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { createCustomerSchema, registryListSchema, searchKey, updateCustomerSchema, type ContactKind } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { AccountService } from '../account/account.service.js';
import { balancesOf, D, money } from '../account/ledger.js';
import { PORTAL_AUTO_TYPES, PortalService } from '../portal/portal.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { buildingSearch, customerSearch, customerSelect, customerStatusWhere, searchWhere } from './views.js';
import { SearchWatchService } from '../field/search-watch.service.js';
import { customerScopeWhere, limitCustomerView, ownCustomerIds, requireScopedSearch } from '../field/assigned-scope.js';
import { resolveContact } from './contacts.service.js';

type CreateInput = z.output<typeof createCustomerSchema>;
type UpdateInput = z.output<typeof updateCustomerSchema>;
type ListQuery = z.output<typeof registryListSchema>;

export function archivedWhere(archived: ListQuery['archived']) {
  return archived === 'all' ? {} : archived === 'true' ? { archivedAt: { not: null } } : { archivedAt: null };
}

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly account: AccountService,
    private readonly portal: PortalService,
    private readonly searchWatch: SearchWatchService,
  ) {}

  async list(auth: AuthContext, q: ListQuery) {
    // Ar-Ge tur 8 (22.12): teknisyen cari listesine göz atamaz, yalnız arar.
    requireScopedSearch(auth, q.q);
    if (!q.cursor) await this.searchWatch.record(auth, q.q);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      // Aşama 14: teknisyen (ASSIGNED) yalnız işlerinin carilerini görür.
      const where: Prisma.CustomerWhereInput = { ...archivedWhere(q.archived), ...customerStatusWhere({ customerStatus: q.customerStatus }), ...(q.management ? { isManagementCompany: true } : {}), AND: [...searchWhere(q.q), await customerScopeWhere(tx, auth)] };
      // Sütuna göre sıralama (ekran-masaustu-saha-04). Bina/asansör sayısı hesaplanan değerdir: eşleşen carilerin
      // sayıları alınıp bellekte sıralanır (cari sayısı binlerle sınırlı), sayfa imleci son satırın kimliğidir.
      const desc = q.sort?.startsWith('-') ?? false;
      const sortKey = q.sort?.replace(/^-/, '') ?? 'name';
      const dir = desc ? 'desc' : 'asc';
      let rows;
      if (sortKey === 'buildings' || sortKey === 'elevators') {
        const all = await tx.customer.findMany({ where, select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
        const n = await this.counts(tx, all.map((c) => c.id));
        const val = (id: string) => (sortKey === 'buildings' ? n.get(id)?.buildingCount : n.get(id)?.elevatorCount) ?? 0;
        const ordered = all.map((c, i) => ({ id: c.id, v: val(c.id), i })).sort((a, b) => (desc ? b.v - a.v : a.v - b.v) || a.i - b.i);
        const start = q.cursor ? ordered.findIndex((c) => c.id === q.cursor) + 1 : 0;
        const ids = ordered.slice(start, start + q.limit + 1).map((c) => c.id);
        const found = new Map((await tx.customer.findMany({ where: { id: { in: ids } }, select: customerSelect })).map((c) => [c.id, c]));
        rows = ids.map((id) => found.get(id)!).filter(Boolean);
      } else {
        const orderBy: Prisma.CustomerOrderByWithRelationInput[] =
          sortKey === 'contact' ? [{ contactName: { sort: dir, nulls: 'last' } }, { name: 'asc' }, { id: 'asc' }] : [{ name: dir }, { id: 'asc' }];
        rows = await tx.customer.findMany({ where, select: customerSelect, orderBy, take: q.limit + 1, ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}) });
      }
      const page = toPage(rows, q.limit);
      const ids = page.items.map((c) => c.id);
      const counts = await this.counts(tx, ids);
      // 24.12.2026 denetim (ekran-masaustu-saha-05): cari listesinde bakiye sütunu; yalnız cari hesabı görebilen role döner.
      // guvenlik-04: teknisyene, kendi işi olmayan (yalnız havuz arızasıyla görünen) caride iletişim/vergi bilgisi dönmez.
      const own = await ownCustomerIds(tx, auth, ids);
      const balances = auth.permissions.has('account.read') ? await balancesOf(tx, ids) : null;
      return {
        ...page,
        items: page.items.map((c) => ({
          ...limitCustomerView(c, own),
          ...(counts.get(c.id) ?? { buildingCount: 0, elevatorCount: 0 }),
          ...(balances ? { balance: money(balances.get(c.id)) ?? '0.00' } : {}),
        })),
      };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await tx.customer.findFirst({ where: { AND: [{ id }, await customerScopeWhere(tx, auth)] }, select: customerSelect });
      if (!c) throw Errors.notFound();
      const counts = await this.counts(tx, [id]);
      return { ...limitCustomerView(c, await ownCustomerIds(tx, auth, [id])), ...(counts.get(id) ?? { buildingCount: 0, elevatorCount: 0 }) };
    });
  }

  create(auth: AuthContext, input: CreateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      if (input.code) await this.assertCodeFree(tx, input.code);
      await this.assertManagement(tx, null, input);
      const data = await this.withContact(tx, auth, ip, input, null);
      const created = await this.catchCode(
        tx.customer.create({
          data: { tenantId: auth.tenantId, ...data, search: customerSearch(data) },
          select: customerSelect,
        }),
      );
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'customer.create', entityType: 'customer', entityId: created.id, after: created, ip });
      return created;
    });
  }

  update(auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.customer.findUnique({ where: { id }, select: customerSelect });
      if (!before) throw Errors.notFound();
      if (before.version !== input.version) throw Errors.versionConflict();
      const { version: _v, ...raw } = input;
      if (raw.code && raw.code.toLowerCase() !== before.code?.toLowerCase()) await this.assertCodeFree(tx, raw.code);
      await this.assertManagement(tx, before, raw);
      const data = await this.withContact(tx, auth, ip, raw, before);
      const merged = { ...before, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) };
      const after = await this.catchCode(
        tx.customer.update({
          where: { id },
          data: { ...data, search: customerSearch(merged), version: { increment: 1 } },
          select: customerSelect,
        }),
      );
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'customer.update', entityType: 'customer', entityId: id, before, after, ip });
      // 26.12.2026: tek binalı caride bina ekranda gizlidir; adı cari adıyla aynıysa cari adı değişince birlikte değişir.
      if (after.name !== before.name) {
        const blds = await tx.building.findMany({ where: { customerId: id, archivedAt: null }, select: { id: true, name: true, region: true, address: true, district: true, managerName: true }, take: 2 });
        const only = blds.length === 1 ? blds[0]! : null;
        if (only && searchKey(only.name) === searchKey(before.name)) {
          await tx.building.update({ where: { id: only.id }, data: { name: after.name, search: buildingSearch({ ...only, name: after.name }), version: { increment: 1 } } });
          await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'building.update', entityType: 'building', entityId: only.id, before: { name: only.name }, after: { name: after.name, auto: true }, ip });
        }
      }
      return after;
    });
  }

  /**
   * Aday cariyi müşteriye dönüştürür (teklif onayından sonra, eksik bilgiler tamamlanınca).
   * Mükerrer kayıt uyarısı burada da çalışır: olası mükerrerler yanıtta döner (engellemez).
   */
  convert(auth: AuthContext, id: string, input: { smsEnabled?: boolean }, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.customer.findUnique({ where: { id }, select: customerSelect });
      if (!before) throw Errors.notFound();
      if (before.archivedAt) throw Errors.conflict('CUSTOMER_ARCHIVED');
      if (before.status !== 'PROSPECT') throw Errors.conflict('CUSTOMER_NOT_PROSPECT');
      const sms = input.smsEnabled !== undefined && input.smsEnabled !== before.smsEnabled ? { smsEnabled: input.smsEnabled } : {};
      const after = await tx.customer.update({ where: { id }, data: { status: 'ACTIVE', ...sms, version: { increment: 1 } }, select: customerSelect });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'customer.convert',
        entityType: 'customer',
        entityId: id,
        before: { status: 'PROSPECT', ...('smsEnabled' in sms ? { smsEnabled: before.smsEnabled } : {}) },
        after: { status: 'ACTIVE', ...sms },
        ip,
      });
      // 20.12.2026 Cenk: onaylı bakım/revizyon/montaj teklifi olan aday müşteri olunca yetkilisi portala kendiliğinden eklenir.
      const approved = await tx.quote.findFirst({ where: { customerId: id, status: { in: ['APPROVED', 'CONVERTED'] }, type: { in: [...PORTAL_AUTO_TYPES] } }, orderBy: { decidedAt: 'desc' }, select: { buildingId: true } });
      if (approved) await this.portal.autoAdd(tx, { tenantId: auth.tenantId, userId: auth.userId, ip }, id, approved.buildingId, 'convert');
      const or: Prisma.CustomerWhereInput[] = [];
      if (after.taxNumber) or.push({ taxNumber: after.taxNumber });
      if (after.phone) or.push({ phone: after.phone });
      if (after.code) or.push({ code: { equals: after.code, mode: 'insensitive' } });
      const key = searchKey(after.name);
      if (key.length >= 3) or.push({ search: { startsWith: key } });
      const duplicates = or.length
        ? await tx.customer.findMany({ where: { OR: or, id: { not: id } }, select: { id: true, name: true, code: true, phone: true, taxNumber: true, status: true, archivedAt: true }, take: 5 })
        : [];
      return { ...after, duplicates };
    });
  }

  /**
   * Arşivleme cariye bağlı aktif bina ve asansörleri de aynı anda arşivler.
   * Geri alma, aynı anda arşivlenmiş olanları geri getirir (önceden ayrıca arşivlenenler arşivde kalır).
   */
  archive(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, (tx) => this.archiveInTx(tx, auth, id, ip));
  }

  async archiveInTx(tx: Tx, auth: AuthContext, id: string, ip: string) {
    {
      const before = await tx.customer.findUnique({ where: { id }, select: customerSelect });
      if (!before) throw Errors.notFound();
      if (before.archivedAt) return before;
      // Yönetim şirketi, yönettiği binalar başka şirkete bağlanmadan ya da bağı kaldırılmadan arşivlenmez.
      if (before.isManagementCompany && (await tx.customer.count({ where: { parentCustomerId: id, archivedAt: null } }))) throw Errors.conflict('CUSTOMER_HAS_MANAGED');
      // Bakiyesi olan cari arşivlenmez; "pasife al" önerilir (Aşama 10).
      await this.account.assertNoBalance(tx, id);
      const now = new Date();
      const elevators = await tx.elevator.updateMany({ where: { building: { customerId: id }, archivedAt: null }, data: { archivedAt: now, version: { increment: 1 } } });
      const buildings = await tx.building.updateMany({ where: { customerId: id, archivedAt: null }, data: { archivedAt: now, version: { increment: 1 } } });
      const after = await tx.customer.update({ where: { id }, data: { archivedAt: now, version: { increment: 1 } }, select: customerSelect });
      await this.audit.log(tx, {
        tenantId: auth.tenantId, userId: auth.userId, action: 'customer.archive', entityType: 'customer', entityId: id,
        before, after: { ...after, archivedBuildings: buildings.count, archivedElevators: elevators.count }, ip,
      });
      return after;
    }
  }

  /** Pasife al / yeniden etkinleştir (Aşama 10): kayıt ve cari hareketleri yerinde kalır, bakiyesi olan cari için arşiv yerine. */
  setActive(auth: AuthContext, id: string, active: boolean, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.customer.findUnique({ where: { id }, select: customerSelect });
      if (!before) throw Errors.notFound();
      if (before.archivedAt) throw Errors.conflict('CUSTOMER_ARCHIVED');
      if (Boolean(before.deactivatedAt) === !active) return before;
      const after = await tx.customer.update({ where: { id }, data: { deactivatedAt: active ? null : new Date(), version: { increment: 1 } }, select: customerSelect });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: active ? 'customer.reactivate' : 'customer.deactivate', entityType: 'customer', entityId: id, before, after, ip });
      return after;
    });
  }

  restore(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await tx.customer.findUnique({ where: { id }, select: customerSelect });
      if (!before) throw Errors.notFound();
      if (!before.archivedAt) return before;
      const at = before.archivedAt;
      const buildings = await tx.building.updateMany({ where: { customerId: id, archivedAt: at }, data: { archivedAt: null, version: { increment: 1 } } });
      const elevators = await tx.elevator.updateMany({ where: { building: { customerId: id }, archivedAt: at }, data: { archivedAt: null, version: { increment: 1 } } });
      const after = await tx.customer.update({ where: { id }, data: { archivedAt: null, version: { increment: 1 } }, select: customerSelect });
      await this.audit.log(tx, {
        tenantId: auth.tenantId, userId: auth.userId, action: 'customer.restore', entityType: 'customer', entityId: id,
        before, after: { ...after, restoredBuildings: buildings.count, restoredElevators: elevators.count }, ip,
      });
      return after;
    });
  }

  /** Olası mükerrer kayıtlar: aynı vergi no, aynı telefon, aynı cari kodu veya çok benzer ad. Engellemez, uyarır. */
  duplicates(auth: AuthContext, q: { name?: string; taxNumber?: string; phone?: string; code?: string; excludeId?: string }) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const or: Prisma.CustomerWhereInput[] = [];
      if (q.taxNumber) or.push({ taxNumber: q.taxNumber });
      if (q.phone) or.push({ phone: q.phone });
      if (q.code) or.push({ code: { equals: q.code, mode: 'insensitive' } });
      const key = q.name ? searchKey(q.name) : '';
      if (key.length >= 3) or.push({ search: { startsWith: key } });
      if (!or.length) return [];
      const rows = await tx.customer.findMany({
        where: { OR: or, ...(q.excludeId ? { id: { not: q.excludeId } } : {}), AND: [await customerScopeWhere(tx, auth)] },
        select: { id: true, name: true, code: true, phone: true, taxNumber: true, archivedAt: true },
        take: 5,
      });
      const own = await ownCustomerIds(tx, auth, rows.map((r) => r.id));
      return rows.map((r) => limitCustomerView(r, own));
    });
  }

  /**
   * Kişi rehberi (20.12.2026): yetkili rehberdeki kişiye bağlanır. Rehberden seçilmişse (contactId) ad o kişiden gelir,
   * carinin boş telefon/e-postası kişininkiyle dolar. Yalnız ad yazılmışsa rehberde eşi aranır, yoksa yeni kişi açılır.
   * Düzenlemede ad değişmemiş ve kişi seçilmemişse mevcut bağlantı korunur.
   */
  private async withContact<T extends { contactId?: string | null; contactName?: string | null; contactRole?: string | null; phone?: string | null; email?: string | null }>(
    tx: Tx,
    auth: AuthContext,
    ip: string,
    input: T,
    before: { contactId: string | null; contactName: string | null; contactRole: string | null; phone: string | null; email: string | null } | null,
  ): Promise<T> {
    const out = { ...input };
    const touched = input.contactId !== undefined || input.contactName !== undefined;
    if (!touched) return out;
    const name = input.contactName !== undefined ? input.contactName : (before?.contactName ?? null);
    const keep = before?.contactId && (input.contactId === before.contactId || (!input.contactId && name && searchKey(name) === searchKey(before.contactName ?? '')));
    if (keep) {
      out.contactId = before.contactId;
      delete out.contactName;
      return out;
    }
    const phone = input.phone !== undefined ? input.phone : (before?.phone ?? null);
    const email = input.email !== undefined ? input.email : (before?.email ?? null);
    const role = (input.contactRole ?? before?.contactRole ?? 'CUSTOMER_CONTACT') as ContactKind;
    const contact = await resolveContact(tx, this.audit, { tenantId: auth.tenantId, userId: auth.userId, ip }, { contactId: input.contactId, name, phone, email, kind: role, source: 'customer' });
    if (!contact) return { ...out, contactId: null, contactName: null, contactRole: null };
    return {
      ...out,
      contactId: contact.id,
      contactName: contact.name,
      contactRole: role,
      // Boş telefon/e-posta yalnız rehberden seçilen kişiyle dolar (adla eşleşen kişiden bilgi taşınmaz).
      ...(input.contactId ? { phone: phone || contact.phone, email: email || contact.email } : {}),
    };
  }

  /**
   * Yönetim şirketinin yönettiği binalar (bağlı cariler): her birinin asansör sayısı ve, cari hesabı görebilen role,
   * bakiyesi ile toplam. Her bağlı carinin hesabı kendi içindedir; toplam yalnız gösterim içindir (ADR-0013).
   */
  managed(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const c = await tx.customer.findFirst({ where: { AND: [{ id }, await customerScopeWhere(tx, auth)] }, select: { id: true, isManagementCompany: true } });
      if (!c) throw Errors.notFound();
      if (!c.isManagementCompany) return { items: [], total: null };
      const rows = await tx.customer.findMany({
        where: { parentCustomerId: id, archivedAt: null, AND: [await customerScopeWhere(tx, auth)] },
        select: { id: true, name: true, code: true, district: true, address: true, status: true, deactivatedAt: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      });
      const ids = rows.map((r) => r.id);
      const counts = await this.counts(tx, ids);
      const balances = auth.permissions.has('account.read') ? await balancesOf(tx, ids) : null;
      const total = balances ? rows.reduce((sum, r) => sum.plus(balances.get(r.id) ?? 0), D(0)) : null;
      return {
        items: rows.map((r) => ({
          ...r,
          ...(counts.get(r.id) ?? { buildingCount: 0, elevatorCount: 0 }),
          ...(balances ? { balance: money(balances.get(r.id)) ?? '0.00' } : {}),
        })),
        total: total ? (money(total) ?? '0.00') : null,
      };
    });
  }

  /**
   * Yönetim şirketi kuralları (26.12.2026, ADR-0013). Bağ tek seviyedir: üst cari bu firmanın (RLS) arşivlenmemiş bir
   * yönetim şirketi olmalı; yönetim şirketi başka şirkete bağlanamaz; yönettiği binası olan şirketin işareti kaldırılamaz;
   * kendi binası olan cari şirkete çevrilemez (binalar şirketin altına ayrı cari olarak eklenir).
   */
  private async assertManagement(
    tx: Tx,
    before: { id: string; isManagementCompany: boolean; parentCustomerId: string | null } | null,
    input: { isManagementCompany?: boolean; parentCustomerId?: string | null },
  ) {
    const company = input.isManagementCompany ?? before?.isManagementCompany ?? false;
    const parentId = input.parentCustomerId !== undefined ? input.parentCustomerId : (before?.parentCustomerId ?? null);
    if (company && parentId) throw Errors.badRequest('MANAGEMENT_COMPANY_HAS_PARENT');
    if (before && before.isManagementCompany && !company && (await tx.customer.count({ where: { parentCustomerId: before.id } }))) throw Errors.conflict('CUSTOMER_HAS_MANAGED');
    if (before && !before.isManagementCompany && company && (await tx.building.count({ where: { customerId: before.id, archivedAt: null } }))) throw Errors.conflict('CUSTOMER_HAS_BUILDINGS');
    if (parentId && parentId !== before?.parentCustomerId) {
      if (parentId === before?.id) throw Errors.badRequest('PARENT_CUSTOMER_INVALID');
      const parent = await tx.customer.findUnique({ where: { id: parentId }, select: { isManagementCompany: true, archivedAt: true } });
      if (!parent || !parent.isManagementCompany) throw Errors.badRequest('PARENT_CUSTOMER_INVALID');
      if (parent.archivedAt) throw Errors.conflict('PARENT_ARCHIVED');
    }
  }

  private async counts(tx: Tx, ids: string[]) {
    const map = new Map<string, { buildingCount: number; elevatorCount: number }>();
    if (!ids.length) return map;
    const rows = await tx.$queryRaw<{ customer_id: string; buildings: bigint; elevators: bigint }[]>`
      SELECT b.customer_id,
             count(DISTINCT b.id) FILTER (WHERE b.archived_at IS NULL) AS buildings,
             count(e.id) FILTER (WHERE e.archived_at IS NULL AND b.archived_at IS NULL) AS elevators
      FROM building b LEFT JOIN elevator e ON e.building_id = b.id
      WHERE b.customer_id = ANY(${ids}::uuid[])
      GROUP BY b.customer_id`;
    for (const r of rows) map.set(r.customer_id, { buildingCount: Number(r.buildings), elevatorCount: Number(r.elevators) });
    return map;
  }

  private async assertCodeFree(tx: Tx, code: string) {
    if (await tx.customer.count({ where: { code: { equals: code, mode: 'insensitive' } } })) throw Errors.conflict('CUSTOMER_CODE_TAKEN');
  }

  /** Eşzamanlı iki kayıtta veritabanı benzersizlik kuralı devreye girer; aynı hata koduna çevrilir. */
  private async catchCode<T>(p: Promise<T>): Promise<T> {
    try {
      return await p;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw Errors.conflict('CUSTOMER_CODE_TAKEN');
      throw e;
    }
  }
}
