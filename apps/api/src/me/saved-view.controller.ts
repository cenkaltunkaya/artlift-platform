import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { SAVED_VIEW_MAX_PER_PATH, savedViewListSchema, savedViewSchema } from '@artlift/shared';
import { PrismaService, type Tx } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, type AuthContext } from '../common/request.js';

const select = { id: true, name: true, path: true, query: true, createdAt: true } as const;

/**
 * Denetim 24.12.2026 (urun-33): kayıtlı liste görünümleri. Yalnız şirket tarafı kişi (CustomerAccess taşımaz) ve yalnız
 * kişinin KENDİ kayıtları: başkasının görünümü listelenmez, silinemez (404). Görünüm yalnız bilinen liste sayfası +
 * süzgeç sorgusudur; yetki vermez (açılan liste kendi iznini ve kapsamını uygular). Kişisel tercih olduğundan işlem
 * geçmişine yazılmaz (hızlı menü düzeniyle aynı kural).
 */
@Controller('me/saved-views')
export class SavedViewController {
  constructor(private readonly prisma: PrismaService) {}

  private rows(tx: Tx, a: AuthContext, path: string) {
    return tx.savedView.findMany({ where: { userId: a.userId, path, deletedAt: null }, select, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }

  @Get()
  list(@CurrentAuth() a: AuthContext, @Query(new ZodPipe(savedViewListSchema)) q: z.output<typeof savedViewListSchema>) {
    return this.prisma.tx(a.tenantId, (tx) => this.rows(tx, a, q.path));
  }

  @Post()
  create(@CurrentAuth() a: AuthContext, @Body(new ZodPipe(savedViewSchema)) body: z.output<typeof savedViewSchema>) {
    return this.prisma.tx(a.tenantId, async (tx) => {
      const existing = await this.rows(tx, a, body.path);
      if (existing.some((v) => v.name.toLocaleLowerCase('tr') === body.name.toLocaleLowerCase('tr'))) throw Errors.conflict('SAVED_VIEW_NAME_TAKEN');
      if (existing.length >= SAVED_VIEW_MAX_PER_PATH) throw new AppError(HttpStatus.CONFLICT, 'SAVED_VIEW_LIMIT', { meta: { max: SAVED_VIEW_MAX_PER_PATH } });
      await tx.savedView.create({ data: { tenantId: a.tenantId, userId: a.userId, name: body.name, path: body.path, query: body.query } });
      return this.rows(tx, a, body.path);
    });
  }

  @Post(':id/delete')
  @HttpCode(200)
  remove(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tx(a.tenantId, async (tx) => {
      const v = await tx.savedView.findFirst({ where: { id, userId: a.userId, deletedAt: null }, select: { path: true } });
      if (!v) throw Errors.notFound();
      await tx.savedView.update({ where: { id }, data: { deletedAt: new Date() } });
      return this.rows(tx, a, v.path);
    });
  }
}
