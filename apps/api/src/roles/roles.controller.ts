import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { PERMISSION_CATALOG, roleSchema } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { RolesService } from './roles.service.js';

const updateSchema = roleSchema.extend({ version: z.number().int() });
const duplicateSchema = z.object({ name: z.string().trim().min(1, 'errors.required').max(60, 'errors.too_long') });

@Controller()
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get('permissions')
  @RequirePermission('role.read')
  catalog() {
    return PERMISSION_CATALOG;
  }

  @Get('roles')
  @RequirePermission('role.read')
  list(@CurrentAuth() auth: AuthContext, @Query('archived') archived?: string) {
    return this.roles.list(auth, archived === 'true');
  }

  @Get('roles/:id')
  @RequirePermission('role.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.roles.get(auth, id);
  }

  @Post('roles')
  @RequirePermission('role.manage')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(roleSchema)) body: z.output<typeof roleSchema>, @Req() req: AppRequest) {
    return this.roles.create(auth, body, requestMeta(req).ip);
  }

  @Patch('roles/:id')
  @RequirePermission('role.manage')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateSchema)) body: z.output<typeof updateSchema>,
    @Req() req: AppRequest,
  ) {
    return this.roles.update(auth, id, body, requestMeta(req).ip);
  }

  @Post('roles/:id/duplicate')
  @RequirePermission('role.manage')
  duplicate(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(duplicateSchema)) body: z.output<typeof duplicateSchema>,
    @Req() req: AppRequest,
  ) {
    return this.roles.duplicate(auth, id, body.name, requestMeta(req).ip);
  }

  @Post('roles/:id/archive')
  @RequirePermission('role.manage')
  archive(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.roles.archive(auth, id, requestMeta(req).ip);
  }
}
