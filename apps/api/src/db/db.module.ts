import { Global, Module } from '@nestjs/common';
import { ENV, loadEnv } from '../config/env.js';
import { PrismaService } from './prisma.service.js';

/** Ortam ayarları ve veritabanı tüm modüllerde kullanılabilir. */
@Global()
@Module({
  providers: [{ provide: ENV, useFactory: () => loadEnv() }, PrismaService],
  exports: [ENV, PrismaService],
})
export class DbModule {}
