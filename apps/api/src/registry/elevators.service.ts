import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { assignTechnicianSchema, createElevatorSchema, quickElevatorsSchema, formatElevatorCode, istanbulDate, registryListSchema, searchKey, staffOptionsSchema, TECHNICIAN_PICKER_PERMISSIONS, technicianMatchSchema, updateElevatorSchema, warrantyEnd } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { reserveSequence } from '../db/document-sequence.js';
import { Errors } from '../common/errors.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { archivedWhere } from './customers.service.js';
import { runBaseline } from '../inspections/baseline.js';
import { staffWhere } from '../oncall/oncall.service.js';
import { buildingSearch, customerStatusWhere, elevatorSearch, elevatorSelect, elevatorView, searchWhere, toDate } from './views.js';
import { SearchWatchService } from '../field/search-watch.service.js';
import { customerScopeWhere, elevatorScopeWhere, requireScopedSearch } from '../field/assigned-scope.js';
import { partsUnderWarranty } from './part-warranty.js';
import { SettingsService } from '../settings/settings.service.js';
import { warrantyExpiringWhere } from './warranty.service.js';

type StaffOptionsQuery = z.output<typeof staffOptionsSchema>;

type CreateInput = z.output<typeof createElevatorSchema>;
type UpdateInput = z.output<typeof updateElevatorSchema>;
type ListQuery = z.output<typeof registryListSchema>;
type QuickInput = z.output<typeof quickElevatorsSchema>;

/** Asansör listesinde sütuna göre sıralama (ekran-masaustu-saha-04); bilinmeyen anahtar varsayılan sıra (bina, ad). */
function elevatorOrder(sort: string | undefined): Prisma.ElevatorOrderByWithRelationInput[] {
  const dir: Prisma.SortOrder = sort?.startsWith('-') ? 'desc' : 'asc';
  const tail: Prisma.ElevatorOrderByWithRelationInput[] = [{ building: { name: 'asc' } }, { name: 'asc' }, { id: 'asc' }];
  switch (sort?.replace(/^-/, '')) {
    case 'name':
      return [{ name: dir }, { building: { name: 'asc' } }, { id: 'asc' }];
    case 'building':
      return [{ building: { name: dir } }, { name: 'asc' }, { id: 'asc' }];
    case 'region':
      return [{ building: { region: { sort: dir, nulls: 'last' } } }, ...tail];
    case 'label':
      // Kırmızı → sarı → ... sırası (labelRank), sonra geçerlilik bitişi.
      return [{ labelRank: dir }, { labelValidUntil: { sort: dir, nulls: 'last' } }, ...tail];
    case 'technician':
      return [{ maintenanceTechnician: { firstName: dir } }, { maintenanceTechnician: { lastName: dir } }, ...tail];
    default:
      return tail;
  }
}
type AssignInput = z.output<typeof assignTechnicianSchema>;
type MatchInput = z.output<typeof technicianMatchSchema>;

export const ELEVATOR_SEQUENCE = 'ELEVATOR';

/** Formdaki tarih alanlarını veritabanı tipine çevirir (gönderilmeyen alan undefined kalır). */
function dates<T extends { labelDate?: string | null; labelValidUntil?: string | null; warrantyUntil?: string | null; handoverDate?: string | null }>(i: T) {
  return { ...i, labelDate: toDate(i.labelDate), labelValidUntil: toDate(i.labelValidUntil), warrantyUntil: toDate(i.warrantyUntil), handoverDate: toDate(i.handoverDate) };
}

/**
 * Ar-Ge tur 11: montaj teslim tarihi girilip garanti bitişi boş kaldıysa bitiş = teslim + ayardaki garanti süresi
 * (İş emri ayarları, varsayılan 24 ay). Elle girilen bitiş her zaman korunur.
 */
function withWarrantyEnd<T extends { handoverDate?: string | null; warrantyUntil?: string | null }>(i: T, current: { handoverDate: string | null; warrantyUntil: string | null }, months: number): T {
  const handover = i.handoverDate !== undefined ? i.handoverDate : current.handoverDate;
  const until = i.warrantyUntil !== undefined ? i.warrantyUntil : current.warrantyUntil;
  if (!handover || until) return i;
  return { ...i, warrantyUntil: warrantyEnd(handover, months) };
}

