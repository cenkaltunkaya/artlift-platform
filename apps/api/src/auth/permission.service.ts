import { Injectable } from '@nestjs/common';
import { ALL_PERMISSIONS } from '@artlift/shared';
import type { Tx } from '../db/prisma.service.js';

export interface EffectiveAccess {
  permissions: Set<string>;
  isOwner: boolean;
  webAccess: boolean;
  mobileAccess: boolean;
  /** Aşama 14: şirket rollerinin hepsi ASSIGNED ise kişinin işleriyle sınırlı (yetkili her zaman firma geneli). */
  dataScope: 'TENANT' | 'ASSIGNED';
}

/**
 * Kullanıcının etkin izinleri = rollerinin izinleri ∪ kişisel eklemeler − kişisel çıkarmalar.
 * "owner" sistem rolü her zaman tüm izinlere sahiptir.
 */
@Injectable()
export class PermissionService {
  async effective(tx: Tx, userId: string): Promise<EffectiveAccess> {
    const [assignments, overrides] = await Promise.all([
      tx.roleAssignment.findMany({
        where: { userId, role: { archivedAt: null } },
        include: { role: { include: { permissions: true } } },
      }),
      tx.userPermissionOverride.findMany({ where: { userId } }),
    ]);
    const isOwner = assignments.some((a) => a.role.systemKey === 'owner');
    const permissions = new Set<string>(
      isOwner ? ALL_PERMISSIONS : assignments.flatMap((a) => a.role.permissions.map((p) => p.permission)),
    );
    if (!isOwner) {
      for (const o of overrides) {
        if (o.effect === 'GRANT') permissions.add(o.permission);
        else permissions.delete(o.permission);
      }
    }
    const company = assignments.filter((a) => a.role.side === 'COMPANY');
    const dataScope = !isOwner && company.length > 0 && company.every((a) => a.scopeType === 'ASSIGNED') ? 'ASSIGNED' : 'TENANT';
    return {
      permissions,
      isOwner,
      dataScope,
      webAccess: assignments.some((a) => a.role.webAccess),
      mobileAccess: assignments.some((a) => a.role.mobileAccess),
    };
  }

  /** Firmada en az bir aktif yetkili (owner) kalmalı. */
  async activeOwnerCount(tx: Tx): Promise<number> {
    return tx.user.count({
      where: {
        status: 'ACTIVE',
        archivedAt: null,
        roleAssignments: { some: { role: { systemKey: 'owner' } } },
      },
    });
  }
}
