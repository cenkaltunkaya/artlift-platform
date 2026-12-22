import { Controller, Get, Param, ParseUUIDPipe, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { portalScorecardQuerySchema, scorecardQuerySchema } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { sendPdf } from '../common/send-file.js';
import { ScorecardService } from './scorecard.service.js';

type Q = z.output<typeof scorecardQuerySchema>;
type PQ = z.output<typeof portalScorecardQuerySchema>;

/** Ar-Ge tur 9: cari performans karnesi (panel). Teknisyen 403, başka firma / kapsam dışı 404. */
@Controller('customers/:id/scorecard')
export class CustomerScorecardController {
  constructor(private readonly svc: ScorecardService) {}

  @Get()
  @RequirePermission('customer.read', 'report.read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(scorecardQuerySchema)) q: Q) {
    return this.svc.office(auth, id, q.period);
  }

  @Get('pdf')
  @RequirePermission('customer.read', 'report.read')
  async pdf(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(scorecardQuerySchema)) q: Q, @Req() req: AppRequest, @Res() res: Response) {
    const data = await this.svc.office(auth, id, q.period);
    const r = await this.svc.pdf(auth, data, requestMeta(req).ip, false);
    sendPdf(res, r.buffer, r.filename);
  }
}

/** Portal: bina yöneticisi kendi binalarının karnesini görür/indirir (görevli ve sakin 403). */
@Controller('portal/reports/scorecard')
export class PortalScorecardController {
  constructor(private readonly svc: ScorecardService) {}

  @Get()
  @RequirePermission('portal.report_monthly')
  get(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(portalScorecardQuerySchema)) q: PQ) {
    return this.svc.portalCard(auth, q.customerId, q.period);
  }

  @Get('customers')
  @RequirePermission('portal.report_monthly')
  customers(@CurrentAuth() auth: AuthContext) {
    return this.svc.portalCustomers(auth);
  }

  @Get('pdf')
  @RequirePermission('portal.report_monthly')
  async pdf(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(portalScorecardQuerySchema)) q: PQ, @Req() req: AppRequest, @Res() res: Response) {
    const data = await this.svc.portalCard(auth, q.customerId, q.period);
    const r = await this.svc.pdf(auth, data, requestMeta(req).ip, true);
    sendPdf(res, r.buffer, r.filename);
  }
}
