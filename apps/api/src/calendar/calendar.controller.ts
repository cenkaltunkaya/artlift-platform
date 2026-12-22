import { Controller, Get, Query } from '@nestjs/common';
import { calendarQuerySchema, type CalendarQuery } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, type AuthContext } from '../common/request.js';
import { CalendarService } from './calendar.service.js';

/**
 * Ar-Ge tur 11: tek takvim (salt okunur). İzin serviste: ofis (bakım okuma + firma geneli kapsam) herkesi, bakım yapan
 * teknisyen yalnız kendini görür; diğerleri 403. Müşteri tarafı genel denetimde 403 alır.
 */
@Controller('calendar')
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  @Get()
  get(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(calendarQuerySchema)) q: CalendarQuery) {
    return this.calendar.get(auth, q);
  }
}
