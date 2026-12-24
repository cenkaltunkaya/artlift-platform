import { Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { CurrentAuth, RequirePermission, requestMeta, type AppRequest, type AuthContext } from '../common/request.js';
import { SetupService } from './setup.service.js';

/** Denetim 24.12.2026 (urun-21): ilk kurulum adımları kartı. Yalnız ayarları yöneten (hazır rollerden yetkili) görür. */
@Controller('setup')
@RequirePermission('settings.manage')
export class SetupController {
  constructor(private readonly setup: SetupService) {}

  @Get('progress')
  progress(@CurrentAuth() auth: AuthContext) {
    return this.setup.progress(auth);
  }

  @Post('dismiss')
  @HttpCode(200)
  dismiss(@CurrentAuth() auth: AuthContext, @Req() req: AppRequest) {
    return this.setup.setDismissed(auth, true, requestMeta(req).ip);
  }

  @Post('reopen')
  @HttpCode(200)
  reopen(@CurrentAuth() auth: AuthContext, @Req() req: AppRequest) {
    return this.setup.setDismissed(auth, false, requestMeta(req).ip);
  }
}
