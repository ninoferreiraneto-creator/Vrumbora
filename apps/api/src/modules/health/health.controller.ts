import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { Public } from '../../common/auth/auth-context.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';

@Controller('health')
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Liveness: the process is up. */
  @Public()
  @SkipThrottle()
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  /** Readiness: dependencies reachable. Used by the load balancer and deploy checks. */
  @Public()
  @SkipThrottle()
  @Get('ready')
  async ready() {
    const [db, redis] = await Promise.allSettled([
      this.db.execute(sql`select 1`),
      this.redis.ping(),
    ]);
    const checks = { database: db.status === 'fulfilled', redis: redis.status === 'fulfilled' };
    if (!checks.database || !checks.redis) throw new ServiceUnavailableException(checks);
    return { status: 'ok', checks };
  }
}
