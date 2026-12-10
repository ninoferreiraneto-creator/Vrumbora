import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type OfferStatus, type RideDto, type RideOfferDto, type RideRequestDto } from '@vrumbora/contracts';
import { and, asc, count, eq, lte, sql, type SQL } from 'drizzle-orm';
import { AppError } from '../../common/errors/app-error.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import {
  driverProfiles,
  rideDispatchAttempts,
  rideOffers,
  rides,
  users,
  vehicles,
} from '../../infrastructure/database/schema/index.js';
import { FavoritesFacade } from '../favorites/index.js';
import { PricingService } from '../pricing/index.js';
import { DispatchService } from './dispatch.service.js';
import { RidesRepository, toRequestDto } from './rides.repository.js';
import { RidesService } from './rides.service.js';

/**
 * Fair negotiation with a protective floor (architecture §6.4).
 *
 * - The passenger may only raise their offer while searching, up to the quote's maximum.
 * - A driver who has the request on screen may propose a higher price (a counter-offer),
 *   up to the maximum, a limited number of times; it stays open for a short time.
 * - The passenger picks one counter-offer (or none). Accepting goes through the same
 *   race-free assignment as a driver accepting the passenger's price.
 *
 * Every amount sits inside [floor, max]: checked here, and again by a database trigger.
 * Raises and counter-offers lock the ride row, so a counter can never end up at or below a
 * raise that happened at the same moment.
 */
