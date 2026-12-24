import { Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { UploadedFile as Upload } from '../common/images.js';
import { CurrentAuth, CustomerAccess, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { USER_PHOTO_MAX_BYTES, UserPhotoService } from './user-photo.service.js';
import { pipeFile } from '../common/send-file.js';

/**
 * Profil fotoğrafı (22.12.2026). Müşteri tarafı kişi de kendi fotoğrafını yükleyebilir (CustomerAccess); başkasının
 * fotoğrafını görme/kaldırma kuralları serviste denetlenir.
 */
@Controller()
@CustomerAccess()
export class UserPhotoController {
  constructor(private readonly photos: UserPhotoService) {}

  @Post('me/photo')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: USER_PHOTO_MAX_BYTES + 1, files: 1 } }))
  upload(@CurrentAuth() auth: AuthContext, @UploadedFile() file: Upload | undefined, @Req() req: AppRequest) {
    return this.photos.upload(auth, file, requestMeta(req).ip);
  }

  @Delete('me/photo')
  removeOwn(@CurrentAuth() auth: AuthContext, @Req() req: AppRequest) {
    return this.photos.remove(auth, auth.userId, requestMeta(req).ip);
  }

  @Delete('users/:id/photo')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: AppRequest) {
    return this.photos.remove(auth, id, requestMeta(req).ip);
  }

  @Get('users/:id/photo')
  async read(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: Record<string, unknown>, @Res() res: Response) {
    const str = (x: unknown) => (typeof x === 'string' ? x : undefined);
    const f = await this.photos.read(auth, id, str(q.v), { e: str(q.e), s: str(q.s) });
    res.setHeader('Content-Type', f.mime);
    // Adres dosya kimliğini taşır; içerik değişmez. Kişisel veri: yalnız tarayıcı önbelleği (private).
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    pipeFile(res, f.stream);
  }
}
