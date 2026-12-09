import { Inject, Injectable } from '@nestjs/common';
import { DriverStatus } from '@vrumbora/contracts';
import { eq } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { driverProfiles } from '../../infrastructure/database/schema/index.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';

export interface DriverSummary {
  driverProfileId: string;
  status: DriverStatus;
}

const CACHE_TTL_SEC = 60;
const cacheKey = (userId: string) => `driver:status:${userId}`;

/**
 * Public API of the drivers module. Phase 3 adds KYC, vehicles and approval flows;
 * any status change must call `invalidate` so guards see it within seconds.
 */
@Injectable()
export class DriversFacade {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Cached driver status for a user (null if they never applied). */
  async getDriverSummary(userId: string): Promise<DriverSummary | null> {
    const cached = await this.redis.get(cacheKey(userId));
    if (cached) return cached === 'none' ? null : (JSON.parse(cached) as DriverSummary);

    const [row] = await this.db
      .select({ id: driverProfiles.id, status: driverProfiles.status })
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, userId))
      .limit(1);
    const summary = row
      ? { driverProfileId: row.id, status: row.status as DriverStatus }
      : null;
    await this.redis.set(cacheKey(userId), summary ? JSON.stringify(summary) : 'none', 'EX', CACHE_TTL_SEC);
    return summary;
  }

  /** Reads straight from the database, bypassing the cache (used for mode switching). */
  async getDriverSummaryFresh(userId: string): Promise<DriverSummary | null> {
    await this.invalidate(userId);
    return this.getDriverSummary(userId);
  }

  isApproved(summary: DriverSummary | null): summary is DriverSummary {
    return summary?.status === DriverStatus.APPROVED;
  }

  async invalidate(userId: string): Promise<void> {
    await this.redis.del(cacheKey(userId));
  }
}
