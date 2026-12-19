import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service.js';
import { CurrentAuth, CustomerAccess, type AuthContext } from '../common/request.js';

/** Kişinin tüm izinleri müşteri tarafı (portal.*) mı? */
const isCustomerSide = (a: AuthContext) => !!a.customer || (a.permissions.size > 0 && [...a.permissions].every((p) => p.startsWith('portal.')));

/** Personel ekranına götüren kayıt kimlikleri (müşteri yanıtında yer almaz). */
const STAFF_REF_KEYS = ['faultId', 'quoteId', 'workOrderId', 'maintenanceId', 'partRequestId', 'contractId', 'inspectionId'];

/**
 * Müşteri tarafı kişiye bildirim: yönlendirme yalnız portal adresiyle (`data.url`). Kullanıcı denemesi (yonetici-nurten,
 * kapici-sakin): zil, kayıt kimliğinden personel sayfasını (/field/faults, /quotes) açıp "yetkiniz yok" diyordu.
 * Kimlikler kayıtta durur (tekrar bildirim önleme), yalnızca yanıttan çıkarılır; portal adresi yoksa '/portal'.
 */
function customerItem<T extends { type: string; data: unknown }>(n: T): T {
  const d = n.data && typeof n.data === 'object' && !Array.isArray(n.data) ? { ...(n.data as Record<string, unknown>) } : {};
  for (const k of STAFF_REF_KEYS) delete d[k];
  if (typeof d.url !== 'string' || !d.url.startsWith('/portal')) d.url = n.type === 'portal.pending' ? '/portal/approvals' : '/portal';
  return { ...n, data: d };
}

/** Uygulama içi bildirimler (zil). Bildirim üretimi sonraki aşamalarda modüllerden gelir. */
@Controller('notifications')
@CustomerAccess()
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list(@CurrentAuth() a: AuthContext) {
    return this.prisma.tx(a.tenantId, async (tx) => {
      const [items, unread] = await Promise.all([
        tx.notification.findMany({ where: { userId: a.userId }, orderBy: { id: 'desc' }, take: 20 }),
        tx.notification.count({ where: { userId: a.userId, readAt: null } }),
      ]);
      return { items: isCustomerSide(a) ? items.map(customerItem) : items, unread };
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
