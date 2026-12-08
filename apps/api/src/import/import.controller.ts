import { Controller, Post, Req, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { ImportService, type UploadedFile } from './import.service.js';

const upload = FilesInterceptor('files', 2, { limits: { fileSize: 10 * 1024 * 1024 } });

/**
 * Liftdesk / Excel'den cari, bina ve asansör aktarımı. İki adım: önizleme (yazmaz) ve kaydet.
 * İstemci aynı dosyaları kaydet adımında tekrar gönderir; sunucuda geçici dosya tutulmaz.
 */
@Controller('import')
export class ImportController {
  constructor(private readonly imports: ImportService) {}

  @Post('registry/preview')
  @RequirePermission('customer.import')
  @UseInterceptors(upload)
  preview(@CurrentAuth() auth: AuthContext, @UploadedFiles() files: UploadedFile[] | undefined) {
    return this.imports.preview(auth, files ?? []);
  }

  @Post('registry/commit')
  @RequirePermission('customer.import')
  @UseInterceptors(upload)
  commit(@CurrentAuth() auth: AuthContext, @UploadedFiles() files: UploadedFile[] | undefined, @Req() req: AppRequest) {
    return this.imports.commit(auth, files ?? [], requestMeta(req).ip);
  }
}
