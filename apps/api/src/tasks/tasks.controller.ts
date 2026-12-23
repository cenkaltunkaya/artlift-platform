import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { completeTaskSchema, createTaskSchema, taskListSchema, updateTaskSchema } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { assertCompanyUser } from '../staff/common.js';
import { TasksService } from './tasks.service.js';

/**
 * Ar-Ge tur 11: görevler. Görme ve kendi görevini tamamlama task.read; açma, düzenleme, iptal task.manage.
 * Yalnız firma kullanıcıları; kapsamlı kişi yalnız kendisine atananları görür.
 */
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @RequirePermission('task.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(taskListSchema)) q: z.output<typeof taskListSchema>) {
    assertCompanyUser(auth);
    return this.tasks.list(auth, q);
  }

  @Get('assignees')
  @RequirePermission('task.manage')
  assignees(@CurrentAuth() auth: AuthContext) {
    assertCompanyUser(auth);
    return this.tasks.assignees(auth);
  }

  @Get(':id')
  @RequirePermission('task.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    assertCompanyUser(auth);
    return this.tasks.get(auth, id);
  }

  @Post()
  @RequirePermission('task.manage')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createTaskSchema)) body: z.output<typeof createTaskSchema>, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.tasks.create(auth, body, requestMeta(req).ip);
  }

  @Patch(':id')
  @RequirePermission('task.manage')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateTaskSchema)) body: z.output<typeof updateTaskSchema>,
    @Req() req: AppRequest,
  ) {
    assertCompanyUser(auth);
    return this.tasks.update(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/complete')
  @RequirePermission('task.read')
  complete(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(completeTaskSchema)) body: z.output<typeof completeTaskSchema>,
    @Req() req: AppRequest,
  ) {
    assertCompanyUser(auth);
    return this.tasks.complete(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/cancel')
  @RequirePermission('task.manage')
  cancel(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.tasks.cancel(auth, id, requestMeta(req).ip);
  }
}
