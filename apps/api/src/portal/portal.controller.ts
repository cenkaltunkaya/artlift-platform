import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { createInviteSchema, INVITE_SCOPES, portalFaultSchema, registerCodeRequestSchema, registerSchema, rejectSchema } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { limit } from '../common/throttle.js';
import { CurrentAuth, CurrentTenant, CustomerAccess, Public, RequirePermission, requestMeta, type AppRequest, type AuthContext, type TenantContext } from '../common/request.js';
import { FaultPdfService } from '../faults/fault-pdf.service.js';
import { sendPdf } from '../faults/fault.controller.js';
import { MaintenancePdfService } from '../maintenance/maintenance-pdf.service.js';
import { PortalService } from './portal.service.js';

/** Oturumsuz: kayıt ve kayıt kodunun çözümü (asansör QR'ı veya davet kodu). */
@Controller('public/portal')
export class PublicPortalController {
  constructor(private readonly portal: PortalService) {}

  @Public()
  @Throttle({ default: { limit: limit(20), ttl: 60_000 } })
  @Get('code/:code')
  resolve(@CurrentTenant() tenant: TenantContext, @Param('code') code: string) {
    return this.portal.resolveCode(tenant, code.slice(0, 40));
  }

  /** guvenlik-02: kayıt formundaki numaraya doğrulama kodu (firma ayarı açıksa). */
  @Public()
  @Throttle({ default: { limit: limit(5), ttl: 60_000 } })
  @Post('register/code')
  @HttpCode(200)
  registerCode(@CurrentTenant() tenant: TenantContext, @Body(new ZodPipe(registerCodeRequestSchema)) body: z.output<typeof registerCodeRequestSchema>) {
    return this.portal.requestRegisterCode(tenant, body);
  }

  @Public()
  @Throttle({ default: { limit: limit(5), ttl: 60_000 } })
  @Post('register')
  register(@CurrentTenant() tenant: TenantContext, @Body(new ZodPipe(registerSchema)) body: z.output<typeof registerSchema>, @Req() req: AppRequest) {
    return this.portal.register(tenant, body, requestMeta(req).ip);
  }
}

/** Müşteri tarafı kişilerin ekranları; her istek kişinin bina kapsamıyla sınırlıdır. */
@Controller('portal')
export class PortalController {
  constructor(
    private readonly portal: PortalService,
    private readonly maintenancePdf: MaintenancePdfService,
    private readonly faultPdf: FaultPdfService,
  ) {}

  @Get('home')
  @RequirePermission('portal.read')
  home(@CurrentAuth() auth: AuthContext) {
    return this.portal.home(auth);
  }

  @Get('by-code/:code')
  @RequirePermission('portal.read')
  byCode(@CurrentAuth() auth: AuthContext, @Param('code') code: string) {
    return this.portal.byCode(auth, code.slice(0, 40));
  }

  @Get('elevators/:id')
  @RequirePermission('portal.read')
  elevator(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.portal.elevator(auth, id);
  }

  @Get('maintenance/:id/pdf')
  @RequirePermission('portal.read')
  async maintenanceFile(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { shortNames } = await this.portal.assertRecordInScope(auth, 'maintenance', id);
    const r = await this.maintenancePdf.renderInternal(auth.tenantId, id, { shortNames });
    sendPdf(res, r.buffer, r.filename);
  }

  @Get('faults/:id/pdf')
  @RequirePermission('portal.read')
  async faultFile(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { shortNames } = await this.portal.assertRecordInScope(auth, 'fault', id);
    const r = await this.faultPdf.renderInternal(auth.tenantId, id, { shortNames });
    sendPdf(res, r.buffer, r.filename);
  }

  @Post('faults')
  @RequirePermission('portal.report')
  report(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(portalFaultSchema)) body: z.output<typeof portalFaultSchema>, @Req() req: AppRequest) {
    return this.portal.reportFault(auth, body, requestMeta(req).ip);
  }

  @Get('approvals')
  @RequirePermission('portal.approve')
  approvals(@CurrentAuth() auth: AuthContext) {
    return this.portal.myApprovals(auth);
  }

  /** Onay/ret: bina yöneticisi (portal.approve) veya ofis (portal.manage); yetki serviste. */
  @Post('approvals/:userId/approve')
  @CustomerAccess()
  approve(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Req() req: AppRequest) {
    return this.portal.decide(auth, userId, true, '', requestMeta(req).ip);
  }

  @Post('approvals/:userId/reject')
  @CustomerAccess()
  reject(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Body(new ZodPipe(rejectSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.portal.decide(auth, userId, false, body.reason, requestMeta(req).ip);
  }
}

const usersQuery = z.object({
  status: z.enum(['PENDING', 'ACTIVE', 'INACTIVE']).optional(),
  q: z.string().trim().max(100).optional(),
  customerId: z.uuid().optional(),
  buildingId: z.uuid().optional(),
});

/** Ofis: müşteri tarafı kişiler ve davet kodları. */
@Controller()
export class PortalAdminController {
  constructor(private readonly portal: PortalService) {}

  @Get('customer-users')
  @RequirePermission('portal.manage')
  users(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(usersQuery)) q: z.output<typeof usersQuery>) {
    return this.portal.customerUsers(auth, q);
  }

  @Post('customer-users/:id/deactivate')
  @RequirePermission('portal.manage')
  deactivate(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.portal.deactivate(auth, id, requestMeta(req).ip);
  }

  @Get('invite-codes')
  @RequirePermission('portal.manage')
  invites(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(z.object({ scopeType: z.enum(INVITE_SCOPES), scopeId: z.uuid() }))) q: { scopeType: string; scopeId: string }) {
    return this.portal.invites(auth, q.scopeType, q.scopeId);
  }

  @Post('invite-codes')
  @RequirePermission('portal.manage')
  createInvite(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createInviteSchema)) body: z.output<typeof createInviteSchema>, @Req() req: AppRequest) {
    return this.portal.createInvite(auth, body, requestMeta(req).ip);
  }

  @Post('invite-codes/:id/archive')
  @RequirePermission('portal.manage')
  archiveInvite(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.portal.archiveInvite(auth, id, requestMeta(req).ip);
  }
}
