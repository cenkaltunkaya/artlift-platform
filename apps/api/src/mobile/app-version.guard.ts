import { CanActivate, ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isOutdatedApp } from '@artlift/shared';
import { ENV, type Env } from '../config/env.js';
import { AppError } from '../common/errors.js';
import { ALLOW_OUTDATED_APP, isMobileRequest, type AppRequest } from '../common/request.js';

/** 426 Upgrade Required (Nest HttpStatus listesinde yok). */
const UPGRADE_REQUIRED = 426 as HttpStatus;

/** Platforma göre mağaza bağlantısı (X-App-Platform: ios / android). */
export function storeUrlFor(env: Env, platform: unknown): string {
  const p = String(platform ?? '').toLowerCase();
  if (p === 'ios') return env.MOBILE_IOS_STORE_URL;
  if (p === 'android') return env.MOBILE_ANDROID_STORE_URL;
  return env.MOBILE_ANDROID_STORE_URL || env.MOBILE_IOS_STORE_URL;
}

/**
 * Aşama 14 (M.7): mobil uygulamanın (`X-Client: mobile`) sürümü `MOBILE_MIN_VERSION`'dan eskiyse 426
 * APP_UPDATE_REQUIRED (`meta: { minVersion, storeUrl }`). `@AllowOutdatedApp()` uçları muaftır (giriş/oturum, cihaz
 * kaydı, işlenemeyen kayıt, kuyruğa giren saha gönderimleri): eski sürüm bekleyen kaydını gönderir, yeni iş başlatamaz.
 * Web istekleri etkilenmez.
 */
@Injectable()
export class AppVersionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(ENV) private readonly env: Env,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (ctx.getType() !== 'http') return true;
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    if (!isMobileRequest(req)) return true;
    if (this.reflector.getAllAndOverride<boolean>(ALLOW_OUTDATED_APP, [ctx.getHandler(), ctx.getClass()]))
      return true;
    const version = req.headers['x-app-version'];
    if (!isOutdatedApp(typeof version === 'string' ? version.trim() : undefined, this.env.MOBILE_MIN_VERSION))
      return true;
    throw new AppError(UPGRADE_REQUIRED, 'APP_UPDATE_REQUIRED', {
      meta: {
        minVersion: this.env.MOBILE_MIN_VERSION,
        storeUrl: storeUrlFor(this.env, req.headers['x-app-platform']),
      },
    });
  }
}
