import { Inject, Injectable } from '@nestjs/common';
import {
  DRIVER_RATING_TAGS,
  ErrorCode,
  PASSENGER_RATING_TAGS,
  type RateRideInput,
  type RatingDto,
  type RatingTag,
} from '@vrumbora/contracts';
import { eq, sql, type AnyColumn } from 'drizzle-orm';
import { AppError } from '../../common/errors/app-error.js';
import { isUniqueViolation } from '../../common/errors/pg-errors.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { driverProfiles, passengerProfiles, ratings } from '../../infrastructure/database/schema/index.js';
import { RidesRepository } from './rides.repository.js';
import { RidesService } from './rides.service.js';

/** How long after a completed ride either side may still rate it. */
const RATING_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Both sides rate each other once per completed ride. The rating and the ratee's running
 * average are written in one transaction; ratings are append-only in the database.
 */
@Injectable()
export class RatingsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly rides: RidesService,
    private readonly repo: RidesRepository,
  ) {}

  async rateAsPassenger(userId: string, rideId: string, input: RateRideInput, now = new Date()): Promise<RatingDto> {
    const ride = await this.rides.rideOf(rideId);
    if (ride.passengerUserId !== userId) throw new AppError(ErrorCode.NOT_FOUND);
    this.checkRateable(ride, input, DRIVER_RATING_TAGS, now);
    const driverUserId = await this.repo.driverUserId(ride.driverProfileId!);
    return this.save({ rideId, raterUserId: userId, rateeUserId: driverUserId!, raterRole: 'PASSENGER', input }, async (tx, stars) => {
      await tx
        .update(driverProfiles)
        .set(runningAverage(driverProfiles.ratingAvg, driverProfiles.ratingCount, stars))
        .where(eq(driverProfiles.id, ride.driverProfileId!));
    });
  }

  async rateAsDriver(userId: string, driverProfileId: string, rideId: string, input: RateRideInput, now = new Date()): Promise<RatingDto> {
    const ride = await this.rides.rideOf(rideId);
    if (ride.driverProfileId !== driverProfileId) throw new AppError(ErrorCode.NOT_FOUND);
    this.checkRateable(ride, input, PASSENGER_RATING_TAGS, now);
    return this.save({ rideId, raterUserId: userId, rateeUserId: ride.passengerUserId, raterRole: 'DRIVER', input }, async (tx, stars) => {
      await tx
        .insert(passengerProfiles)
        .values({ userId: ride.passengerUserId, ratingAvg: String(stars), ratingCount: 1 })
        .onConflictDoUpdate({
          target: passengerProfiles.userId,
          set: runningAverage(passengerProfiles.ratingAvg, passengerProfiles.ratingCount, stars),
        });
    });
  }

  private checkRateable(
    ride: { status: string; completedAt: Date | null },
    input: RateRideInput,
    allowedTags: readonly RatingTag[],
    now: Date,
  ): void {
    if (ride.status !== 'COMPLETED' || !ride.completedAt) throw new AppError(ErrorCode.RATING_NOT_ALLOWED);
    if (now.getTime() - ride.completedAt.getTime() > RATING_WINDOW_MS) throw new AppError(ErrorCode.RATING_NOT_ALLOWED);
    if (input.tags.some((t) => !allowedTags.includes(t))) throw new AppError(ErrorCode.VALIDATION_FAILED);
  }

  private async save(
    r: { rideId: string; raterUserId: string; rateeUserId: string; raterRole: 'PASSENGER' | 'DRIVER'; input: RateRideInput },
    updateRatee: (tx: Parameters<Parameters<Database['transaction']>[0]>[0], stars: number) => Promise<void>,
  ): Promise<RatingDto> {
    try {
      const row = await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(ratings)
          .values({
            rideId: r.rideId,
            raterUserId: r.raterUserId,
            rateeUserId: r.rateeUserId,
            raterRole: r.raterRole,
            stars: r.input.stars,
            tags: [...new Set(r.input.tags)],
            comment: r.input.comment || null,
          })
          .returning();
        await updateRatee(tx, r.input.stars);
        return row!;
      });
      return {
        rideId: row.rideId,
        stars: row.stars,
        tags: row.tags as RatingTag[],
        comment: row.comment,
        createdAt: row.createdAt.toISOString(),
      };
    } catch (e) {
      if (isUniqueViolation(e, 'ratings_ride_role_uq')) throw new AppError(ErrorCode.ALREADY_RATED);
      throw e;
    }
  }
}

/** avg' = (avg·n + stars) / (n + 1), computed in SQL so concurrent ratings cannot lose updates. */
function runningAverage(avg: AnyColumn, count: AnyColumn, stars: number) {
  return {
    ratingAvg: sql`ROUND((COALESCE(${avg}, 0) * ${count} + ${stars})::numeric / (${count} + 1), 2)`,
    ratingCount: sql`${count} + 1`,
  };
}
