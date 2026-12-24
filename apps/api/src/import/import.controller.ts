import { Controller, Get, Param, Post, Req, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';
import { FilesInterceptor } from '@nestjs/platform-express';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { ImportService, type UploadedFile } from './import.service.js';
import { buildXlsx } from '../common/xlsx.js';
import { Errors } from '../common/errors.js';

/**
 * Denetim 24.12.2026 (urun-22): boş Excel şablonları. Başlıklar aktarımın tanıdığı adlardır (plan.ts); ücret ve sözleşme
 * sütunları şablonda yoktur (sözleşme ücreti ayrı girilir).
 */
export const REGISTRY_TEMPLATES = {
  customers: { file: 'cari-sablonu.xlsx', sheet: 'Cariler', headers: ['Cari Kodu', 'Firma Adı', 'İlgili Kişi', 'Telefon', 'E-posta', 'Şehir', 'SMS Gönder', 'E-posta Gönder', 'KDV Ekle', 'E-fatura'] },
  elevators: {
    file: 'bina-asansor-sablonu.xlsx',
    sheet: 'Asansörler',
    headers: ['Cari Kodu', 'Bina Adı', 'Asansör Adı', 'Asansör Tipi', 'Tahrik', 'Bölge', 'Adres', 'Açık Adres', 'Yönetici Adı', 'Yönetici Telefonu', 'Asansör Kimlik No', 'Kapasite (kg)', 'Durak Sayısı', 'Marka', 'Montaj Yılı', 'Etiket', 'Etiket Tarihi', 'Sonraki Etiket Tarihi', 'Bakım Personeli', 'Arıza Personeli'],
  },
} as const;

const upload = FilesInterceptor('files', 2, { limits: { fileSize: 10 * 1024 * 1024 } });

/**
 * Liftdesk / Excel'den cari, bina ve asansör aktarımı. İki adım: önizleme (yazmaz) ve kaydet.
 * İstemci aynı dosyaları kaydet adımında tekrar gönderir; sunucuda geçici dosya tutulmaz.
 */
@Controller('import')
export class ImportController {
  constructor(private readonly imports: ImportService) {}

  /** Boş şablon (yalnız başlık satırı): `customers` ya da `elevators`. */
  @Get('registry/template/:kind')
  @RequirePermission('customer.import')
  template(@Param('kind') kind: string, @Res() res: Response) {
    if (kind !== 'customers' && kind !== 'elevators') throw Errors.notFound();
    const tpl = REGISTRY_TEMPLATES[kind];
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${tpl.file}"`);
    res.send(buildXlsx(tpl.sheet, [[...tpl.headers]], tpl.headers.map((h) => Math.max(14, h.length + 4))));
  }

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
