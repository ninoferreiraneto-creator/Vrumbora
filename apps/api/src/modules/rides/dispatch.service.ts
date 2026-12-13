import { Inject, Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { ENV, type Env } from '../../env/env.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { rideDispatchAttempts, rideOffers, rides } from '../../infrastructure/database/schema/index.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';
import { DriverLocationStore } from '../location/index.js';
import { PricingService } from '../pricing/index.js';
import { RidesRepository, toRequestDto } from './rides.repository.js';

/** Sorted set of ride ids scored by the time their search must move on (ms since epoch). */
const TIMERS_KEY = 'dispatch:timers';
const QUOTE_PURGE_EVERY_MS = 60 * 60 * 1000;
/** What happens to offers still open when the search ends. */
const OFFER_END = { TAKEN: 'SUPERSEDED', CANCELLED: 'WITHDRAWN', EXPIRED: 'EXPIRED' } as const;

/**
 * Public dispatch (architecture §6.3, phase 2 only: favourites come in Phase 6).
 *
 * A request is offered to the closest available drivers inside a first ring (e.g. 2 km).
 * If nobody accepts before the ring times out, the next, wider ring is tried, then the last
 * ring is repeated (new drivers may have come online) until the search time runs out.
 *
 * Timers live in Redis, not in memory, so a deploy or crash never strands a ride: any API
 * instance picks up due timers, and ZREM decides which one handles each.
 */
@Injectable()
export class DispatchService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Dispatch');
  private timer?: NodeJS.Timeout;
  private lastPurge = 0;
  private running = false;

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    private readonly store: DriverLocationStore,
    private readonly pricing: PricingService,
    private readonly repo: RidesRepository,
    private readonly events: DomainEventBus,
  ) {}

  onModuleInit(): void {
    // Tests call processDue(now) themselves so they control the clock.
    if (this.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), this.env.DISPATCH_POLL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.processDue();
      if (Date.now() - this.lastPurge > QUOTE_PURGE_EVERY_MS) {
        this.lastPurge = Date.now();
        const lock = await this.redis.set('job:quote-purge:lock', '1', 'EX', 600, 'NX');
        if (lock) await this.pricing.purgeExpiredQuotes();
      }
    } catch (e) {
      this.logger.error('Dispatch tick failed', e as Error);
    } finally {
      this.running = false;
    }
  }

  async schedule(rideId: string, at: Date): Promise<void> {
    await this.redis.zadd(TIMERS_KEY, at.getTime(), rideId);
  }

  async unschedule(rideId: string): Promise<void> {
    await this.redis.zrem(TIMERS_KEY, rideId);
  }

  /** Handles every ride whose timer is due. Returns how many were handled. */
  async processDue(now = new Date()): Promise<number> {
    const due = await this.redis.zrangebyscore(TIMERS_KEY, 0, now.getTime(), 'LIMIT', 0, 100);
    let handled = 0;
    for (const rideId of due) {
      // Only the instance that removes the timer handles it.
      if ((await this.redis.zrem(TIMERS_KEY, rideId)) !== 1) continue;
      try {
        await this.advance(rideId, now);
        handled += 1;
      } catch (e) {
        this.logger.error(`Dispatch of ride ${rideId} failed; retrying shortly`, e as Error);
        await this.schedule(rideId, new Date(now.getTime() + 5000));
      }
    }
    return handled;
  }

  /** Next step for a searching ride: a wider ring, or the end of the search. */
  private async advance(rideId: string, now: Date): Promise<void> {
    const [ride] = await this.db
      .select({ status: rides.status, ring: rides.dispatchRing, searchExpiresAt: rides.searchExpiresAt })
      .from(rides)
      .where(eq(rides.id, rideId))
      .limit(1);
    if (!ride || ride.status !== 'SEARCHING') return;
    if (!ride.searchExpiresAt || now >= ride.searchExpiresAt) {
      await this.expire(rideId, now);
      return;
    }
    await this.runRing(rideId, ride.ring + 1, now);
  }

  /**
   * Offers the ride to available drivers within ring `ring` (the last ring repeats) who were
   * not offered it yet, then sets the timer for the next step.
   */
  async runRing(rideId: string, ring: number, now = new Date()): Promise<number> {
    const view = await this.repo.findView(rideId);
    if (!view || view.ride.status !== 'SEARCHING') return 0;
    const r = view.ride;
    const rule = await this.pricing.getRule(r.pricingRuleId);
    if (!rule) throw new Error(`Ride ${rideId} has no pricing rule`);
    const ringIndex = Math.min(ring, rule.dispatchRadiiM.length - 1);
    const radiusM = rule.dispatchRadiiM[ringIndex]!;

    // Never offer a ride to its own passenger's driver profile, nor again to a driver who
    // declined, backed out, countered, or still has it on screen.
    const [blocked, ownProfile] = await Promise.all([
      this.db
        .select({ id: rideDispatchAttempts.driverProfileId })
        .from(rideDispatchAttempts)
        .where(
          and(
            eq(rideDispatchAttempts.rideId, rideId),
            sql`(${rideDispatchAttempts.response} IS NULL OR ${rideDispatchAttempts.response} IN ('DECLINED','CANCELLED_BY_DRIVER','ACCEPTED','COUNTERED'))`,
          ),
        ),
      this.repo.driverProfileIdOfUser(r.passengerUserId),
    ]);
    const exclude = new Set(blocked.map((b) => b.id));
    if (ownProfile) exclude.add(ownProfile);

    const nearby = await this.store.findNearby({
      cityId: r.cityId,
      categoryId: r.vehicleCategoryId,
      lat: view.pickupLat,
      lng: view.pickupLng,
      radiusM,
      limit: rule.maxCandidatesPerRing + exclude.size,
    });
    const chosen = nearby.filter((d) => !exclude.has(d.driverProfileId)).slice(0, rule.maxCandidatesPerRing);

    const deadline = new Date(Math.min(now.getTime() + rule.ringTimeoutSec * 1000, r.searchExpiresAt?.getTime() ?? now.getTime()));
    const offered = await this.db.transaction(async (tx) => {
      const moved = await tx
        .update(rides)
        .set({ dispatchRing: ringIndex, dispatchDeadlineAt: deadline })
        .where(and(eq(rides.id, rideId), eq(rides.status, 'SEARCHING')))
        .returning({ id: rides.id });
      if (moved.length === 0 || chosen.length === 0) return [];
      // Drivers who lost an earlier race (IGNORED / TOO_LATE) can be offered the ride again.
      return tx
        .insert(rideDispatchAttempts)
        .values(
          chosen.map((d) => ({
            rideId,
            driverProfileId: d.driverProfileId,
            phase: 'PUBLIC_DISPATCH',
            ring: ringIndex,
            radiusM,
            distanceM: d.distanceM,
            notifiedAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [rideDispatchAttempts.rideId, rideDispatchAttempts.driverProfileId],
          set: {
            response: null,
            respondedAt: null,
            notifiedAt: now,
            ring: ringIndex,
            radiusM,
            distanceM: sql`excluded.distance_m`,
          },
          setWhere: sql`${rideDispatchAttempts.response} IN ('IGNORED','TOO_LATE')`,
        })
        .returning({ driverProfileId: rideDispatchAttempts.driverProfileId, distanceM: rideDispatchAttempts.distanceM });
    });

    await this.schedule(rideId, deadline);
    for (const o of offered) {
      this.events.publish('ride.request.offered', {
        driverProfileId: o.driverProfileId,
        request: toRequestDto(view, o.distanceM, now),
      });
    }
    return offered.length;
  }

  /** Nobody accepted in time. The passenger may ask again (with a higher offer if they like). */
  private async expire(rideId: string, now: Date): Promise<void> {
    const done = await this.db.transaction(async (tx) => {
      const res = await tx
        .update(rides)
        .set({ status: 'NO_DRIVERS_FOUND', dispatchDeadlineAt: null, version: sql`${rides.version} + 1` })
        .where(and(eq(rides.id, rideId), eq(rides.status, 'SEARCHING')))
        .returning({ passengerUserId: rides.passengerUserId });
      if (res.length === 0) return null;
      await this.repo.history(tx, { rideId, from: 'SEARCHING', to: 'NO_DRIVERS_FOUND', actor: 'SYSTEM' });
      return res[0]!;
    });
    if (!done) return;
    await this.withdrawPending(rideId, 'EXPIRED', now);
    this.events.publish('ride.status_changed', {
      rideId,
      status: 'NO_DRIVERS_FOUND',
      at: now.toISOString(),
      userIds: [done.passengerUserId],
    });
  }

  /**
   * Takes the request off every screen it is still on (drivers deciding, and drivers who
   * countered) and closes the negotiation: any offer still open is closed for good.
   */
  async withdrawPending(rideId: string, reason: 'TAKEN' | 'CANCELLED' | 'EXPIRED', now = new Date()): Promise<void> {
    const watchers = await this.pendingDrivers(rideId);
    await this.db
      .update(rideDispatchAttempts)
      .set({ response: 'IGNORED', respondedAt: now })
      .where(and(eq(rideDispatchAttempts.rideId, rideId), isNull(rideDispatchAttempts.response)));
    await this.db
      .update(rideOffers)
      .set({ status: OFFER_END[reason], closedAt: now })
      .where(and(eq(rideOffers.rideId, rideId), eq(rideOffers.status, 'ACTIVE')));
    if (watchers.length) {
      this.events.publish('ride.request.withdrawn', { rideId, driverProfileIds: watchers, reason });
    }
  }

  /** True when every driver offered the ride has answered (no one is still deciding). */
  async nobodyDeciding(rideId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(rideDispatchAttempts)
      .where(and(eq(rideDispatchAttempts.rideId, rideId), isNull(rideDispatchAttempts.response)));
    return (row?.n ?? 0) === 0;
  }

  /** Drivers who still have the ride on screen: deciding, or waiting on their counter-offer. */
  async pendingDrivers(rideId: string): Promise<string[]> {
    const rows = await this.db
      .select({ id: rideDispatchAttempts.driverProfileId })
      .from(rideDispatchAttempts)
      .where(
        and(
          eq(rideDispatchAttempts.rideId, rideId),
          or(isNull(rideDispatchAttempts.response), eq(rideDispatchAttempts.response, 'COUNTERED')),
        ),
      );
    return rows.map((r) => r.id);
  }

  async markResponse(
    rideId: string,
    driverProfileIds: string[],
    response: 'TOO_LATE' | 'CANCELLED_BY_DRIVER',
    now = new Date(),
  ): Promise<void> {
    if (driverProfileIds.length === 0) return;
    await this.db
      .update(rideDispatchAttempts)
      .set({ response, respondedAt: now })
      .where(and(eq(rideDispatchAttempts.rideId, rideId), inArray(rideDispatchAttempts.driverProfileId, driverProfileIds)));
  }
}
