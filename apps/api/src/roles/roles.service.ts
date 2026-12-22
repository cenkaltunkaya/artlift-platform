import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ALL_PERMISSIONS, roleSchema } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { Errors } from '../common/errors.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { assertCanGrant } from '../users/users.service.js';

type RoleInput = z.output<typeof roleSchema>;

const roleSelect = {
  id: true,
  systemKey: true,
  name: true,
  description: true,
  side: true,
  webAccess: true,
  mobileAccess: true,
  archivedAt: true,
  version: true,
  permissions: { select: { permission: true } },
  _count: { select: { assignments: true } },
} satisfies Prisma.RoleSelect;

type RoleRow = Prisma.RoleGetPayload<{ select: typeof roleSelect }>;

function view(r: RoleRow) {
  const { permissions, _count, ...rest } = r;
  return {
    ...rest,
    permissions: r.systemKey === 'owner' ? [...ALL_PERMISSIONS] : permissions.map((p) => p.permission).sort(),
    userCount: _count.assignments,
    locked: r.systemKey === 'owner',
  };
}

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list(auth: AuthContext, includeArchived: boolean) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const rows = await tx.role.findMany({
        where: includeArchived ? {} : { archivedAt: null },
        select: roleSelect,
        orderBy: [{ side: 'asc' }, { createdAt: 'asc' }],
      });
      return rows.map(view);
    });
  }

  get(auth: AuthContext, id: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => view(await this.find(tx, id)));
  }

  create(auth: AuthContext, input: RoleInput, ip: string) {
    assertCanGrant(auth, input.permissions);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const created = await this.uniqueName(() =>
        tx.role.create({
          data: {
            tenantId: auth.tenantId,
            name: input.name,
            description: input.description,
            side: input.side,
            webAccess: input.webAccess,
            mobileAccess: input.mobileAccess,
            permissions: { create: [...new Set(input.permissions)].map((p) => ({ tenantId: auth.tenantId, permission: p })) },
          },
          select: roleSelect,
        }),
      );
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'role.create', entityType: 'role', entityId: created.id, after: view(created), ip });
      return view(created);
    });
  }

  update(auth: AuthContext, id: string, input: RoleInput & { version: number }, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const before = await this.find(tx, id);
      if (before.version !== input.version) throw Errors.versionConflict();
      const locked = before.systemKey === 'owner';
      if (locked && (input.side !== before.side || !input.webAccess)) throw Errors.badRequest('ROLE_LOCKED');
      if (!locked) {
        // Yetki yükseltme koruması: role yeni eklenen her izin, değiştirende de olmalı (kendi rolünü genişletemez).
        const current = new Set(before.permissions.map((p) => p.permission));
        assertCanGrant(auth, input.permissions.filter((p) => !current.has(p)));
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        await tx.rolePermission.createMany({
          data: [...new Set(input.permissions)].map((p) => ({ tenantId: auth.tenantId, roleId: id, permission: p })),
        });
      }
      const after = await this.uniqueName(() =>
        tx.role.update({
          where: { id },
          data: {
            name: input.name,
            description: input.description,
            side: locked ? before.side : input.side,
            webAccess: input.webAccess,
            mobileAccess: input.mobileAccess,
            version: { increment: 1 },
          },
          select: roleSelect,
        }),
      );
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'role.update', entityType: 'role', entityId: id, before: view(before), after: view(after), ip });
      return view(after);
    });
  }

  duplicate(auth: AuthContext, id: string, name: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const src = view(await this.find(tx, id));
      const created = await this.uniqueName(() =>
        tx.role.create({
          data: {
            tenantId: auth.tenantId,
            name,
            description: src.description,
            side: src.side,
            webAccess: src.webAccess,
            mobileAccess: src.mobileAccess,
            permissions: { create: src.permissions.map((p) => ({ tenantId: auth.tenantId, permission: p })) },
          },
          select: roleSelect,
        }),
      );
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'role.duplicate', entityType: 'role', entityId: created.id, after: { from: id, ...view(created) }, ip });
      return view(created);
    });
  }

  archive(auth: AuthContext, id: string, ip: string) {
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const role = await this.find(tx, id);
      if (role.systemKey) throw Errors.badRequest('ROLE_LOCKED');
      if (role._count.assignments > 0) throw Errors.conflict('ROLE_IN_USE');
      const after = await tx.role.update({ where: { id }, data: { archivedAt: new Date(), version: { increment: 1 } }, select: roleSelect });
      await this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'role.archive', entityType: 'role', entityId: id, ip });
      return view(after);
    });
  }

  private async find(tx: Tx, id: string) {
    const role = await tx.role.findUnique({ where: { id }, select: roleSelect });
    if (!role) throw Errors.notFound();
    return role;
  }

  private async uniqueName<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw Errors.conflict('ROLE_NAME_TAKEN');
      throw e;
    }
  }
}
