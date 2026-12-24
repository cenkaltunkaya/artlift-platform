import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { createUserSchema, listQuerySchema, reauthSchema, updateUserSchema } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { UsersService } from './users.service.js';
import { AuthService } from '../auth/auth.service.js';
import { limit } from '../common/throttle.js';

/** Aşama 12: açık işten ayrılış maddesi varsa gerekçe zorunlu (gövde boş da gelebilir — eski istemciler). */
const archiveBody = z.preprocess((v) => v ?? {}, z.object({ reason: z.string().trim().max(500, 'errors.too_long').default(''), successorId: z.string().uuid('errors.invalid').nullish() }));

@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly authService: AuthService,
  ) {}

  @Get()
  @RequirePermission('user.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(listQuerySchema)) q: z.output<typeof listQuerySchema>) {
    return this.users.list(auth, q);
  }

  @Get(':id')
  @RequirePermission('user.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.get(auth, id);
  }

  @Post()
  @RequirePermission('user.create')
  create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodPipe(createUserSchema)) body: z.output<typeof createUserSchema>,
    @Req() req: AppRequest,
  ) {
    return this.users.create(auth, body, requestMeta(req).ip);
  }

  @Patch(':id')
  @RequirePermission('user.update')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateUserSchema)) body: z.output<typeof updateUserSchema>,
    @Req() req: AppRequest,
  ) {
    return this.users.update(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/archive')
  @RequirePermission('user.archive')
  archive(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(archiveBody)) body: z.output<typeof archiveBody>, @Req() req: AppRequest) {
    return this.users.archive(auth, id, requestMeta(req).ip, body.reason, body.successorId ?? null);
  }

  @Post(':id/restore')
  @RequirePermission('user.archive')
  restore(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.users.restore(auth, id, requestMeta(req).ip);
  }

  @Post(':id/reset-password')
  @RequirePermission('user.reset_password')
  resetPassword(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.users.resetPassword(auth, id, requestMeta(req).ip);
  }

  /** guvenlik-18: telefonunu kaybeden kişinin iki adımlı doğrulamasını yalnız yetkili (kendi şifresiyle) sıfırlar. */
  @Post(':id/2fa/reset')
  @RequirePermission('user.reset_password')
  @Throttle({ default: { limit: limit(5), ttl: 60_000 } })
  @HttpCode(204)
  async resetTwoFactor(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reauthSchema)) body: z.output<typeof reauthSchema>, @Req() req: AppRequest) {
    await this.authService.totpAdminReset(auth, id, body, requestMeta(req).ip);
  }

  @Get(':id/sessions')
  @RequirePermission('user.manage_sessions')
  sessions(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.sessions(auth, id);
  }

  @Post(':id/sessions/revoke')
  @RequirePermission('user.manage_sessions')
  revokeSessions(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.users.revokeSessions(auth, id, requestMeta(req).ip);
  }
}
