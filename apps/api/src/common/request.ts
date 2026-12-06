import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { Permission } from '@artlift/shared';

export interface TenantContext {
  id: string;
  slug: string;
  name: string;
}

export interface AuthContext {
  userId: string;
  tenantId: string;
  sessionId: string;
  permissions: Set<string>;
  isOwner: boolean;
  mustChangePassword: boolean;
  /** Rolü iki adımlı doğrulama gerektiriyor ama kullanıcı henüz açmamış. */
  twoFactorSetupRequired: boolean;
}

export type AppRequest = Request & { tenant?: TenantContext; auth?: AuthContext };

export const IS_PUBLIC = 'isPublic';
/** Oturum gerektirmeyen uç nokta (firma bağlamı yine gerekir). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const PERMISSIONS = 'permissions';
/** Uç nokta için gereken izinler (hepsi gerekir). */
export const RequirePermission = (...permissions: Permission[]) => SetMetadata(PERMISSIONS, permissions);

export const ALLOW_PENDING_PASSWORD = 'allowPendingPassword';
/** Geçici şifreyle giriş yapmış, şifresini henüz değiştirmemiş kullanıcının da erişebileceği uç nokta. */
/** Şifre değişimi veya 2FA kurulumu beklenirken de erişilebilen uç noktalar (profil, şifre, 2FA kurulumu). */
export const AllowPendingPassword = () => SetMetadata(ALLOW_PENDING_PASSWORD, true);

export const CurrentAuth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  return req.auth!;
});

export const CurrentTenant = createParamDecorator((_: unknown, ctx: ExecutionContext): TenantContext => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  return req.tenant!;
});

export function requestMeta(req: AppRequest) {
  return { ip: req.ip ?? '', userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300) };
}
