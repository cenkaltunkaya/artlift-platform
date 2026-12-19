import { Controller, Get, Query } from '@nestjs/common';
import { auditListSchema, type AuditListQuery } from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, type AuthContext } from '../common/request.js';
import { auditPage } from './audit-query.js';

@Controller('audit-logs')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  /** Süzgeçler (Ar-Ge tur 7): kişi, tarih aralığı, kayıt numarası; ayrıca kayıt türü + kimliği (kart geçmişi). */
  @Get()
  @RequirePermission('audit.read')
  list(@CurrentAuth() a: AuthContext, @Query(new ZodPipe(auditListSchema)) q: AuditListQuery) {
    return this.prisma.tx(a.tenantId, (tx) => auditPage(tx, q));
  }

  /** Kişi süzgecinin seçenekleri: işlem geçmişinde kaydı olan kişiler (personel/kullanıcı izni gerektirmez). */
  @Get('people')
  @RequirePermission('audit.read')
  people(@CurrentAuth() a: AuthContext) {
    return this.prisma.tx(a.tenantId, async (tx) => {
      const ids = (await tx.auditLog.groupBy({ by: ['userId'], where: { userId: { not: null } } }))
        .map((g) => g.userId)
        .filter((v): v is string => !!v);
      const users = await tx.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, firstName: true, lastName: true, archivedAt: true },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      });
      return users.map((u) => ({ id: u.id, name: `${u.firstName} ${u.lastName}`.trim(), archived: !!u.archivedAt }));
    });
  }
}
