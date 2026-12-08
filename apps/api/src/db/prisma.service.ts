import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { ENV, type Env } from '../config/env.js';

export type Tx = Prisma.TransactionClient;

/**
 * Veritabanı erişimi. Uygulama, RLS'e tabi kısıtlı rolle bağlanır.
 * Firma verisine yalnızca `tx(tenantId, ...)` üzerinden erişilir: işlem başında
 * app.tenant_id ayarlanır ve PostgreSQL başka firmanın satırlarını gizler.
 * `client` yalnızca RLS'siz `tenant` tablosu için kullanılır.
 */
@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly client: PrismaClient;

  constructor(@Inject(ENV) env: Env) {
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

  async onModuleDestroy() {
    await this.client.$disconnect();
  }
}
