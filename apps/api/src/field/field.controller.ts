import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import {
  buildingLocationSchema,
  FIELD_UNPROCESSED_MAX_FILES,
  fieldUnprocessedCloseSchema,
  fieldUnprocessedLinkSchema,
  fieldUnprocessedListSchema,
  fieldUnprocessedSchema,
  qrPermissionCreateSchema,
  qrPermissionDecideSchema,
  qrPermissionListSchema,
  type QrPermissionCreateInput,
} from '@artlift/shared';
import { AppError } from '../common/errors.js';
import { ZodPipe } from '../common/zod.pipe.js';
import type { UploadedFile } from '../common/images.js';
import {
  AllowOutdatedApp,
  CurrentAuth,
  RequirePermission,
  requestMeta,
  type AppRequest,
  type AuthContext,
} from '../common/request.js';
import { BuildingLocationService } from './building-location.service.js';
import { FieldSyncService } from './sync.service.js';
import { FieldUnprocessedService, PAYLOAD_MAX_BYTES } from './unprocessed.service.js';
import { FILE_MAX_BYTES } from './uploads.js';
import { QR_PERMISSION_APPROVER, QrPermissionService } from './qr-permission.service.js';
import { pipeFile } from '../common/send-file.js';

const upload = FileFieldsInterceptor([{ name: 'files', maxCount: FIELD_UNPROCESSED_MAX_FILES }], {
  limits: {
    fileSize: FILE_MAX_BYTES + 1,
    files: FIELD_UNPROCESSED_MAX_FILES + 1,
    fieldSize: PAYLOAD_MAX_BYTES * 2,
  },
});

/** ETag'li yanıt: istemcinin elindeki sürüm aynıysa 304 (gövdesiz). */
function sendWithEtag(req: AppRequest, res: Response, r: { etag: string; body: unknown }) {
  res.setHeader('ETag', r.etag);
  res.setHeader('Cache-Control', 'private, no-cache');
  const inm = String(req.headers['if-none-match'] ?? '');
  if (
    inm &&
    inm
      .split(',')
      .map((s) => s.trim())
      .includes(r.etag)
  ) {
    res.status(304).end();
    return;
  }
  res.status(200).json(r.body);
}

/**
 * Aşama 14 — saha paketi ve işlenemeyen saha kayıtları (mimari M.3, M.4, M.9). Paket ve katalog fiyatsızdır;
 * paket izni: maintenance.perform | fault.claim | workorder.perform | inspection.record (biri yeterli, serviste denetlenir).
 */
@Controller('field')
export class FieldController {
  constructor(
    private readonly sync: FieldSyncService,
    private readonly unprocessed: FieldUnprocessedService,
    private readonly buildingLocation: BuildingLocationService,
    private readonly qrPermissions: QrPermissionService,
  ) {}

