import { Body, Controller, Get, Post, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { z } from 'zod';
import { materialBulkPriceSchema } from '@artlift/shared';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { MaterialPriceService } from './material-price.service.js';

const upload = FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } });

/** Denetim 24.12.2026 (urun-04): malzeme fiyatlarını topluca güncelleme. */
@Controller('material-prices')
export class MaterialPriceController {
  constructor(private readonly prices: MaterialPriceService) {}

  @Post('bulk')
  @RequirePermission('stock.manage')
  bulk(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(materialBulkPriceSchema)) body: z.output<typeof materialBulkPriceSchema>, @Req() req: AppRequest) {
    return this.prices.bulk(auth, body, requestMeta(req).ip);
  }

  @Get('template')
  @RequirePermission('stock.manage')
  template(@Res() res: Response) {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="fiyat-guncelleme-sablonu.xlsx"');
    res.send(this.prices.template());
  }

  /** `?commit=true` kaydeder; yoksa yalnız önizleme. */
  @Post('import')
  @RequirePermission('stock.manage')
  @UseInterceptors(upload)
  import(@CurrentAuth() auth: AuthContext, @UploadedFile() file: { buffer: Buffer; originalname: string; size: number } | undefined, @Query('commit') commit: string | undefined, @Req() req: AppRequest) {
    return this.prices.importPrices(auth, file, commit === 'true', requestMeta(req).ip);
  }
}
