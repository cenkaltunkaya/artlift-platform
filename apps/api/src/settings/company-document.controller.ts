import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req, Res, UploadedFile as FilePart, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { COMPANY_DOCUMENT_FILE_MAX_BYTES, companyDocumentSchema } from '@artlift/shared';
import type { UploadedFile } from '../common/images.js';
import { sendFile } from '../common/send-file.js';
import { limit } from '../common/throttle.js';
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

  /** Taranmış belge (çok parçalı "file"; fotoğraf ya da PDF, en çok 10 MB). */
  @Post(':id/file')
  @RequirePermission('settings.manage')
  @Throttle({ default: { limit: limit(20), ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: COMPANY_DOCUMENT_FILE_MAX_BYTES + 1, files: 1 } }))
  setFile(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @FilePart() file: UploadedFile | undefined, @Req() req: AppRequest) {
    return this.docs.setFile(auth, id, file, requestMeta(req).ip);
  }

  @Get(':id/file')
  @RequirePermission('settings.read')
  async file(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    sendFile(res, await this.docs.file(auth, id));
  }

  @Post(':id/file/remove')
  @HttpCode(200)
  @RequirePermission('settings.manage')
  removeFile(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.docs.removeFile(auth, id, requestMeta(req).ip);
  }
}
