import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { Logger } from '@nestjs/common';
import { loadEnv } from './config/env.js';
import { productionSafetyProblems } from './config/safety.js';

export async function createApp() {
  const env = loadEnv();
  // guvenlik-28: canlıda korumaları kapatan ayar varsa açılışta yüksek sesle yazılır ("Sorunları tara" da gösterir).
  for (const p of productionSafetyProblems(env)) new Logger('Güvenlik ayarı').error(`CANLIDA TEHLİKELİ AYAR: ${p}`);
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn', 'log'] });
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cookieParser());
  app.setGlobalPrefix('api/v1');
  app.enableCors({ origin: env.WEB_ORIGINS.split(',').map((s) => s.trim()), credentials: true });
  app.enableShutdownHooks();
  return { app, env };
}
