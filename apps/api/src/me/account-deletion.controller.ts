import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import {
  accountDeletionListSchema,
  accountDeletionResolveSchema,
  deleteAccountSchema,
} from '@artlift/shared';
import { limit } from '../common/throttle.js';
import { ZodPipe } from '../common/zod.pipe.js';
import {
  CurrentAuth,
  RequirePermission,
  requestMeta,
  type AppRequest,
  type AuthContext,
  CustomerAccess,
} from '../common/request.js';
import { AccountDeletionService } from './account-deletion.service.js';

/** Aşama 14: kişinin kendi hesabını silmesi (müşteri: anonimleştirme; personel: talep). Giriş yapmış herkes. */
@Controller('me/delete-account')
@CustomerAccess()
export class MeAccountDeletionController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Get()
  preview(@CurrentAuth() auth: AuthContext) {
    return this.deletion.preview(auth);
  }

  @Post()
  @Throttle({ default: { limit: limit(5), ttl: 60_000 } })
  @HttpCode(200)
  delete(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodPipe(deleteAccountSchema)) body: z.output<typeof deleteAccountSchema>,
    @Req() req: AppRequest,
  ) {
    return this.deletion.delete(auth, body, requestMeta(req).ip);
  }
}

/** Aşama 14: personel hesap silme talepleri (ofis, `user.archive`). */
@Controller('account-deletion-requests')
export class AccountDeletionRequestsController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Get()
  @RequirePermission('user.archive')
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(accountDeletionListSchema)) q: z.output<typeof accountDeletionListSchema>,
  ) {
    return this.deletion.list(auth, q);
  }

  @Post(':id/resolve')
  @RequirePermission('user.archive')
  resolve(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(accountDeletionResolveSchema)) body: z.output<typeof accountDeletionResolveSchema>,
    @Req() req: AppRequest,
  ) {
    return this.deletion.resolve(auth, id, body, requestMeta(req).ip);
  }
}
