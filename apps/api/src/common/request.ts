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
  /**
   * Aşama 14 (M.8): şirket rollerinin hepsi ASSIGNED kapsamındaysa (hazır Teknisyen) cari/bina/asansör okumaları kişinin
   * işleriyle sınırlanır. Boş = TENANT (firma geneli).
   */
  dataScope?: 'TENANT' | 'ASSIGNED';
  /** Yalnız müşteri tarafı rolü olan kişi (bina yöneticisi, görevli, sakin). */
  customer?: boolean;
  /** 20.12.2026: kurucu (ana firma yetkilisi + kurucu telefonu); "Kullanıcı gözüyle bak" yalnız ona açık. */
  founder?: boolean;
  /**
   * 20.12.2026: kurucu başka bir kişinin gözüyle bakıyor (salt okunur). userId/izinler/kapsam bakılan kişinindir;
   * realUserId oturumun gerçek sahibidir (işlem geçmişi ve "Kendi hesabıma dön" için).
   */
  viewAs?: { realUserId: string };
}

export type AppRequest = Request & { tenant?: TenantContext; auth?: AuthContext };

export const IS_PUBLIC = 'isPublic';
/** Oturum gerektirmeyen uç nokta (firma bağlamı yine gerekir). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const PERMISSIONS = 'permissions';
/** Uç nokta için gereken izinler (hepsi gerekir). */
export const RequirePermission = (...permissions: Permission[]) => SetMetadata(PERMISSIONS, permissions);

export const CUSTOMER_ACCESS = 'customerAccess';
/**
 * Müşteri tarafı kişinin de kullanabileceği, portal izni istemeyen uçlar (profil, oturumlar, bildirimler, cihaz kaydı,
 * hesap silme). Bu işaret olmayan ve yalnız müşteri izinleri (portal.*) istemeyen her uç müşteri tarafına 403 döner;
 * böylece yeni eklenen personel uçları varsayılan olarak kapalıdır.
 */
export const CustomerAccess = () => SetMetadata(CUSTOMER_ACCESS, true);

export const VIEW_AS_WRITE = 'viewAsWrite';
/** "Kullanıcı gözüyle bak" kipinde de çağrılabilen yazma ucu (yalnız kipten çıkış). Diğer tüm yazmalar 403. */
export const ViewAsWrite = () => SetMetadata(VIEW_AS_WRITE, true);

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

export const ALLOW_OUTDATED_APP = 'allowOutdatedApp';
/**
 * Aşama 14 (M.7): eski uygulama sürümü de kullanabilir. Giriş/oturum, cihaz kaydı, işlenemeyen kayıt ve kuyruğa giren
 * saha gönderim uçları işaretlenir: eski sürüm bekleyen kaydını gönderir ama yeni iş başlatamaz.
 */
export const AllowOutdatedApp = () => SetMetadata(ALLOW_OUTDATED_APP, true);

/** İstek mobil uygulamadan mı (X-Client: mobile). */
export const isMobileRequest = (req: Request) => req.headers['x-client'] === 'mobile';
