import { Controller, Get, Query } from '@nestjs/common';
import { dispatchBoardSchema, type DispatchBoardQuery } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, type AuthContext } from '../common/request.js';
import { DispatchService } from './dispatch.service.js';

/** Ar-Ge tur 10: ofisin dağıtım panosu (salt okunur). Arıza atama izni gerekir; teknisyende yoktur (403). */
@Controller('dispatch')
export class DispatchController {
  constructor(private readonly dispatch: DispatchService) {}

  @Get('board')
  @RequirePermission('fault.assign')
  board(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(dispatchBoardSchema)) q: DispatchBoardQuery) {
    return this.dispatch.board(auth, q);
  }
}
