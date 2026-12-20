import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { callerLookupSchema, callNoteDoneSchema, callNoteListSchema, createCallNoteSchema } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { assertCompanyUser } from '../staff/common.js';
import { CallNotesService } from './call-notes.service.js';

/** Görüşme notları (20.12.2026). Görme call.read; yazma ve "Geri dönüldü" call.manage. Yalnız firma kullanıcıları. */
@Controller('calls')
export class CallNotesController {
  constructor(private readonly calls: CallNotesService) {}

  @Get()
  @RequirePermission('call.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(callNoteListSchema)) q: z.output<typeof callNoteListSchema>) {
    assertCompanyUser(auth);
    return this.calls.list(auth, q);
  }

  @Get('lookup')
  @RequirePermission('call.read')
  lookup(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(callerLookupSchema)) q: z.output<typeof callerLookupSchema>) {
    assertCompanyUser(auth);
    return this.calls.lookup(auth, q.phone);
  }

  @Post()
  @RequirePermission('call.manage')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createCallNoteSchema)) body: z.output<typeof createCallNoteSchema>, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.calls.create(auth, body, requestMeta(req).ip);
  }

  @Post(':id/done')
  @RequirePermission('call.manage')
  done(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(callNoteDoneSchema)) body: z.output<typeof callNoteDoneSchema>,
    @Req() req: AppRequest,
  ) {
    assertCompanyUser(auth);
    return this.calls.markDone(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/archive')
  @RequirePermission('call.manage')
  archive(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    assertCompanyUser(auth);
    return this.calls.archive(auth, id, requestMeta(req).ip);
  }
}