@Injectable()
export class NegotiationService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly rides: RidesService,
    private readonly repo: RidesRepository,
    private readonly pricing: PricingService,
    private readonly dispatch: DispatchService,
    private readonly events: DomainEventBus,
    private readonly favorites: FavoritesFacade,
  ) {}

  // ---- Passenger -------------------------------------------------------------------------

  async raise(userId: string, rideId: string, amountMinor: number, now = new Date()): Promise<RideDto> {
    const step = await this.stepOf(rideId);
    const superseded = await this.db.transaction(async (tx) => {
      const [ride] = await tx.select().from(rides).where(eq(rides.id, rideId)).for('update').limit(1);
      if (!ride || ride.passengerUserId !== userId) throw new AppError(ErrorCode.NOT_FOUND);
      if (ride.status !== 'SEARCHING') throw new AppError(ErrorCode.INVALID_RIDE_TRANSITION);
      const min = ride.passengerOfferMinor + step;
      if (amountMinor < min || amountMinor > ride.maximumOfferFareMinor || amountMinor % step !== 0) {
        throw new AppError(ErrorCode.OFFER_OUT_OF_RANGE, undefined, { min, max: ride.maximumOfferFareMinor, step });
      }
      await tx
        .update(rides)
        .set({ passengerOfferMinor: amountMinor, version: sql`${rides.version} + 1` })
        .where(eq(rides.id, rideId));
      await tx
        .update(rideOffers)
        .set({ status: 'SUPERSEDED', closedAt: now })
        .where(and(eq(rideOffers.rideId, rideId), eq(rideOffers.status, 'ACTIVE'), sql`${rideOffers.kind} <> 'DRIVER_COUNTER'`));
      await tx.insert(rideOffers).values({ rideId, kind: 'PASSENGER_RAISE', amountMinor, createdAt: now });
      // Counter-offers at or below the new price are pointless now: the driver can simply accept.
      return tx
        .update(rideOffers)
        .set({ status: 'SUPERSEDED', closedAt: now })
        .where(
          and(
            eq(rideOffers.rideId, rideId),
            eq(rideOffers.kind, 'DRIVER_COUNTER'),
            eq(rideOffers.status, 'ACTIVE'),
            lte(rideOffers.amountMinor, amountMinor),
          ),
        )
        .returning({ id: rideOffers.id, driverProfileId: rideOffers.driverProfileId });
    });

    const watchers = await this.dispatch.pendingDrivers(rideId);
    if (watchers.length) this.events.publish('ride.request.updated', { rideId, offerMinor: amountMinor, driverProfileIds: watchers });
    for (const o of superseded) {
      this.events.publish('ride.offer.closed', {
        rideId,
        offerId: o.id,
        status: 'SUPERSEDED',
        userIds: [userId],
        driverProfileIds: o.driverProfileId ? [o.driverProfileId] : [],
      });
    }
    return this.rides.view(rideId, 'PASSENGER');
  }

  /** Counter-offers still open on the passenger's ride, cheapest first. */
  async listOffers(userId: string, rideId: string, now = new Date()): Promise<RideOfferDto[]> {
    const ride = await this.rides.rideOf(rideId);
    if (ride.passengerUserId !== userId) throw new AppError(ErrorCode.NOT_FOUND);
    await this.expireStale(rideId, now);
    if (ride.status !== 'SEARCHING') return [];
    return this.offerDtos(userId, and(eq(rideOffers.rideId, rideId), eq(rideOffers.kind, 'DRIVER_COUNTER'), eq(rideOffers.status, 'ACTIVE')));
  }

  async acceptOffer(userId: string, rideId: string, offerId: string, now = new Date()): Promise<RideDto> {
    const ride = await this.rides.rideOf(rideId);
    if (ride.passengerUserId !== userId) throw new AppError(ErrorCode.NOT_FOUND);
    if (ride.status !== 'SEARCHING') throw new AppError(ErrorCode.INVALID_RIDE_TRANSITION);
    const offer = await this.counterOf(rideId, offerId);
    if (offer.status !== 'ACTIVE') throw new AppError(ErrorCode.OFFER_NOT_FOUND);
    if (offer.expiresAt! <= now) {
      await this.close(rideId, offerId, 'EXPIRED', now, userId, offer.driverProfileId!);
      throw new AppError(ErrorCode.OFFER_EXPIRED);
    }

    // The driver must still be online and free; otherwise the offer is gone.
    let state;
    try {
      state = await this.rides.availableState(offer.driverProfileId!);
    } catch {
      await this.close(rideId, offerId, 'WITHDRAWN', now, userId, offer.driverProfileId!);
      throw new AppError(ErrorCode.OFFER_NOT_FOUND);
    }
    const { id: attemptId } = await this.rides.openAttempt(offer.driverProfileId!, rideId);
    await this.rides.assign({
      rideId,
      driverProfileId: offer.driverProfileId!,
      state,
      attemptId,
      via: 'COUNTER_OFFER',
      offer: { id: offer.id, amountMinor: offer.amountMinor },
      actor: 'PASSENGER',
      actorId: userId,
      now,
    });
    return this.rides.view(rideId, 'PASSENGER');
  }

  async declineOffer(userId: string, rideId: string, offerId: string, now = new Date()): Promise<void> {
    const ride = await this.rides.rideOf(rideId);
    if (ride.passengerUserId !== userId) throw new AppError(ErrorCode.NOT_FOUND);
    const offer = await this.counterOf(rideId, offerId);
    if (offer.status !== 'ACTIVE') throw new AppError(ErrorCode.OFFER_NOT_FOUND);
    await this.close(rideId, offerId, 'DECLINED', now, null, offer.driverProfileId!);
  }

  // ---- Driver ----------------------------------------------------------------------------

  async counter(driverProfileId: string, rideId: string, amountMinor: number, now = new Date()): Promise<RideRequestDto> {
    await this.rides.availableState(driverProfileId);
    await this.rides.openAttempt(driverProfileId, rideId);
    const ride0 = await this.rides.rideOf(rideId);
    const rule = await this.pricing.getRule(ride0.pricingRuleId);
    if (!rule) throw new AppError(ErrorCode.NOT_FOUND);
    if (rule.maxCounterOffersPerDriver === 0) throw new AppError(ErrorCode.COUNTER_LIMIT_REACHED, undefined, { max: 0 });
    const step = rule.roundingIncrementMinor;

    const { offerId, passengerUserId, replaced } = await this.db.transaction(async (tx) => {
      const [ride] = await tx.select().from(rides).where(eq(rides.id, rideId)).for('update').limit(1);
      if (!ride || ride.status !== 'SEARCHING') throw new AppError(ErrorCode.RIDE_ALREADY_TAKEN);
      const [{ used } = { used: 0 }] = await tx
        .select({ used: count() })
        .from(rideOffers)
        .where(and(eq(rideOffers.rideId, rideId), eq(rideOffers.driverProfileId, driverProfileId), eq(rideOffers.kind, 'DRIVER_COUNTER')));
      if (used >= rule.maxCounterOffersPerDriver) {
        throw new AppError(ErrorCode.COUNTER_LIMIT_REACHED, undefined, { max: rule.maxCounterOffersPerDriver });
      }
      const min = ride.passengerOfferMinor + step;
      if (amountMinor < min || amountMinor > ride.maximumOfferFareMinor || amountMinor % step !== 0) {
        throw new AppError(ErrorCode.OFFER_OUT_OF_RANGE, undefined, { min, max: ride.maximumOfferFareMinor, step });
      }
      // A new counter replaces the driver's previous one.
      const old = await tx
        .update(rideOffers)
        .set({ status: 'WITHDRAWN', closedAt: now })
        .where(and(eq(rideOffers.rideId, rideId), eq(rideOffers.driverProfileId, driverProfileId), eq(rideOffers.status, 'ACTIVE')))
        .returning({ id: rideOffers.id });
      const [attempt] = await tx
        .update(rideDispatchAttempts)
        .set({ response: 'COUNTERED', respondedAt: now })
        .where(and(eq(rideDispatchAttempts.rideId, rideId), eq(rideDispatchAttempts.driverProfileId, driverProfileId)))
        .returning({ distanceM: rideDispatchAttempts.distanceM });
      const [row] = await tx
        .insert(rideOffers)
        .values({
          rideId,
          driverProfileId,
          kind: 'DRIVER_COUNTER',
          amountMinor,
          distanceToPickupM: attempt?.distanceM ?? null,
          expiresAt: new Date(now.getTime() + rule.counterOfferTtlSec * 1000),
          createdAt: now,
        })
        .returning({ id: rideOffers.id });
      return { offerId: row!.id, passengerUserId: ride.passengerUserId, replaced: old.map((o) => o.id) };
    });

    for (const id of replaced) {
      this.events.publish('ride.offer.closed', { rideId, offerId: id, status: 'WITHDRAWN', userIds: [passengerUserId], driverProfileIds: [] });
    }
    const [dto] = await this.offerDtos(passengerUserId, eq(rideOffers.id, offerId));
    this.events.publish('ride.offer.countered', { passengerUserId, offer: dto! });
    return this.requestFor(driverProfileId, rideId);
  }

  // ---- shared ----------------------------------------------------------------------------

  /** The request as this driver sees it now (with their negotiation state). */
  private async requestFor(driverProfileId: string, rideId: string): Promise<RideRequestDto> {
    const view = await this.repo.findView(rideId);
    const [attempt] = await this.db
      .select({ distanceM: rideDispatchAttempts.distanceM, notifiedAt: rideDispatchAttempts.notifiedAt })
      .from(rideDispatchAttempts)
      .where(and(eq(rideDispatchAttempts.rideId, rideId), eq(rideDispatchAttempts.driverProfileId, driverProfileId)))
      .limit(1);
    if (!view || !attempt) throw new AppError(ErrorCode.RIDE_REQUEST_NOT_FOUND);
    const counters = await this.repo.counterStates([rideId], driverProfileId);
    return toRequestDto(view, attempt.distanceM, attempt.notifiedAt, counters.get(rideId));
  }

  private async stepOf(rideId: string): Promise<number> {
    const ride = await this.rides.rideOf(rideId);
    const rule = await this.pricing.getRule(ride.pricingRuleId);
    if (!rule) throw new AppError(ErrorCode.NOT_FOUND);
    return rule.roundingIncrementMinor;
  }

  private async counterOf(rideId: string, offerId: string) {
    const [offer] = await this.db
      .select()
      .from(rideOffers)
      .where(and(eq(rideOffers.id, offerId), eq(rideOffers.rideId, rideId), eq(rideOffers.kind, 'DRIVER_COUNTER')))
      .limit(1);
    if (!offer) throw new AppError(ErrorCode.OFFER_NOT_FOUND);
    return offer;
  }

  private async close(rideId: string, offerId: string, status: OfferStatus, now: Date, passengerUserId: string | null, driverProfileId: string) {
    const res = await this.db
      .update(rideOffers)
      .set({ status, closedAt: now })
      .where(and(eq(rideOffers.id, offerId), eq(rideOffers.status, 'ACTIVE')))
      .returning({ id: rideOffers.id });
    if (res.length === 0) throw new AppError(ErrorCode.OFFER_NOT_FOUND);
    this.events.publish('ride.offer.closed', {
      rideId,
      offerId,
      status,
      userIds: passengerUserId ? [passengerUserId] : [],
      driverProfileIds: [driverProfileId],
    });
  }

  /** Marks counter-offers past their time as expired (screens count down on their own). */
  private async expireStale(rideId: string, now: Date): Promise<void> {
    await this.db
      .update(rideOffers)
      .set({ status: 'EXPIRED', closedAt: now })
      .where(
        and(
          eq(rideOffers.rideId, rideId),
          eq(rideOffers.kind, 'DRIVER_COUNTER'),
          eq(rideOffers.status, 'ACTIVE'),
          lte(rideOffers.expiresAt, now),
        ),
      );
  }

  private async offerDtos(passengerUserId: string, where: SQL | undefined): Promise<RideOfferDto[]> {
    const rows = await this.db
      .select({
        offer: rideOffers,
        firstName: users.firstName,
        make: vehicles.make,
        model: vehicles.model,
        color: vehicles.color,
        year: vehicles.year,
      })
      .from(rideOffers)
      .innerJoin(driverProfiles, eq(driverProfiles.id, rideOffers.driverProfileId))
      .innerJoin(users, eq(users.id, driverProfiles.userId))
      .leftJoin(vehicles, eq(vehicles.id, driverProfiles.activeVehicleId))
      .where(where)
      .orderBy(asc(rideOffers.amountMinor), asc(rideOffers.createdAt));
    const trusted = await this.favorites.trustedAmong(passengerUserId, rows.map((r) => r.offer.driverProfileId!));
    return rows.map((r) => ({
      id: r.offer.id,
      rideId: r.offer.rideId,
      amountMinor: r.offer.amountMinor,
      status: r.offer.status as OfferStatus,
      expiresAt: r.offer.expiresAt!.toISOString(),
      createdAt: r.offer.createdAt.toISOString(),
      distanceToPickupM: r.offer.distanceToPickupM,
      driver: {
        firstName: r.firstName,
        vehicle: r.make && r.model && r.color && r.year ? { make: r.make, model: r.model, color: r.color, year: r.year } : null,
        isFavorite: trusted.has(r.offer.driverProfileId!),
      },
    }));
  }
}
