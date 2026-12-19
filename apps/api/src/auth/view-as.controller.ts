import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../db/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { Errors } from '../common/errors.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { AllowOutdatedApp, CurrentAuth, CustomerAccess, requestMeta, ViewAsWrite, type AppRequest, type AuthContext } from '../common/request.js';

const startSchema = z.object({ userId: z.string().uuid() });

/**
 * 20.12.2026 "Kullanıcı gözüyle bak" (docs/01 §3, docs/02 §5): yalnız kurucu, başka bir kişinin menü/yetki/kapsamıyla
 * programa salt okunur bakar. Kip oturuma yazılır (session.view_as_user_id); koruma (AuthGuard) yazmaları reddeder.
 */
@AllowOutdatedApp()
@CustomerAccess()
@Controller('auth/view-as')
export class ViewAsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private assertFounder(auth: AuthContext) {
    // Kip içindeyken yeni kişi seçmek için önce "Kendi hesabıma dön" denir; böylece yetki hep gerçek kişiden okunur.
    if (auth.viewAs || !auth.founder) throw Errors.forbidden();
  }

  /** Rol rol aktif kişiler (kurucunun kendisi hariç). Telefon gösterilmez. */
  @Get('candidates')
  candidates(@CurrentAuth() auth: AuthContext) {
    this.assertFounder(auth);
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const roles = await tx.role.findMany({
        where: { archivedAt: null },
        select: {
          id: true,
          name: true,
          side: true,
          systemKey: true,
          assignments: {
            where: { user: { status: 'ACTIVE', archivedAt: null, id: { not: auth.userId } } },
            select: { user: { select: { id: true, firstName: true, lastName: true } } },
          },
        },
        orderBy: [{ side: 'asc' }, { name: 'asc' }],
      });
      return roles.map((r) => ({
        id: r.id,
        name: r.name,
        side: r.side,
        systemKey: r.systemKey,
        users: r.assignments
          .map((a) => a.user)
          .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`, 'tr')),
      }));
    });
  }

  @Post()
  @HttpCode(200)
  start(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(startSchema)) body: z.output<typeof startSchema>, @Req() req: AppRequest) {
    this.assertFounder(auth);
    if (body.userId === auth.userId) throw Errors.badRequest('VIEW_AS_SELF');
    return this.prisma.tx(auth.tenantId, async (tx) => {
      const u = await tx.user.findUnique({ where: { id: body.userId }, select: { id: true, firstName: true, lastName: true, status: true, archivedAt: true } });
      if (!u) throw Errors.notFound();
      if (u.status !== 'ACTIVE' || u.archivedAt) throw Errors.conflict('VIEW_AS_USER_INACTIVE');
      await tx.session.update({ where: { id: auth.sessionId }, data: { viewAsUserId: u.id } });
      await this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'auth.view_as_start',
        entityType: 'user',
        entityId: u.id,
        after: { name: `${u.firstName} ${u.lastName}` },
        ip: requestMeta(req).ip,
      });
      return { ok: true };
    });
  }

  @Post('stop')
  @ViewAsWrite()
  @HttpCode(200)
  stop(@CurrentAuth() auth: AuthContext, @Req() req: AppRequest) {
    if (!auth.viewAs && !auth.founder) throw Errors.forbidden();
    return this.prisma.tx(auth.tenantId, async (tx) => {
      await tx.session.update({ where: { id: auth.sessionId }, data: { viewAsUserId: null } });
      if (auth.viewAs) {
        await this.audit.log(tx, {
          tenantId: auth.tenantId,
          userId: auth.viewAs.realUserId,
          action: 'auth.view_as_stop',
          entityType: 'user',
          entityId: auth.userId,
          ip: requestMeta(req).ip,
        });
      }
      return { ok: true };
    });
  }
}
