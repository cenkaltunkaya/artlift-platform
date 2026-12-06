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

  tx<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      return fn(tx);
    });
  }

  async onModuleDestroy() {
    await this.client.$disconnect();
  }
}
