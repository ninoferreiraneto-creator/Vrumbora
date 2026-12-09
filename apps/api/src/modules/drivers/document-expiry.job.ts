import { Inject, Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { DriverStatus } from '@vrumbora/contracts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { ENV, type Env } from '../../env/env.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { cities, driverDocuments, driverProfiles } from '../../infrastructure/database/schema/index.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';
import { DriverApplicationService } from './driver-application.service.js';
import { AUTO_SUSPENSION_DOCUMENT_EXPIRED, KycReviewService } from './kyc-review.service.js';
import { KycRepository } from './kyc.repository.js';

const INTERVAL_MS = 60 * 60 * 1000;
const LOCK_KEY = 'job:kyc-expiry:lock';
const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000;

/**
 * Hourly: marks documents past their expiry date (in the city's own time zone) as EXPIRED,
 * suspends approved drivers who no longer meet the requirements, and deletes abandoned
 * upload tickets. A Redis lock makes sure only one API instance runs it at a time.
 */
@Injectable()
export class DocumentExpiryJob implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('DocumentExpiryJob');
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    private readonly repo: KycRepository,
    private readonly review: KycReviewService,
    private readonly applications: DriverApplicationService,
  ) {}

  onModuleInit(): void {
    // Tests call runOnce() directly so they control timing.
    if (this.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    const acquired = await this.redis.set(LOCK_KEY, '1', 'EX', 15 * 60, 'NX');
    if (!acquired) return;
    try {
      const r = await this.runOnce();
      if (r.expired || r.suspended || r.purged) this.logger.log(JSON.stringify(r));
    } catch (e) {
      this.logger.error('KYC expiry run failed', e as Error);
    } finally {
      await this.redis.del(LOCK_KEY);
    }
  }

  async runOnce(now = new Date()): Promise<{ expired: number; suspended: number; purged: number }> {
    const cityToday = sql`(${now.toISOString()}::timestamptz AT TIME ZONE ${cities.timezone})::date`;
    const due = await this.db
      .select({ id: driverDocuments.id, profileId: driverDocuments.driverProfileId })
      .from(driverDocuments)
      .innerJoin(driverProfiles, eq(driverProfiles.id, driverDocuments.driverProfileId))
      .innerJoin(cities, eq(cities.id, driverProfiles.cityId))
      .where(
        and(
          inArray(driverDocuments.status, ['APPROVED', 'PENDING_REVIEW']),
          sql`${driverDocuments.expiresOn} <= ${cityToday}`,
        ),
      );
    if (due.length) {
      await this.db
        .update(driverDocuments)
        .set({ status: 'EXPIRED' })
        .where(inArray(driverDocuments.id, due.map((d) => d.id)));
    }

    let suspended = 0;
    for (const profileId of new Set(due.map((d) => d.profileId))) {
      const profile = await this.db.transaction(async (tx) => {
        const p = await this.repo.lockProfile(tx, profileId);
        if (p?.status !== DriverStatus.APPROVED) return null;
        const snap = await this.repo.snapshot(profileId, tx);
        if (snap?.evaluation.approvable) return null;
        await this.review.setSuspended(tx, profileId, AUTO_SUSPENSION_DOCUMENT_EXPIRED, {
          actorType: 'SYSTEM',
          actorId: null,
        });
        return p;
      });
      if (profile) {
        suspended++;
        await this.review.announce(profile, DriverStatus.SUSPENDED, AUTO_SUSPENSION_DOCUMENT_EXPIRED);
      }
    }

    const purged = await this.applications.purgeStaleUploads(new Date(now.getTime() - STALE_UPLOAD_MS));
    return { expired: due.length, suspended, purged };
  }
}
