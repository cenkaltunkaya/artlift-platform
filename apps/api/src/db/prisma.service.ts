import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { ENV, type Env } from '../config/env.js';
import { dbRoleProblems, inspectDbRole } from './db-role.js';

export type Tx = Prisma.TransactionClient;

/**
 * Veritabanı erişimi. Uygulama, RLS'e tabi kısıtlı rolle bağlanır.
 * Firma verisine yalnızca `tx(tenantId, ...)` üzerinden erişilir: işlem başında
 * app.tenant_id ayarlanır ve PostgreSQL başka firmanın satırlarını gizler.
 * `client` yalnızca RLS'siz `tenant` tablosu için kullanılır.
 */
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  readonly client: PrismaClient;
  private readonly log = new Logger('Veritabanı');

  constructor(@Inject(ENV) private readonly env: Env) {
    this.client = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.APP_DATABASE_URL }) });
  }

  /** `timeoutMs`: toplu işlemler (içe aktarma) için varsayılan 5 sn süre sınırını uzatır. */
  tx<T>(tenantId: string, fn: (tx: Tx) => Promise<T>, opts: { timeoutMs?: number } = {}): Promise<T> {
    return this.client.$transaction(
      async (tx) => {
        // Kilit beklerken sonsuza kadar takılmasın: istek hata ile döner, bağlantı havuzu tükenmez.
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true), set_config('lock_timeout', '10s', true)`;
        return fn(tx);
      },
      opts.timeoutMs ? { timeout: opts.timeoutMs, maxWait: 10_000 } : undefined,
    );
  }

  /**
   * Güvenlik incelemesi madde 12: bağlantı rolü RLS'i aşabiliyorsa (süper kullanıcı, BYPASSRLS, tablo sahibi)
   * üretimde açılış durdurulur; geliştirmede uyarı yazılır. Ayrıntı: `db-role.ts`, docs/02-mimari.md §11.
   */
  async onModuleInit() {
    const info = await inspectDbRole(<T>(sql: TemplateStringsArray) => this.client.$queryRaw(sql) as Promise<T>);
    const problems = dbRoleProblems(info);
    if (!problems.length) return;
    const msg = `APP_DATABASE_URL rolü (${info.role}) firmalar arası satır kilidini aşabiliyor: ${problems.join(', ')}. Uygulama artlift_app gibi kısıtlı bir rolle bağlanmalı.`;
    if (this.env.NODE_ENV === 'production') throw new Error(msg);
    this.log.warn(msg);
  }

  async onModuleDestroy() {
    await this.client.$disconnect();
  }
}
