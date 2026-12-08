import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { onCallListSchema, onCallRotationSchema, setOnCallWeekSchema } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { OnCallService } from './oncall.service.js';

@Controller('on-call')
export class OnCallController {
  constructor(private readonly onCall: OnCallService) {}

  @Get()
  @RequirePermission('oncall.read')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(onCallListSchema)) q: z.output<typeof onCallListSchema>) {
    return this.onCall.list(auth, q);
  }

  @Get('now')
  @RequirePermission('oncall.read')
  now(@CurrentAuth() auth: AuthContext) {
    return this.onCall.now(auth);
  }

  @Get('staff')
  @RequirePermission('oncall.read')
  staff(@CurrentAuth() auth: AuthContext) {
    return this.onCall.staff(auth);
  }

  @Put(':weekStart')
  @RequirePermission('oncall.manage')
  setWeek(
    @CurrentAuth() auth: AuthContext,
    @Param('weekStart') weekStart: string,
    @Body(new ZodPipe(setOnCallWeekSchema)) body: z.output<typeof setOnCallWeekSchema>,
    @Req() req: AppRequest,
  ) {
    return this.onCall.setWeek(auth, weekStart, body, requestMeta(req).ip);
  }

  @Post('rotate')
  @RequirePermission('oncall.manage')
  rotate(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(onCallRotationSchema)) body: z.output<typeof onCallRotationSchema>, @Req() req: AppRequest) {
    return this.onCall.rotate(auth, body, requestMeta(req).ip);
  }
}
