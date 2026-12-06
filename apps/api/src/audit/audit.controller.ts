import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../db/prisma.service.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { toPage } from '../common/pagination.js';
import { CurrentAuth, RequirePermission, type AuthContext } from '../common/request.js';

const querySchema = z.object({
  entityType: z.string().max(40).optional(),
  entityId: z.string().max(60).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

@Controller('audit-logs')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermission('audit.read')
  list(@CurrentAuth() a: AuthContext, @Query(new ZodPipe(querySchema)) q: z.output<typeof querySchema>) {
    return this.prisma.tx(a.tenantId, async (tx) => {
      const rows = await tx.auditLog.findMany({
        where: { entityType: q.entityType, entityId: q.entityId },
        orderBy: { id: 'desc' },
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const userIds = [...new Set(rows.map((r) => r.userId).filter((v): v is string => !!v))];
      const users = await tx.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, firstName: true, lastName: true },
      });
      const names = new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`]));
      return toPage(
        rows.map((r) => ({ ...r, userName: r.userId ? (names.get(r.userId) ?? null) : null })),
        q.limit,
      );
    });
  }
}
