import { Inject, Injectable } from '@nestjs/common';
import { DriverStatus } from '@vrumbora/contracts';
import { eq } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { driverProfiles } from '../../infrastructure/database/schema/index.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';
import { KycRepository, vehicleEligibility } from './kyc.repository.js';

export interface DispatchProfile {
  driverProfileId: string;
  userId: string;
  cityId: string;
  status: DriverStatus;
  vehicle: { id: string; vehicleCategoryId: string; make: string; model: string; color: string; year: number; plateNumber: string } | null;
  /**
   * Ride categories the active vehicle may serve today: its own category plus the cheaper
   * ones it also qualifies for (a Comfort car can take an Economy ride, not the reverse).
   */
  categoryIds: string[];
}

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
    private readonly kyc: KycRepository,
  ) {}

  /** Everything dispatch needs to know about a driver who wants to go online. */
  async getDispatchProfile(userId: string): Promise<DispatchProfile | null> {
    const profile = await this.kyc.findProfileByUser(userId);
    if (!profile) return null;
    const snap = await this.kyc.snapshot(profile.id);
    if (!snap) return null;
    const v = snap.vehicles.find((x) => x.id === profile.activeVehicleId && x.status === 'APPROVED') ?? null;
    let categoryIds: string[] = [];
    if (v) {
      const eligible = vehicleEligibility(v, snap).map((c) => c.id);
      const ownIndex = snap.categories.findIndex((c) => c.id === v.vehicleCategoryId);
      if (ownIndex >= 0 && eligible.includes(v.vehicleCategoryId)) {
        categoryIds = snap.categories.slice(0, ownIndex + 1).map((c) => c.id).filter((id) => eligible.includes(id));
      }
    }
    return {
      driverProfileId: profile.id,
      userId,
      cityId: profile.cityId,
      status: profile.status as DriverStatus,
      vehicle: v
        ? { id: v.id, vehicleCategoryId: v.vehicleCategoryId, make: v.make, model: v.model, color: v.color, year: v.year, plateNumber: v.plateNumber }
        : null,
      categoryIds,
    };
  }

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

  /** Whether passengers may save this driver as trusted, and recommend them to others. */
  async favoritePreferences(driverProfileId: string): Promise<{ acceptsFavorites: boolean; acceptsSharedFavorites: boolean } | null> {
    const [row] = await this.db
      .select({ acceptsFavorites: driverProfiles.acceptsFavorites, acceptsSharedFavorites: driverProfiles.acceptsSharedFavorites })
      .from(driverProfiles)
      .where(eq(driverProfiles.id, driverProfileId))
      .limit(1);
    return row ?? null;
  }

  async setFavoritePreferences(
    driverProfileId: string,
    input: { acceptsFavorites?: boolean; acceptsSharedFavorites?: boolean },
  ): Promise<void> {
    if (input.acceptsFavorites === undefined && input.acceptsSharedFavorites === undefined) return;
    await this.db
      .update(driverProfiles)
      .set({
        ...(input.acceptsFavorites !== undefined ? { acceptsFavorites: input.acceptsFavorites } : {}),
        ...(input.acceptsSharedFavorites !== undefined ? { acceptsSharedFavorites: input.acceptsSharedFavorites } : {}),
        updatedAt: new Date(),
      })
      .where(eq(driverProfiles.id, driverProfileId));
  }

  async invalidate(userId: string): Promise<void> {
    await this.redis.del(cacheKey(userId));
  }
}
