import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import type { z } from 'zod';
import { fieldChargeChargeSchema, fieldChargeListSchema, fieldChargeWaiveSchema } from '@artlift/shared';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { FieldChargeService } from './field-charge.service.js';

/** Denetim 24.12.2026 (urun-01): sahadan faturalanacaklar. Yalnız cari yetkisi olan ofis; teknisyen erişemez. */
@Controller('account/field-charges')
export class FieldChargeController {
  constructor(private readonly charges: FieldChargeService) {}

  @Get()
  @RequirePermission('account.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(fieldChargeListSchema)) q: z.output<typeof fieldChargeListSchema>) {
    return this.charges.list(auth, q.status);
  }

  @Post(':id/charge')
  @RequirePermission('account.manage')
  charge(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(fieldChargeChargeSchema)) body: z.output<typeof fieldChargeChargeSchema>, @Req() req: AppRequest) {
    return this.charges.charge(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/waive')
  @RequirePermission('account.manage')
  waive(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(fieldChargeWaiveSchema)) body: z.output<typeof fieldChargeWaiveSchema>, @Req() req: AppRequest) {
    return this.charges.waive(auth, id, body.note, requestMeta(req).ip);
  }
}
