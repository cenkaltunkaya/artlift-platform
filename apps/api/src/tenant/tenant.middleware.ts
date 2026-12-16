import { HttpStatus, Inject, Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Response } from 'express';
import { ENV, type Env } from '../config/env.js';
import { PrismaService } from '../db/prisma.service.js';
import { AppError } from '../common/errors.js';
import type { AppRequest, TenantContext } from '../common/request.js';

const CSRF_SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
/**
 * Ödeme sağlayıcısının tarayıcı üzerinden yaptığı geri dönüş (form POST): başlık eklenemez. Oturum çerezi kullanılmaz;
 * adresteki anahtar tahmin edilemez ve sonuç sunucudan sağlayıcıya sorularak doğrulanır.
 * Aşama 11: e-posta servisinin geri bildirimi (gizli anahtarlı adres) ve e-posta programlarının tek tıkla abonelikten
 * çıkış isteği (imzalı anahtar; oturum kullanılmaz) de başlık gönderemez.
 */
const CSRF_EXEMPT = /^\/api\/v1\/public\/(payments\/callback\/[A-Za-z0-9_-]{16,64}|email-events\/[A-Za-z0-9_-]{16,128}|email\/unsubscribe\/[A-Za-z0-9_.-]{20,400})$/;

/**
 * Her isteğin hangi firmaya ait olduğunu belirler:
 * 1) X-Tenant başlığı (mobil uygulama, testler)  2) alan adı eşleşmesi  3) varsayılan firma.
 * Ayrıca çerezle yapılan değiştirici isteklerde X-Requested-With başlığını şart koşar (CSRF koruması).
 */
@Injectable()
export class TenantMiddleware implements NestMiddleware {
  private cache = new Map<string, { value: TenantContext | null; at: number }>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async use(req: AppRequest, _res: Response, next: NextFunction) {
    try {
      if (!CSRF_SAFE.has(req.method) && !CSRF_EXEMPT.test((req.originalUrl ?? '').split('?')[0]!)) {
        const bearer = String(req.headers.authorization ?? '').startsWith('Bearer ');
        if (!bearer && req.headers['x-requested-with'] !== 'artlift') {
          throw new AppError(HttpStatus.FORBIDDEN, 'CSRF');
        }
      }
      const header = req.headers['x-tenant'];
      const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(':')[0]!.toLowerCase();
      const tenant =
        (typeof header === 'string' && header ? await this.find('slug', header) : null) ??
        (host ? await this.find('domain', host) : null) ??
        (typeof header === 'string' && header ? null : await this.find('slug', this.env.DEFAULT_TENANT_SLUG));
      if (!tenant) throw new AppError(HttpStatus.NOT_FOUND, 'TENANT_NOT_FOUND');
      req.tenant = tenant;
      next();
    } catch (e) {
      next(e);
    }
  }

  private async find(kind: 'slug' | 'domain', value: string): Promise<TenantContext | null> {
    const key = `${kind}:${value}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < 60_000) return hit.value;
    const row = await this.prisma.client.tenant.findFirst({
      where: kind === 'slug' ? { slug: value, status: 'ACTIVE' } : { domains: { has: value }, status: 'ACTIVE' },
      select: { id: true, slug: true, name: true },
    });
    this.cache.set(key, { value: row, at: Date.now() });
    return row;
  }

  clearCache() {
    this.cache.clear();
  }
}
