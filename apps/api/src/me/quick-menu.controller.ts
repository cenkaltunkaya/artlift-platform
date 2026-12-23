import { Body, Controller, Put } from '@nestjs/common';
import type { z } from 'zod';
import { quickMenuUpdateSchema } from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, type AuthContext } from '../common/request.js';
import { Prisma } from '../generated/prisma/client.js';

/**
 * Hızlı oluştur menüsünün kişisel düzeni (Cenk 23.12.2026). Yalnız şirket tarafı kişi (müşteri tarafında Hızlı oluştur
 * yok; bu denetleyici CustomerAccess taşımaz). Yalnız kişinin kendi kaydı; `menu: null` varsayılana döner. Madde
 * anahtarları bilinen listeden olmalı (en çok QUICK_MAX_SECTIONS başlık). Eklenen sayfalar yalnız bilinen sayfa anahtarıyla
 * (`p:cheques`; adres saklanmaz, en çok QUICK_MAX_PAGES). Hangi maddeyi göreceği yine izinlerine bağlıdır; menüye eklemek yetki vermez.
 */
@Controller('me/quick-menu')
export class QuickMenuController {
  constructor(private readonly prisma: PrismaService) {}

  @Put()
  async save(@CurrentAuth() a: AuthContext, @Body(new ZodPipe(quickMenuUpdateSchema)) body: z.output<typeof quickMenuUpdateSchema>) {
    const saved = await this.prisma.tx(a.tenantId, (tx) =>
      tx.user.update({
        where: { id: a.userId },
        data: { quickMenu: body.menu ?? Prisma.DbNull },
        select: { quickMenu: true },
      }),
    );
    return { quickMenu: saved.quickMenu ?? null };
  }
}
