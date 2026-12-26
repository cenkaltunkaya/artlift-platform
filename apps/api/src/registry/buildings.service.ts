import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { createBuildingSchema, registryListSchema, searchKey, updateBuildingSchema } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { archivedWhere } from './customers.service.js';
import { buildingSearch, buildingSelect, buildingView, customerStatusWhere, searchWhere } from './views.js';
import { buildingScopeWhere } from '../field/assigned-scope.js';
import { resolveContact } from './contacts.service.js';

type CreateInput = z.output<typeof createBuildingSchema>;
type UpdateInput = z.output<typeof updateBuildingSchema>;
type ListQuery = z.output<typeof registryListSchema>;

@Injectable()
export class BuildingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list(auth: AuthContext, q: ListQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.building.findMany({
        where: {
          ...archivedWhere(q.archived),
          ...(q.customerId ? { customerId: q.customerId } : {}),
          ...(q.region ? { region: q.region } : {}),
          customer: customerStatusWhere(q),
          // Aşama 14: teknisyen (ASSIGNED) yalnız işlerinin binalarını görür.
          AND: [...searchWhere(q.q), await buildingScopeWhere(tx, auth)],
        },
        select: { ...buildingSelect, _count: { select: { elevators: { where: { archivedAt: null } } } } },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = toPage(rows, q.limit);
      return {
        ...page,
        items: page.items.map(({ _count, ...b }) => ({ ...buildingView(b), elevatorCount: _count.elevators })),
      };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      // Kapsam dışı binanın varlığı sızmaz: 404.
      if (!(await tx.building.count({ where: { AND: [{ id }, await buildingScopeWhere(tx, auth)] } }))) throw Errors.notFound();
      return buildingView(await this.find(tx, id));
    });
  }

  /** Bölge önerileri (formda otomatik tamamlama ve liste filtresi için). */
  regions(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.building.groupBy({
        by: ['region'],
        where: { archivedAt: null, region: { not: null }, AND: [await buildingScopeWhere(tx, auth)] },
        _count: { _all: true },
        orderBy: { region: 'asc' },
      });
      return rows.map((r) => ({ region: r.region!, count: r._count._all }));
    });
  }

  create(auth: AuthContext, input: CreateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await this.assertActiveCustomer(tx, input.customerId);
      const data = await this.withManager(tx, auth, ip, input, null);
      const created = await tx.building.create({
        data: { tenantId: auth.tenantId, ...data, search: buildingSearch(data) },
        select: buildingSelect,
      });
      const view = buildingView(created);
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'building.create', entityType: 'building', entityId: created.id, after: view, ip });
      return view;
    });
  }

  update(auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = buildingView(await this.find(tx, id));
      if (before.version !== input.version) throw Errors.versionConflict();
      const { version: _v, ...raw } = input;
      if (raw.customerId && raw.customerId !== before.customerId) await this.assertActiveCustomer(tx, raw.customerId);
      const data = await this.withManager(tx, auth, ip, raw, before);
      const merged = { ...before, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) };
      const after = buildingView(
        await tx.building.update({
          where: { id },
          data: { ...data, search: buildingSearch(merged), version: { increment: 1 } },
          select: buildingSelect,
        }),
      );
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'building.update', entityType: 'building', entityId: id, before, after, ip });
      return after;
    });
  }

  /** Binayı ve aktif asansörlerini arşivler; geri alma aynı anda arşivlenenleri geri getirir. */
  archive(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = buildingView(await this.find(tx, id));
      if (before.archivedAt) return before;
      const now = new Date();
      const elevators = await tx.elevator.updateMany({ where: { buildingId: id, archivedAt: null }, data: { archivedAt: now, version: { increment: 1 } } });
      const after = buildingView(await tx.building.update({ where: { id }, data: { archivedAt: now, version: { increment: 1 } }, select: buildingSelect }));
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'building.archive', entityType: 'building', entityId: id, before, after: { ...after, archivedElevators: elevators.count }, ip });
      return after;
    });
  }

  restore(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = buildingView(await this.find(tx, id));
      if (!before.archivedAt) return before;
      if (before.customer.archivedAt) throw Errors.conflict('PARENT_ARCHIVED');
      const elevators = await tx.elevator.updateMany({ where: { buildingId: id, archivedAt: before.archivedAt }, data: { archivedAt: null, version: { increment: 1 } } });
      const after = buildingView(await tx.building.update({ where: { id }, data: { archivedAt: null, version: { increment: 1 } }, select: buildingSelect }));
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'building.restore', entityType: 'building', entityId: id, before, after: { ...after, restoredElevators: elevators.count }, ip });
      return after;
    });
  }

  /**
   * Kişi rehberi (20.12.2026): bina yöneticisi rehberdeki kişiye bağlanır (cari yetkilisiyle aynı kural).
   * Boş telefon/e-posta kişininkiyle dolar.
   */
  private async withManager<T extends { managerContactId?: string | null; managerName?: string | null; managerPhone?: string | null; managerEmail?: string | null }>(
    tx: Tx,
    auth: AuthContext,
    ip: string,
    input: T,
    before: { managerContactId: string | null; managerName: string | null; managerPhone: string | null; managerEmail: string | null } | null,
  ): Promise<T> {
    const out = { ...input };
    if (input.managerContactId === undefined && input.managerName === undefined) return out;
    const name = input.managerName !== undefined ? input.managerName : (before?.managerName ?? null);
    const keep = before?.managerContactId && (input.managerContactId === before.managerContactId || (!input.managerContactId && name && searchKey(name) === searchKey(before.managerName ?? '')));
    if (keep) {
      out.managerContactId = before.managerContactId;
      delete out.managerName;
      return out;
    }
    const phone = input.managerPhone !== undefined ? input.managerPhone : (before?.managerPhone ?? null);
    const email = input.managerEmail !== undefined ? input.managerEmail : (before?.managerEmail ?? null);
    const contact = await resolveContact(tx, this.audit, { tenantId: auth.tenantId, userId: auth.userId, ip }, { contactId: input.managerContactId, name, phone, email, kind: 'BUILDING_MANAGER', source: 'building' });
    if (!contact) return { ...out, managerContactId: null, managerName: null };
    const picked = input.managerContactId ? { managerPhone: phone || contact.phone, managerEmail: email || contact.email } : {};
    return { ...out, managerContactId: contact.id, managerName: contact.name, ...picked };
  }

  private async find(tx: Tx, id: string) {
    const b = await tx.building.findUnique({ where: { id }, select: buildingSelect });
    if (!b) throw Errors.notFound();
    return b;
  }

  /**
   * Cari bu firmaya ait ve aktif olmalı. Sorgu RLS altında çalıştığı için başka firmanın
   * carisi "bulunamadı" sayılır (yabancı anahtar kontrolü RLS'i görmez, bu yüzden ayrıca bakılır).
   */
  private async assertActiveCustomer(tx: Tx, customerId: string) {
    const c = await tx.customer.findUnique({ where: { id: customerId }, select: { archivedAt: true, isManagementCompany: true } });
    if (!c) throw Errors.badRequest('CUSTOMER_NOT_FOUND');
    if (c.archivedAt) throw Errors.conflict('PARENT_ARCHIVED');
    // Yönetim şirketinin kendi binası olmaz; yönettiği bina ayrı cari olarak altına eklenir (ADR-0013).
    if (c.isManagementCompany) throw Errors.conflict('CUSTOMER_IS_MANAGEMENT');
  }
}
