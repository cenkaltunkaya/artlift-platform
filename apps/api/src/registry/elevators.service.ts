import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { createElevatorSchema, formatElevatorCode, registryListSchema, updateElevatorSchema } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { reserveSequence } from '../db/document-sequence.js';
import { Errors } from '../common/errors.js';
import { toPage } from '../common/pagination.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { archivedWhere } from './customers.service.js';
import { elevatorSearch, elevatorSelect, elevatorView, searchWhere, toDate } from './views.js';

type CreateInput = z.output<typeof createElevatorSchema>;
type UpdateInput = z.output<typeof updateElevatorSchema>;
type ListQuery = z.output<typeof registryListSchema>;

export const ELEVATOR_SEQUENCE = 'ELEVATOR';

/** Formdaki tarih alanlarını veritabanı tipine çevirir (gönderilmeyen alan undefined kalır). */
function dates<T extends { labelDate?: string | null; labelValidUntil?: string | null; warrantyUntil?: string | null }>(i: T) {
  return { ...i, labelDate: toDate(i.labelDate), labelValidUntil: toDate(i.labelValidUntil), warrantyUntil: toDate(i.warrantyUntil) };
}

@Injectable()
export class ElevatorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list(auth: AuthContext, q: ListQuery) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const where: Prisma.ElevatorWhereInput = {
        ...archivedWhere(q.archived),
        ...(q.buildingId ? { buildingId: q.buildingId } : {}),
        ...(q.labelColor ? { labelColor: q.labelColor } : {}),
        ...(q.technicianId ? { OR: [{ maintenanceTechnicianId: q.technicianId }, { faultTechnicianId: q.technicianId }] } : {}),
      };
      const buildingWhere: Prisma.BuildingWhereInput = {
        ...(q.customerId ? { customerId: q.customerId } : {}),
        ...(q.region ? { region: q.region } : {}),
      };
      if (Object.keys(buildingWhere).length) where.building = buildingWhere;
      // Arama: asansörün kendi alanları ya da bina/cari adı.
      const words = searchWhere(q.q);
      if (words.length) {
        where.AND = words.map((w) => ({
          OR: [w, { building: w }, { building: { customer: w } }],
        }));
      }
      const rows = await tx.elevator.findMany({
        where,
        select: elevatorSelect,
        orderBy: [{ building: { name: 'asc' } }, { name: 'asc' }, { id: 'asc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = toPage(rows, q.limit);
      return { ...page, items: page.items.map(elevatorView) };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => elevatorView(await this.find(tx, id)));
  }

  create(auth: AuthContext, input: CreateInput, ip: string) {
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
      return created;
    });
  }

  update(auth: AuthContext, id: string, input: UpdateInput, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = elevatorView(await this.find(tx, id));
      if (before.version !== input.version) throw Errors.versionConflict();
      const { version: _v, ...data } = input;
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
    return this.prisma.tx(auth.tenantId, (tx) =>
      tx.elevator.findMany({
        where: { identityNo, ...(excludeId ? { id: { not: excludeId } } : {}) },
        select: { id: true, code: true, name: true, archivedAt: true, building: { select: { name: true } } },
        take: 5,
      }),
    );
  }

  /** Formdaki bakım/arıza teknisyeni seçimi için aktif personel listesi (yalnızca ad). */
  staffOptions(auth: AuthContext) {
    return this.prisma.tx(auth.tenantId, (tx) =>
      tx.user.findMany({
        where: { status: 'ACTIVE', archivedAt: null, roleAssignments: { some: { role: { side: 'COMPANY' } } } },
        select: { id: true, firstName: true, lastName: true },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      }),
    );
  }

  /** QR etiketi için gereken bilgiler. Sıra, istenen sırayla aynıdır. */
  labels(auth: AuthContext, ids: string[]) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.elevator.findMany({
        where: { id: { in: ids } },
        select: { id: true, code: true, name: true, building: { select: { name: true, address: true, district: true, city: true } } },
      });
      const byId = new Map(rows.map((r) => [r.id, r]));
      return ids.map((id) => byId.get(id)).filter((r) => r !== undefined);
    });
  }

  /** QR koddan asansör kimliği (giriş yapmış personel için yönlendirme). */
  findByCode(auth: AuthContext, code: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const e = await tx.elevator.findFirst({ where: { code: code.toUpperCase() }, select: { id: true } });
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
    const found = await tx.user.count({ where: { id: { in: ids }, status: 'ACTIVE', archivedAt: null } });
    if (found !== new Set(ids).size) throw Errors.badRequest('TECHNICIAN_NOT_FOUND');
  }
}
