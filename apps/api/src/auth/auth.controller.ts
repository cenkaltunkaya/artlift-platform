import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { limit } from '../common/throttle.js';
import type { Response } from 'express';
import { z } from 'zod';
import { loginSchema, passwordResetConfirmSchema, passwordResetEmailConfirmSchema, passwordResetEmailRequestSchema, passwordResetRequestSchema } from '@artlift/shared';
import { ZodPipe } from '../common/zod.pipe.js';
import { AllowOutdatedApp, CurrentTenant, Public, requestMeta, type AppRequest, type TenantContext } from '../common/request.js';
import { AuthService, type IssuedTokens, type Meta } from './auth.service.js';
import { REFRESH_COOKIE, TokenService } from './token.service.js';

const STRICT = { default: { limit: limit(10), ttl: 60_000 } };

@AllowOutdatedApp()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tokens: TokenService,
  ) {}

  private meta(req: AppRequest): Meta {
    return { ...requestMeta(req), client: req.headers['x-client'] === 'mobile' ? 'mobile' : 'web' };
  }

  /** Web: token'lar httpOnly çerezde. Mobil: gövdede döner (cihazın güvenli deposunda saklanır). */
  private respond(req: AppRequest, res: Response, t: IssuedTokens) {
    if (this.meta(req).client === 'mobile') {
      return { accessToken: t.access, refreshToken: t.refresh, mustChangePassword: t.mustChangePassword };
    }
    this.tokens.setCookies(res, t.access, t.refresh);
    return { mustChangePassword: t.mustChangePassword };
  }

  @Public()
  @Throttle(STRICT)
  @Post('login')
  @HttpCode(200)
  async login(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(loginSchema)) body: z.output<typeof loginSchema>,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respond(req, res, await this.auth.login(tenant, body, this.meta(req)));
  }

  @Public()
  @Throttle({ default: { limit: limit(30), ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @CurrentTenant() tenant: TenantContext,
    @Body() body: { refreshToken?: string } | undefined,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const raw = (req.cookies?.[REFRESH_COOKIE] as string | undefined) ?? body?.refreshToken;
    try {
      return this.respond(req, res, await this.auth.refresh(tenant, raw, this.meta(req)));
    } catch (e) {
      this.tokens.clearCookies(res);
      throw e;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(
    @CurrentTenant() tenant: TenantContext,
    @Body() body: { refreshToken?: string } | undefined,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.logout(tenant, (req.cookies?.[REFRESH_COOKIE] as string | undefined) ?? body?.refreshToken);
    this.tokens.clearCookies(res);
  }

  @Public()
  @Throttle({ default: { limit: limit(5), ttl: 60_000 } })
  @Post('password-reset/request')
  @HttpCode(202)
  async resetRequest(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(passwordResetRequestSchema)) body: z.output<typeof passwordResetRequestSchema>,
  ) {
    await this.auth.requestPasswordReset(tenant, body);
    return { ok: true };
  }

  /** Aşama 11: e-postayla sıfırlama bağlantısı iste (e-postası kayıtlıysa). Cevap her durumda aynı. */
  @Public()
  @Throttle({ default: { limit: limit(5), ttl: 60_000 } })
  @Post('password-reset/email')
  @HttpCode(202)
  async resetEmailRequest(@CurrentTenant() tenant: TenantContext, @Body(new ZodPipe(passwordResetEmailRequestSchema)) body: z.output<typeof passwordResetEmailRequestSchema>) {
    await this.auth.requestPasswordResetEmail(tenant, body);
    return { ok: true };
  }

  /** Bağlantıdaki anahtarla yeni şifre (tek kullanımlık, kısa süreli). */
  @Public()
  @Throttle(STRICT)
  @Post('password-reset/email/confirm')
  @HttpCode(204)
  async resetEmailConfirm(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(passwordResetEmailConfirmSchema)) body: z.output<typeof passwordResetEmailConfirmSchema>,
    @Req() req: AppRequest,
  ) {
    await this.auth.confirmPasswordResetEmail(tenant, body, requestMeta(req).ip);
  }

  @Public()
  @Throttle(STRICT)
  @Post('password-reset/confirm')
  @HttpCode(204)
  async resetConfirm(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(passwordResetConfirmSchema)) body: z.output<typeof passwordResetConfirmSchema>,
    @Req() req: AppRequest,
  ) {
    await this.auth.confirmPasswordReset(tenant, body, requestMeta(req).ip);
  }
}