@Injectable()
export class ElevatorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly searchWatch: SearchWatchService,
  ) {}

  private async warrantyMonths(tenantId: string) {
    return (await this.settings.workOrderSettings(tenantId)).warrantyMonths;
  }

  async list(auth: AuthContext, q: ListQuery) {
    // Ar-Ge tur 8 (22.12): teknisyen asansör listesine göz atamaz; arar ya da bina/cari sayfasından o binanın asansörlerini görür.
    requireScopedSearch(auth, q.q, !!(q.buildingId || q.customerId));
    if (!q.cursor) await this.searchWatch.record(auth, q.q);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.ElevatorWhereInput = {
        ...archivedWhere(q.archived),
        ...(q.buildingId ? { buildingId: q.buildingId } : {}),
        ...(q.labelColor ? { labelColor: q.labelColor } : {}),
        ...(q.runState ? { runState: q.runState } : {}),
        ...(q.technicianId ? { OR: [{ maintenanceTechnicianId: q.technicianId }, { faultTechnicianId: q.technicianId }] } : {}),
        // Ar-Ge tur 11: "Garantisi bitenler (60 gün)"
        ...(q.warranty === 'EXPIRING' ? warrantyExpiringWhere() : {}),
      };
      const buildingWhere: Prisma.BuildingWhereInput = {
        ...(q.customerId ? { customerId: q.customerId } : {}),
        ...(q.region ? { region: q.region } : {}),
        customer: customerStatusWhere(q),
      };
      where.building = buildingWhere;
      // Arama: asansörün kendi alanları ya da bina/cari adı.
      const words = searchWhere(q.q);
      // Aşama 14: teknisyen (ASSIGNED) yalnız kapsamındaki asansörleri görür.
      where.AND = [...words.map((w) => ({ OR: [w, { building: w }, { building: { customer: w } }] })), await elevatorScopeWhere(tx, auth)];
      const rows = await tx.elevator.findMany({
        where,
        select: elevatorSelect,
        orderBy: elevatorOrder(q.sort),
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = toPage(rows, q.limit);
      return { ...page, items: page.items.map(elevatorView) };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      // Kapsam dışı asansörün varlığı sızmaz: 404.
      if (!(await tx.elevator.count({ where: { AND: [{ id }, await elevatorScopeWhere(tx, auth)] } }))) throw Errors.notFound();
      return elevatorView(await this.find(tx, id));
    });
  }

  /** urun-19: asansöre takılmış, garantisi süren parçalar (kapsam dışı asansör 404). */
  partWarranties(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      if (!(await tx.elevator.count({ where: { AND: [{ id }, await elevatorScopeWhere(tx, auth)] } }))) throw Errors.notFound();
      return { items: await partsUnderWarranty(tx, id) };
    });
  }

  async create(auth: AuthContext, input: CreateInput, ip: string) {
    input = withWarrantyEnd(input, { handoverDate: null, warrantyUntil: null }, await this.warrantyMonths(auth.tenantId));
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await this.assertActiveBuilding(tx, input.buildingId);
      await this.assertTechnicians(tx, input);
      const code = formatElevatorCode(await reserveSequence(tx, auth.tenantId, ELEVATOR_SEQUENCE));
      const created = elevatorView(
        await tx.elevator.create({
          data: { tenantId: auth.tenantId, ...dates(input), code, search: elevatorSearch({ ...input, code }) },
          select: elevatorSelect,
        }),
      );
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'elevator.create', entityType: 'elevator', entityId: created.id, after: created, ip });
      // Aşama 9: kartla girilen ilk etiket bilgisi "Başlangıç kaydı" olur (etiket bundan sonra yalnızca denetim kaydından değişir).
      await runBaseline(tx, created.id);
      return created;
    });
  }

  /**
   * Cariye doğrudan asansör ekler (26.12.2026 Cenk: tek apartmanda "cari → aynı adla bina → asansör" uzundu).
   * Etkin binası olmayan caride bina, cari adı ve adresiyle aynı işlemde açılır (yönetici = carinin yetkilisi);
   * tek binalı caride o bina kullanılır; çok binalı (bloklu) caride hangi blok olduğu `buildingId` ile söylenir.
   */
  quickAdd(auth: AuthContext, customerId: string, input: QuickInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      // Kapsam dışı carinin varlığı sızmaz: 404.
      const customer = await tx.customer.findFirst({
        where: { AND: [{ id: customerId }, await customerScopeWhere(tx, auth)] },
        select: { id: true, name: true, city: true, district: true, address: true, contactId: true, contactName: true, phone: true, email: true, archivedAt: true, isManagementCompany: true },
      });
      if (!customer) throw Errors.notFound();
      if (customer.archivedAt) throw Errors.conflict('PARENT_ARCHIVED');
      if (customer.isManagementCompany) throw Errors.conflict('CUSTOMER_IS_MANAGEMENT');
      const buildings = await tx.building.findMany({ where: { customerId, archivedAt: null }, select: { id: true }, orderBy: { createdAt: 'asc' }, take: 2 });
      let buildingId: string;
      let createdBuilding = false;
      if (input.buildingId) {
        const b = await tx.building.findFirst({ where: { id: input.buildingId, customerId }, select: { archivedAt: true } });
        if (!b) throw Errors.badRequest('BUILDING_NOT_FOUND');
        if (b.archivedAt) throw Errors.conflict('PARENT_ARCHIVED');
        buildingId = input.buildingId;
      } else if (buildings.length > 1) {
        throw Errors.badRequest('BUILDING_REQUIRED');
      } else if (buildings.length === 1) {
        buildingId = buildings[0]!.id;
      } else {
        // Bina açma izni olmayan rol bu yoldan da bina açamaz.
        if (!auth.permissions.has('building.create')) throw Errors.forbidden();
        const data = {
          customerId,
          // "Yeşilvadi Sitesi Yönetimi" carisinin binası "Yeşilvadi Sitesi" olur (bina formundaki ön doldurma kuralı).
          name: customer.name.replace(/\s+y[öo]netimi$/i, ''),
          city: customer.city,
          district: customer.district,
          address: customer.address,
          managerContactId: customer.contactId,
          managerName: customer.contactName,
          managerPhone: customer.contactName ? customer.phone : null,
          managerEmail: customer.contactName ? customer.email : null,
        };
        const b = await tx.building.create({ data: { tenantId: auth.tenantId, ...data, search: buildingSearch(data) }, select: { id: true } });
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'building.create', entityType: 'building', entityId: b.id, after: { ...data, auto: true }, ip });
        buildingId = b.id;
        createdBuilding = true;
      }
      const base = input.baseName ?? 'Asansör';
      const existing = await tx.elevator.findMany({ where: { buildingId }, select: { name: true } });
      const taken = new Set(existing.map((e) => searchKey(e.name)));
      const items = [];
      let n = existing.length;
      for (let i = 0; i < input.count; i++) {
        let name: string;
        do name = `${base} ${++n}`;
        while (taken.has(searchKey(name)));
        const code = formatElevatorCode(await reserveSequence(tx, auth.tenantId, ELEVATOR_SEQUENCE));
        const created = elevatorView(await tx.elevator.create({ data: { tenantId: auth.tenantId, buildingId, name, code, search: elevatorSearch({ name, code }) }, select: elevatorSelect }));
        await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'elevator.create', entityType: 'elevator', entityId: created.id, after: created, ip });
        await runBaseline(tx, created.id);
        items.push(created);
      }
      return { buildingId, createdBuilding, items };
    });
  }

  async update(auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    const months = await this.warrantyMonths(auth.tenantId);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = elevatorView(await this.find(tx, id));
      if (before.version !== input.version) throw Errors.versionConflict();
      input = withWarrantyEnd(input, before, months);
      // Aşama 9: etiket alanları denetim kaydından türetilir; düzenleme formundan gelse de yok sayılır (form bozulmasın).
      const { version: _v, labelColor: _c, labelDate: _d, labelValidUntil: _u, ...data } = input;
      if (data.buildingId && data.buildingId !== before.buildingId) await this.assertActiveBuilding(tx, data.buildingId);
      await this.assertTechnicians(tx, data);
      const merged = { ...before, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) };
      const after = elevatorView(
        await tx.elevator.update({
          where: { id },
          data: { ...dates(data), search: elevatorSearch(merged), version: { increment: 1 } },
          select: elevatorSelect,
        }),
      );
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'elevator.update', entityType: 'elevator', entityId: id, before, after, ip });
      return after;
    });
  }

  archive(auth: AuthContext, id: string, ip: string) {
    return this.setArchived(auth, id, true, ip);
  }

  restore(auth: AuthContext, id: string, ip: string) {
    return this.setArchived(auth, id, false, ip);
  }

  /** Aynı kimlik (tescil) numaralı başka asansör var mı? Engellemez, uyarır. */
  duplicates(auth: AuthContext, identityNo: string, excludeId?: string) {
    return this.prisma.tx(auth.tenantId, async (tx) =>
      tx.elevator.findMany({
        where: { identityNo, ...(excludeId ? { id: { not: excludeId } } : {}), AND: [await elevatorScopeWhere(tx, auth)] },
        select: { id: true, code: true, name: true, archivedAt: true, building: { select: { name: true } } },
        take: 5,
      }),
    );
  }

  /**
   * Personel seçenekleri. `field`: rolünde arıza üstlenme izni olan (sahadaki) personel; atama listesi önce bunları gösterir.
   * 19.12.2026 (tek teknisyen seçici): `workload=true` ile her kişiye izin (aralıkla çakışan onaylı izin) ve üstündeki
   * açık iş sayıları eklenir; bu bilgi yalnız atama/planlama izni olana verilir (TECHNICIAN_PICKER_PERMISSIONS).
   */
  staffOptions(auth: AuthContext, q: StaffOptionsQuery = {}) {
    if (q.workload && !TECHNICIAN_PICKER_PERMISSIONS.some((p) => auth.permissions.has(p))) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.user.findMany({
        where: staffWhere,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          photoFileId: true,
          roleAssignments: { where: { role: { archivedAt: null, permissions: { some: { permission: 'fault.claim' } } } }, select: { roleId: true }, take: 1 },
        },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      });
      const base = rows.map(({ roleAssignments, ...u }) => ({ ...u, field: roleAssignments.length > 0 }));
      if (!q.workload) return base;
      return this.withWorkload(tx, base, q);
    });
  }

  private async withWorkload<U extends { id: string }>(tx: Tx, users: U[], q: StaffOptionsQuery) {
    const today = istanbulDate(new Date());
    const from = q.from ?? today;
    const to = q.to ?? from;
    const day = (d: string) => new Date(`${d}T00:00:00Z`);
    const text = (d: Date) => d.toISOString().slice(0, 10);
    const ids = users.map((u) => u.id);
    const [leaves, faults, orders, maint] = await Promise.all([
      tx.leaveRequest.findMany({
        where: { status: 'APPROVED', userId: { in: ids }, startDate: { lte: day(to) }, endDate: { gte: day(from) } },
        select: { userId: true, startDate: true, endDate: true },
        orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
      }),
      tx.fault.groupBy({ by: ['assigneeId'], where: { assigneeId: { in: ids }, status: { in: ['ASSIGNED', 'IN_PROGRESS'] } }, _count: { _all: true } }),
      tx.workOrder.findMany({
        where: {
          status: { in: ['PLANNED', 'IN_PROGRESS', 'ON_HOLD'] },
          OR: [{ responsibleId: { in: ids } }, { members: { some: { userId: { in: ids }, removedAt: null } } }],
        },
        select: { responsibleId: true, members: { where: { removedAt: null }, select: { userId: true } } },
      }),
      // Bugünkü bakım: sorumlu kuralı bakım listesindekiyle aynı (yapan > devralan > asansör kartı).
      tx.maintenance.findMany({
        where: { status: { in: ['PLANNED', 'IN_PROGRESS'] }, plannedDate: day(today), deletedAt: null },
        select: { performedById: true, reassignedAt: true, assignedTechnicianId: true, elevator: { select: { maintenanceTechnicianId: true } } },
      }),
    ]);
    const leaveBy = new Map<string, { startDate: string; endDate: string }>();
    for (const l of leaves) if (!leaveBy.has(l.userId)) leaveBy.set(l.userId, { startDate: text(l.startDate), endDate: text(l.endDate) });
    const faultBy = new Map(faults.map((f) => [f.assigneeId, f._count._all]));
    const orderBy = new Map<string, number>();
    for (const w of orders)
      for (const u of new Set([...(w.responsibleId ? [w.responsibleId] : []), ...w.members.map((m) => m.userId)])) orderBy.set(u, (orderBy.get(u) ?? 0) + 1);
    const maintBy = new Map<string, number>();
    for (const m of maint) {
      const who = m.performedById ?? (m.reassignedAt ? m.assignedTechnicianId : m.elevator.maintenanceTechnicianId);
      if (who) maintBy.set(who, (maintBy.get(who) ?? 0) + 1);
    }
    return users.map((u) => ({
      ...u,
      onLeave: leaveBy.has(u.id),
      leave: leaveBy.get(u.id) ?? null,
      openFaults: faultBy.get(u.id) ?? 0,
      openWorkOrders: orderBy.get(u.id) ?? 0,
      todayMaintenance: maintBy.get(u.id) ?? 0,
    }));
  }

  /** Seçilen (arşivde olmayan) asansörlere bakım ve/veya arıza teknisyeni atar; userId null atamayı kaldırır. */
  assignTechnician(auth: AuthContext, input: AssignInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      if (input.userId) await this.assertTechnicians(tx, { maintenanceTechnicianId: input.userId });
      const data: Prisma.ElevatorUncheckedUpdateManyInput = { version: { increment: 1 } };
      if (input.role !== 'FAULT') data.maintenanceTechnicianId = input.userId;
      if (input.role !== 'MAINTENANCE') data.faultTechnicianId = input.userId;
      const { count } = await tx.elevator.updateMany({ where: { id: { in: input.ids }, archivedAt: null }, data });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'elevator.assign_technician',
        entityType: 'elevator',
        after: { role: input.role, userId: input.userId, ids: input.ids, count },
        ip,
      });
      return { count };
    });
  }

  /**
   * Liftdesk'ten gelen ama sistemde karşılığı bulunmayan personel adları:
   * teknisyeni boş olan asansör sayılarıyla. Ad, personel adıyla birebir uyuşuyorsa öneri döner.
   */
  importedTechnicians(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.$queryRaw<{ name: string; maintenance: bigint; fault: bigint }[]>`
        SELECT name, SUM(m)::bigint AS maintenance, SUM(f)::bigint AS fault FROM (
          SELECT import_data->>'maintenanceTechnicianName' AS name, 1 AS m, 0 AS f FROM elevator
            WHERE archived_at IS NULL AND maintenance_technician_id IS NULL AND COALESCE(import_data->>'maintenanceTechnicianName', '') <> ''
          UNION ALL
          SELECT import_data->>'faultTechnicianName', 0, 1 FROM elevator
            WHERE archived_at IS NULL AND fault_technician_id IS NULL AND COALESCE(import_data->>'faultTechnicianName', '') <> ''
        ) x GROUP BY name ORDER BY name`;
      const staff = await tx.user.findMany({ where: staffWhere, select: { id: true, firstName: true, lastName: true } });
      const byName = new Map(staff.map((u) => [searchKey(`${u.firstName} ${u.lastName}`), u.id]));
      return rows.map((r) => ({
        name: r.name,
        maintenance: Number(r.maintenance),
        fault: Number(r.fault),
        suggestedUserId: byName.get(searchKey(r.name)) ?? null,
      }));
    });
  }

  /** Liftdesk personel adını kişiye bağlar: yalnızca teknisyeni boş olan asansörler doldurulur. */
  matchTechnician(auth: AuthContext, input: MatchInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await this.assertTechnicians(tx, { maintenanceTechnicianId: input.userId });
      const maintenance = await tx.elevator.updateMany({
        where: { archivedAt: null, maintenanceTechnicianId: null, importData: { path: ['maintenanceTechnicianName'], equals: input.name } },
        data: { maintenanceTechnicianId: input.userId, version: { increment: 1 } },
      });
      const fault = await tx.elevator.updateMany({
        where: { archivedAt: null, faultTechnicianId: null, importData: { path: ['faultTechnicianName'], equals: input.name } },
        data: { faultTechnicianId: input.userId, version: { increment: 1 } },
      });
      const result = { maintenance: maintenance.count, fault: fault.count };
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'elevator.match_technician',
        entityType: 'elevator',
        after: { name: input.name, userId: input.userId, ...result },
        ip,
      });
      return result;
    });
  }

  /** QR etiketi için gereken bilgiler. Sıra, istenen sırayla aynıdır. */
  labels(auth: AuthContext, ids: string[]) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      // Aday carinin asansörüne QR etiketi basılmaz.
      const rows = await tx.elevator.findMany({
        where: { id: { in: ids }, building: { customer: { status: 'ACTIVE' } } },
        select: { id: true, code: true, name: true, building: { select: { name: true, address: true, district: true, city: true } } },
      });
      const byId = new Map(rows.map((r) => [r.id, r]));
      return ids.map((id) => byId.get(id)).filter((r) => r !== undefined);
    });
  }

  /** QR koddan asansör kimliği (giriş yapmış personel için yönlendirme). */
  findByCode(auth: AuthContext, code: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      // QR okutma da kapsama tabidir (M.8): kapsam dışı asansör 404 (varlığı sızmaz).
      const e = await tx.elevator.findFirst({ where: { AND: [{ code: code.toUpperCase() }, await elevatorScopeWhere(tx, auth)] }, select: { id: true } });
      if (!e) throw Errors.notFound();
      return e;
    });
  }

  private setArchived(auth: AuthContext, id: string, archive: boolean, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = elevatorView(await this.find(tx, id));
      if (Boolean(before.archivedAt) === archive) return before;
      if (!archive && before.building.archivedAt) throw Errors.conflict('PARENT_ARCHIVED');
      const after = elevatorView(
        await tx.elevator.update({ where: { id }, data: { archivedAt: archive ? new Date() : null, version: { increment: 1 } }, select: elevatorSelect }),
      );
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: archive ? 'elevator.archive' : 'elevator.restore', entityType: 'elevator', entityId: id, before, after, ip });
      return after;
    });
  }

  private async find(tx: Tx, id: string) {
    const e = await tx.elevator.findUnique({ where: { id }, select: elevatorSelect });
    if (!e) throw Errors.notFound();
    return e;
  }

  private async assertActiveBuilding(tx: Tx, buildingId: string) {
    const b = await tx.building.findUnique({ where: { id: buildingId }, select: { archivedAt: true } });
    if (!b) throw Errors.badRequest('BUILDING_NOT_FOUND');
    if (b.archivedAt) throw Errors.conflict('PARENT_ARCHIVED');
  }

  /** Teknisyen bu firmanın aktif personeli olmalı (RLS altında başka firmanın kullanıcısı görünmez). */
  private async assertTechnicians(tx: Tx, i: { maintenanceTechnicianId?: string | null; faultTechnicianId?: string | null }) {
    const ids = [i.maintenanceTechnicianId, i.faultTechnicianId].filter((v): v is string => Boolean(v));
    if (!ids.length) return;
    const found = await tx.user.count({ where: { ...staffWhere, id: { in: ids } } });
    if (found !== new Set(ids).size) throw Errors.badRequest('TECHNICIAN_NOT_FOUND');
  }
}
