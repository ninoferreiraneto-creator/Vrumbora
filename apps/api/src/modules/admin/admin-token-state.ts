import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { adminUsers } from '../../infrastructure/database/schema/index.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';

export interface AdminTokenStatus {
  version: number;
  active: boolean;
}

const key = (adminId: string) => `admin:token-state:${adminId}`;
const CACHE_TTL_SEC = 300;

/**
 * Whether an admin's tokens are still good. Every admin token carries the account's token
 * version; disabling the account, changing its role or scope, or resetting its credentials
 * bumps the version and clears this cache, so older tokens fail on the next request.
 */
@Injectable()
export class AdminTokenState {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async current(adminId: string): Promise<AdminTokenStatus | null> {
    const cached = await this.redis.get(key(adminId));
    if (cached) return cached === 'none' ? null : (JSON.parse(cached) as AdminTokenStatus);
    const [row] = await this.db
      .select({ version: adminUsers.tokenVersion, status: adminUsers.status })
      .from(adminUsers)
      .where(eq(adminUsers.id, adminId))
      .limit(1);
    const status = row ? { version: row.version, active: row.status === 'ACTIVE' } : null;
    await this.redis.set(key(adminId), status ? JSON.stringify(status) : 'none', 'EX', CACHE_TTL_SEC);
    return status;
  }

  async invalidate(adminId: string): Promise<void> {
    await this.redis.del(key(adminId));
  }
}
