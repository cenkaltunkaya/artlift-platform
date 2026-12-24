import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { companyDocumentSchema } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { CompanyDocumentService } from './company-document.service.js';

const updateSchema = companyDocumentSchema.extend({ version: z.number().int().min(1) });

/** Denetim 24.12.2026 (urun-18): firma belgeleri (Ayarlar). Görme settings.read, yazma settings.manage. */
@Controller('company-documents')
export class CompanyDocumentController {
  constructor(private readonly docs: CompanyDocumentService) {}

  @Get()
  @RequirePermission('settings.read')
  list(@CurrentAuth() auth: AuthContext) {
    return this.docs.list(auth);
  }

  @Post()
  @RequirePermission('settings.manage')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(companyDocumentSchema)) body: z.output<typeof companyDocumentSchema>, @Req() req: AppRequest) {
    return this.docs.create(auth, body, requestMeta(req).ip);
  }

  @Put(':id')
  @RequirePermission('settings.manage')
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateSchema)) body: z.output<typeof updateSchema>, @Req() req: AppRequest) {
    return this.docs.update(auth, id, body, requestMeta(req).ip);
  }

  @Post(':id/delete')
  @HttpCode(200)
  @RequirePermission('settings.manage')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.docs.remove(auth, id, requestMeta(req).ip);
  }
}