  /**
   * 19.12.2026 — ilk işlemde konum kaydı: binada konum yoksa saha personeli kaydeder (doğruluk ≤ 50 m). İzin ve kapsam
   * serviste (ref.type'a göre maintenance.perform / fault.claim / workorder.perform|manage). Telefon kuyruğundan gelir.
   */
  @Post('buildings/:id/location')
  @AllowOutdatedApp()
  saveBuildingLocation(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(buildingLocationSchema)) body: z.output<typeof buildingLocationSchema>,
    @Req() req: AppRequest,
  ) {
    return this.buildingLocation.save(auth, id, body, requestMeta(req).ip);
  }

  @Get('sync')
  async package(@CurrentAuth() auth: AuthContext, @Req() req: AppRequest, @Res() res: Response) {
    sendWithEtag(req, res, await this.sync.package(auth));
  }

  @Get('sync/catalog')
  async catalog(@CurrentAuth() auth: AuthContext, @Req() req: AppRequest, @Res() res: Response) {
    sendWithEtag(req, res, await this.sync.catalog(auth));
  }

  /** Çok parçalı: "data" (JSON; fieldUnprocessedSchema) + en fazla 10 "files" (fotoğraf/imza). Saha izni olan personel, yalnız kendi kaydı. */
  @Post('unprocessed')
  @AllowOutdatedApp()
  @UseInterceptors(upload)
  create(
    @CurrentAuth() auth: AuthContext,
    @Body() body: { data?: string } | undefined,
    @UploadedFiles() files: { files?: UploadedFile[] } | undefined,
    @Req() req: AppRequest,
  ) {
    let raw: unknown;
    try {
      raw = JSON.parse(body?.data ?? '');
    } catch {
      throw new AppError(HttpStatus.BAD_REQUEST, 'BAD_REQUEST');
    }
    const input = new ZodPipe(fieldUnprocessedSchema).transform(raw);
    return this.unprocessed.create(auth, input, files?.files ?? [], requestMeta(req).ip);
  }

  /** Ofis: `field.unprocessed`. Teknisyen: `?mine=1` ile yalnız kendi kayıtları (diğer durumda 403). */
  @Get('unprocessed')
  @AllowOutdatedApp()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodPipe(fieldUnprocessedListSchema)) q: z.output<typeof fieldUnprocessedListSchema>,
  ) {
    return this.unprocessed.list(auth, q);
  }

  /** Ofis veya gönderen (başkası 404). */
  @Get('unprocessed/:id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.unprocessed.get(auth, id);
  }

  @Get('unprocessed/:id/files/:fileId')
  async file(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Res() res: Response,
  ) {
    const f = await this.unprocessed.file(auth, id, fileId);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    pipeFile(res, f.stream);
  }

  @Post('unprocessed/:id/link')
  @RequirePermission('field.unprocessed')
  link(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(fieldUnprocessedLinkSchema)) body: z.output<typeof fieldUnprocessedLinkSchema>,
    @Req() req: AppRequest,
  ) {
    return this.unprocessed.link(auth, id, body, requestMeta(req).ip);
  }

  @Post('unprocessed/:id/close')
  @RequirePermission('field.unprocessed')
  close(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(fieldUnprocessedCloseSchema)) body: z.output<typeof fieldUnprocessedCloseSchema>,
    @Req() req: AppRequest,
  ) {
    return this.unprocessed.close(auth, id, body, requestMeta(req).ip);
  }

  /**
   * Ar-Ge tur 6 kalanları: QR okunmuyor → ofisten izin. İstek: bakımda maintenance.perform, arızada fault.claim (serviste).
   * Liste: `?mine=1` kendi istekleri; aksi ofis (maintenance.manage). Karar: yalnız maintenance.manage.
   */
  @Post('qr-permissions')
  @AllowOutdatedApp()
  requestQr(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(qrPermissionCreateSchema)) body: QrPermissionCreateInput, @Req() req: AppRequest) {
    return this.qrPermissions.create(auth, body, requestMeta(req).ip);
  }

  @Get('qr-permissions')
  @AllowOutdatedApp()
  listQr(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(qrPermissionListSchema)) q: z.output<typeof qrPermissionListSchema>) {
    return this.qrPermissions.list(auth, q);
  }

  @Post('qr-permissions/:id/approve')
  @RequirePermission(QR_PERMISSION_APPROVER)
  approveQr(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(qrPermissionDecideSchema)) body: z.output<typeof qrPermissionDecideSchema>, @Req() req: AppRequest) {
    return this.qrPermissions.decide(auth, id, true, body.note, requestMeta(req).ip);
  }

  @Post('qr-permissions/:id/reject')
  @RequirePermission(QR_PERMISSION_APPROVER)
  rejectQr(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(qrPermissionDecideSchema)) body: z.output<typeof qrPermissionDecideSchema>, @Req() req: AppRequest) {
    return this.qrPermissions.decide(auth, id, false, body.note, requestMeta(req).ip);
  }
}
