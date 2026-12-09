import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import type { Env } from './env/env.js';
import { RedisIoAdapter } from './infrastructure/redis/redis-io.adapter.js';

/** Builds a configured application. Shared by main.ts and the e2e tests. */
export async function createApp(env: Env): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(env), {
    logger: env.NODE_ENV === 'test' ? ['error'] : undefined,
  });
  return configureApp(app, env);
}

export async function configureApp(app: NestExpressApplication, env: Env): Promise<INestApplication> {
  app.set('trust proxy', 1); // behind the load balancer: req.ip is the real client
  app.use(helmet());
  app.enableCors({ origin: env.CORS_ORIGINS, credentials: true });
  app.setGlobalPrefix('v1', { exclude: ['health/live', 'health/ready'] });
  app.enableShutdownHooks();
  const io = new RedisIoAdapter(app, env.REDIS_URL);
  io.connect();
  app.useWebSocketAdapter(io);
  return app;
}
