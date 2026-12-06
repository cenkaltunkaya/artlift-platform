import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service.js';
import { CurrentAuth, type AuthContext } from '../common/request.js';

/** Uygulama içi bildirimler (zil). Bildirim üretimi sonraki aşamalarda modüllerden gelir. */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list(@CurrentAuth() a: AuthContext) {
    return this.prisma.tx(a.tenantId, async (tx) => {
      const [items, unread] = await Promise.all([
        tx.notification.findMany({ where: { userId: a.userId }, orderBy: { id: 'desc' }, take: 20 }),
        tx.notification.count({ where: { userId: a.userId, readAt: null } }),
      ]);
      return { items, unread };
    });
  }

  @Post(':id/read')
  @HttpCode(204)
  async read(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.tx(a.tenantId, (tx) =>
      tx.notification.updateMany({ where: { id, userId: a.userId, readAt: null }, data: { readAt: new Date() } }),
    );
  }

  @Post('read-all')
  @HttpCode(204)
  async readAll(@CurrentAuth() a: AuthContext) {
    await this.prisma.tx(a.tenantId, (tx) =>
      tx.notification.updateMany({ where: { userId: a.userId, readAt: null }, data: { readAt: new Date() } }),
    );
  }
}
