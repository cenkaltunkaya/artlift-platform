import { Body, Controller, Put } from '@nestjs/common';
import type { z } from 'zod';
import { menuFavoritesUpdateSchema, readMenuFavorites } from '@artlift/shared';
import { PrismaService } from '../db/prisma.service.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, type AuthContext } from '../common/request.js';
import { Prisma } from '../generated/prisma/client.js';

/**
 * Telefon menüsündeki "Sık kullandıklarım" (Cenk 26.12.2026). Yalnız şirket tarafı kişi ve yalnız kendi kaydı (Hızlı menü
 * ile aynı kural; bu denetleyici CustomerAccess taşımaz). `favorites: null` başlangıç listesine döner. Eklemek yetki
 * vermez: izinsiz sayfa menüde görünmez, sayfanın ucu ayrıca denetler.
 */
@Controller('me/menu-favorites')
export class MenuFavoritesController {
  constructor(private readonly prisma: PrismaService) {}

  @Put()
  async save(@CurrentAuth() a: AuthContext, @Body(new ZodPipe(menuFavoritesUpdateSchema)) body: z.output<typeof menuFavoritesUpdateSchema>) {
    const saved = await this.prisma.tx(a.tenantId, (tx) =>
      tx.user.update({
        where: { id: a.userId },
        data: { menuFavorites: body.favorites ?? Prisma.DbNull },
        select: { menuFavorites: true },
      }),
    );
    return { menuFavorites: readMenuFavorites(saved.menuFavorites) };
  }
}
