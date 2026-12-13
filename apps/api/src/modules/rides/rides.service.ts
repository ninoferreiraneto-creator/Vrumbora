import { Inject, Injectable } from '@nestjs/common';
import { randomInt, timingSafeEqual } from 'node:crypto';
import {
  ErrorCode,
  MAX_PIN_ATTEMPTS,
  type ActiveRideResponse,
  type CreateRideInput,
  type FavoriteDriverDto,
  type RideDto,
  type RideRequestDto,
  type RideStatus,
} from '@vrumbora/contracts';
import { and, eq, gt, isNull, or, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { UserPrincipal } from '../../common/auth/auth-context.js';
import { AppError } from '../../common/errors/app-error.js';
import { isUniqueViolation } from '../../common/errors/pg-errors.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { DB, type Database, type DbOrTx } from '../../infrastructure/database/database.module.js';
import { rideDispatchAttempts, rideOffers, rides } from '../../infrastructure/database/schema/index.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';
import { haversineM } from '../../infrastructure/routing/routing.js';
import { FavoritesFacade } from '../favorites/index.js';
import { LedgerFacade } from '../ledger/index.js';
import { PromotionsFacade } from '../promotions/index.js';
import { DriverLocationStore, type DriverLiveState } from '../location/index.js';
import { PricingService } from '../pricing/index.js';
import { DispatchService } from './dispatch.service.js';
import { nextStatus, type RideAction, type RideActor } from './ride-state.js';
import { RidesRepository, toRideDto, type RideRow } from './rides.repository.js';

export const traceKey = (rideId: string) => `ride:trace:${rideId}`;
const TRACE_TTL_SEC = 2 * 24 * 60 * 60;
/** Trip path simplification tolerance in degrees (~5 m): keeps the shape, drops jitter. */
const TRACE_SIMPLIFY_DEG = 0.00005;

/** A 4-digit code from a cryptographic random source. */
const newPin = () => String(randomInt(0, 10_000)).padStart(4, '0');
const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

@Injectable()
export class RidesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly repo: RidesRepository,
    private readonly pricing: PricingService,
    private readonly dispatch: DispatchService,
    private readonly store: DriverLocationStore,
    private readonly events: DomainEventBus,
    private readonly favorites: FavoritesFacade,
    private readonly ledger: LedgerFacade,
    private readonly promos: PromotionsFacade,
  ) {}

  // ---- Passenger -------------------------------------------------------------------------

  async request(userId: string, input: CreateRideInput, now = new Date()): Promise<RideDto> {
    const quote = await this.pricing.getQuote(input.quoteId);
    if (!quote || quote.passengerUserId !== userId) throw new AppError(ErrorCode.NOT_FOUND);
    if (quote.expiresAt <= now) throw new AppError(ErrorCode.QUOTE_EXPIRED);
    const rule = await this.pricing.getRule(quote.pricingRuleId);
    if (!rule) throw new AppError(ErrorCode.NOT_FOUND);
    const step = rule.roundingIncrementMinor;
    if (
      input.offerMinor < quote.minimumFloorFareMinor ||
      input.offerMinor > quote.maximumOfferFareMinor ||
      input.offerMinor % step !== 0
    ) {
      throw new AppError(ErrorCode.OFFER_OUT_OF_RANGE, undefined, {
        min: quote.minimumFloorFareMinor,
        max: quote.maximumOfferFareMinor,
        step,
      });
    }

    if (input.applyCredits) await this.assertCreditsEnabled(quote.cityId);
    const searchMs = rule.dispatchRadiiM.length * rule.ringTimeoutSec * 1000;
    let rideId: string;
    try {
      rideId = await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(rides)
          .values({
            passengerUserId: userId,
            cityId: quote.cityId,
            vehicleCategoryId: quote.vehicleCategoryId,
            fareQuoteId: quote.id,
            pricingRuleId: quote.pricingRuleId,
            status: 'SEARCHING',
            dispatchPhase: 'PUBLIC_DISPATCH',
            dispatchRing: 0,
            searchExpiresAt: new Date(now.getTime() + searchMs),
            pickup: quote.pickup,
            dropoff: quote.dropoff,
            pickupAddress: quote.pickupAddress,
            dropoffAddress: quote.dropoffAddress,
            distanceM: quote.distanceM,
            durationS: quote.durationS,
            routePolyline: quote.routePolyline,
            currency: quote.currency,
            suggestedFareMinor: quote.suggestedFareMinor,
            minimumFloorFareMinor: quote.minimumFloorFareMinor,
            maximumOfferFareMinor: quote.maximumOfferFareMinor,
            passengerOfferMinor: input.offerMinor,
            paymentMethod: input.paymentMethod,
            applyCredits: input.applyCredits,
            requestedAt: now,
          })
          .returning({ id: rides.id });
        await this.repo.history(tx, { rideId: row!.id, from: null, to: 'SEARCHING', actor: 'PASSENGER', actorId: userId });
        await tx.insert(rideOffers).values({ rideId: row!.id, kind: 'PASSENGER_OFFER', amountMinor: input.offerMinor, createdAt: now });
        if (input.promoCode) {
          const country = await this.ledger.countryForCity(quote.cityId, tx);
          if (!country) throw new AppError(ErrorCode.PROMO_INVALID);
          await this.promos.reserve(tx, { userId, rideId: row!.id, countryId: country.countryId, code: input.promoCode, offerMinor: input.offerMinor }, now);
        }
        return row!.id;
      });
    } catch (e) {
      if (isUniqueViolation(e, 'rides_fare_quote_id_unique')) throw new AppError(ErrorCode.QUOTE_ALREADY_USED);
      if (isUniqueViolation(e, 'rides_one_active_per_passenger')) throw new AppError(ErrorCode.ACTIVE_RIDE_IN_PROGRESS);
      throw e;
    }

    await this.dispatch.startSearch(rideId, now);
    return this.view(rideId, 'PASSENGER');
  }

  /** The passenger does not want to wait for their trusted drivers: search everyone now. */
  async skipPriority(userId: string, rideId: string, now = new Date()): Promise<RideDto> {
    const ride = await this.rideOf(rideId);
    if (ride.passengerUserId !== userId) throw new AppError(ErrorCode.NOT_FOUND);
    if (ride.status !== 'SEARCHING' || ride.dispatchPhase !== 'PRIORITY_FAVORITES') throw new AppError(ErrorCode.INVALID_RIDE_TRANSITION);
    await this.dispatch.advanceNow(rideId, now);
    return this.view(rideId, 'PASSENGER');
  }

  /** Save the driver of a completed ride as a trusted driver. */
  async saveFavorite(userId: string, rideId: string): Promise<FavoriteDriverDto> {
    const ride = await this.rideOf(rideId);
    if (ride.passengerUserId !== userId) throw new AppError(ErrorCode.NOT_FOUND);
    if (ride.status !== 'COMPLETED' || !ride.driverProfileId) throw new AppError(ErrorCode.FAVORITE_NOT_ALLOWED);
    return this.favorites.addFromRide(userId, ride.driverProfileId, rideId);
  }

  async cancelByPassenger(userId: string, rideId: string, reason: string | undefined, now = new Date()): Promise<RideDto> {
    const ride = await this.rideOf(rideId);
    if (ride.passengerUserId !== userId) throw new AppError(ErrorCode.NOT_FOUND);
    await this.cancel(ride, 'PASSENGER_CANCEL', 'PASSENGER', userId, reason, now);
    return this.view(rideId, 'PASSENGER');
  }

  /** Ops tool for stuck or disputed rides; any active status. */
  async cancelByAdmin(adminId: string, rideId: string, reason: string, now = new Date()): Promise<void> {
    const ride = await this.rideOf(rideId);
    await this.cancel(ride, 'ADMIN_CANCEL', 'ADMIN', adminId, reason, now);
  }

  private async cancel(ride: RideRow, action: RideAction, actor: RideActor, actorId: string, reason: string | undefined, now: Date) {
    const from = ride.status as RideStatus;
    const to = nextStatus(from, action, actor);
    await this.db.transaction(async (tx) => {
      const res = await tx
        .update(rides)
        .set({
          status: to,
          cancelledAt: now,
          cancelledBy: actor,
          cancellationReason: reason ?? null,
          dispatchDeadlineAt: null,
          version: sql`${rides.version} + 1`,
        })
        .where(and(eq(rides.id, ride.id), eq(rides.status, from)))
        .returning({ id: rides.id });
      if (res.length === 0) throw new AppError(ErrorCode.INVALID_RIDE_TRANSITION);
      await this.repo.history(tx, { rideId: ride.id, from, to, actor, actorId, metadata: reason ? { reason } : {} });
    });
    await this.dispatch.unschedule(ride.id);
    if (from === 'SEARCHING') await this.dispatch.withdrawPending(ride.id, 'CANCELLED', now);
    if (ride.driverProfileId) await this.releaseDriver(ride.driverProfileId, ride.id);
    await this.announce(ride, to, now);
  }

  async active(user: UserPrincipal): Promise<ActiveRideResponse> {
    const rideId =
      user.mode === 'DRIVER' && user.driverProfileId
        ? await this.repo.activeRideIdForDriver(user.driverProfileId)
        : await this.repo.activeRideIdForPassenger(user.userId);
    return { ride: rideId ? await this.view(rideId, user.mode === 'DRIVER' ? 'DRIVER' : 'PASSENGER') : null };
  }

  /** A ride is visible to its passenger and to the driver assigned to it. */
  async get(user: UserPrincipal, rideId: string): Promise<RideDto> {
    const view = await this.repo.findView(rideId);
    if (!view) throw new AppError(ErrorCode.NOT_FOUND);
    if (view.ride.passengerUserId === user.userId) return this.toDto(view, 'PASSENGER');
    if (user.driverProfileId && view.ride.driverProfileId === user.driverProfileId) return this.toDto(view, 'DRIVER');
    throw new AppError(ErrorCode.NOT_FOUND);
  }

  // ---- Driver: requests ------------------------------------------------------------------

  listRequests(driverProfileId: string): Promise<RideRequestDto[]> {
    return this.repo.pendingRequestsForDriver(driverProfileId);
  }

  /**
   * The driver takes the ride at the passenger's current offer. First to accept wins (see
   * assign). A driver who countered may still accept the passenger's price instead.
   */
  async accept(driverProfileId: string, rideId: string, now = new Date()): Promise<RideDto> {
    const state = await this.availableState(driverProfileId);
    const attempt = await this.openAttempt(driverProfileId, rideId);
    const won = await this.assign({
      rideId,
      driverProfileId,
      state,
      attemptId: attempt.id,
      via: attempt.phase === 'PRIORITY_FAVORITES' ? 'FAVORITE_PRIORITY' : 'PUBLIC_ACCEPT',
      actor: 'DRIVER',
      actorId: driverProfileId,
      now,
    });
    if (!won) {
      await this.dispatch.markResponse(rideId, [driverProfileId], 'TOO_LATE', now);
      throw new AppError(ErrorCode.RIDE_ALREADY_TAKEN);
    }
    return this.view(rideId, 'DRIVER');
  }

  /** Online and free to take a ride, or the matching error. */
  async availableState(driverProfileId: string): Promise<DriverLiveState> {
    const state = await this.store.get(driverProfileId);
    if (!state) throw new AppError(ErrorCode.DRIVER_OFFLINE);
    if (state.status !== 'AVAILABLE') throw new AppError(ErrorCode.ACTIVE_RIDE_IN_PROGRESS);
    return state;
  }

  /** The driver's dispatch attempt that is still open (deciding or countered). */
  async openAttempt(driverProfileId: string, rideId: string): Promise<{ id: string; phase: string }> {
    const [attempt] = await this.db
      .select({ id: rideDispatchAttempts.id, phase: rideDispatchAttempts.phase })
      .from(rideDispatchAttempts)
      .where(
        and(
          eq(rideDispatchAttempts.rideId, rideId),
          eq(rideDispatchAttempts.driverProfileId, driverProfileId),
          or(isNull(rideDispatchAttempts.response), eq(rideDispatchAttempts.response, 'COUNTERED')),
        ),
      )
      .limit(1);
    if (attempt) return attempt;
    const ride = await this.repo.findView(rideId);
    if (ride && ride.ride.status !== 'SEARCHING') throw new AppError(ErrorCode.RIDE_ALREADY_TAKEN);
    throw new AppError(ErrorCode.RIDE_REQUEST_NOT_FOUND);
  }

  /**
   * Gives the ride to a driver, at the passenger's offer or at an accepted counter-offer.
   * The conditional UPDATE (… WHERE status = 'SEARCHING') is the referee: when two drivers
   * (or a driver and the passenger) act at the same moment exactly one row is updated, and
   * the partial unique index stops a driver from holding two rides even if something slips.
   * Returns false when the ride was no longer searching.
   */
  async assign(p: {
    rideId: string;
    driverProfileId: string;
    state: DriverLiveState;
    attemptId: string;
    via: 'PUBLIC_ACCEPT' | 'FAVORITE_PRIORITY' | 'COUNTER_OFFER';
    /** Accepted counter-offer; absent = the passenger's own offer. */
    offer?: { id: string; amountMinor: number };
    actor: RideActor;
    actorId: string;
    now: Date;
  }): Promise<boolean> {
    const { rideId, driverProfileId, state, now } = p;
    let won: { passengerUserId: string } | null;
    try {
      won = await this.db.transaction(async (tx) => {
        if (p.offer) {
          const ok = await tx
            .update(rideOffers)
            .set({ status: 'ACCEPTED', closedAt: now })
            .where(and(eq(rideOffers.id, p.offer.id), eq(rideOffers.status, 'ACTIVE'), gt(rideOffers.expiresAt, now)))
            .returning({ id: rideOffers.id });
          if (ok.length === 0) throw new AppError(ErrorCode.OFFER_EXPIRED);
        }
        const res = await tx
          .update(rides)
          .set({
            status: nextStatus('SEARCHING', 'ASSIGN', 'DRIVER'),
            driverProfileId,
            vehicleId: state.vehicleId,
            agreedFareMinor: p.offer ? p.offer.amountMinor : sql`${rides.passengerOfferMinor}`,
            assignedAt: now,
            assignedVia: p.via,
            dispatchDeadlineAt: null,
            // Safety PIN, only for passengers who turned it on.
            startPin: sql`CASE WHEN EXISTS (SELECT 1 FROM passenger_profiles pp
              WHERE pp.user_id = ${rides.passengerUserId} AND pp.safety_pin_enabled) THEN ${newPin()} ELSE NULL END`,
            pinFailedAttempts: 0,
            version: sql`${rides.version} + 1`,
          })
          .where(and(eq(rides.id, rideId), eq(rides.status, 'SEARCHING')))
          .returning({ passengerUserId: rides.passengerUserId, agreed: rides.agreedFareMinor });
        if (res.length === 0) {
          if (p.offer) throw new AppError(ErrorCode.RIDE_ALREADY_TAKEN);
          return null;
        }
        await tx
          .update(rideDispatchAttempts)
          .set({ response: 'ACCEPTED', respondedAt: now })
          .where(eq(rideDispatchAttempts.id, p.attemptId));
        // The passenger's open offer is what was agreed, unless a counter-offer won.
        await tx
          .update(rideOffers)
          .set({ status: p.offer ? 'SUPERSEDED' : 'ACCEPTED', closedAt: now })
          .where(and(eq(rideOffers.rideId, rideId), eq(rideOffers.status, 'ACTIVE'), sql`${rideOffers.kind} <> 'DRIVER_COUNTER'`));
        await this.repo.history(tx, {
          rideId,
          from: 'SEARCHING',
          to: 'DRIVER_ASSIGNED',
          actor: p.actor,
          actorId: p.actorId,
          metadata: { via: p.via, agreedFareMinor: res[0]!.agreed, driverProfileId },
        });
        return res[0]!;
      });
    } catch (e) {
      if (isUniqueViolation(e, 'rides_one_active_per_driver')) {
        throw new AppError(p.offer ? ErrorCode.OFFER_NOT_FOUND : ErrorCode.ACTIVE_RIDE_IN_PROGRESS);
      }
      throw e;
    }
    if (!won) return false;

    await this.store.put({ ...state, status: 'ON_RIDE', rideId });
    await this.dispatch.unschedule(rideId);
    await this.dispatch.withdrawPending(rideId, 'TAKEN', now);
    this.events.publish('ride.status_changed', {
      rideId,
      status: 'DRIVER_ASSIGNED',
      at: now.toISOString(),
      userIds: [won.passengerUserId, state.userId],
    });
    return true;
  }

  /** Not interested. A driver who countered withdraws their counter-offer this way too. */
  async decline(driverProfileId: string, rideId: string, now = new Date()): Promise<void> {
    const res = await this.db
      .update(rideDispatchAttempts)
      .set({ response: 'DECLINED', respondedAt: now })
      .where(
        and(
          eq(rideDispatchAttempts.rideId, rideId),
          eq(rideDispatchAttempts.driverProfileId, driverProfileId),
          or(isNull(rideDispatchAttempts.response), eq(rideDispatchAttempts.response, 'COUNTERED')),
        ),
      )
      .returning({ id: rideDispatchAttempts.id });
    if (res.length === 0) throw new AppError(ErrorCode.RIDE_REQUEST_NOT_FOUND);
    const withdrawn = await this.db
      .update(rideOffers)
      .set({ status: 'WITHDRAWN', closedAt: now })
      .where(and(eq(rideOffers.rideId, rideId), eq(rideOffers.driverProfileId, driverProfileId), eq(rideOffers.status, 'ACTIVE')))
      .returning({ id: rideOffers.id });
    if (withdrawn.length) {
      const ride = await this.rideOf(rideId);
      for (const o of withdrawn) {
        this.events.publish('ride.offer.closed', { rideId, offerId: o.id, status: 'WITHDRAWN', userIds: [ride.passengerUserId], driverProfileIds: [] });
      }
    }
    this.events.publish('ride.request.withdrawn', { rideId, driverProfileIds: [driverProfileId], reason: 'DECLINED' });
    // Everyone offered so far said no: widen the search now instead of waiting out the ring.
    if (await this.dispatch.nobodyDeciding(rideId)) await this.dispatch.advanceNow(rideId, now);
  }

  // ---- Driver: trip ----------------------------------------------------------------------

  async arrived(driverProfileId: string, rideId: string, now = new Date()): Promise<RideDto> {
    await this.driverStep(driverProfileId, rideId, 'ARRIVE', { arrivedAt: now }, now);
    return this.view(rideId, 'DRIVER');
  }

  async start(driverProfileId: string, rideId: string, pin: string | undefined, now = new Date()): Promise<RideDto> {
    await this.checkPin(driverProfileId, rideId, pin);
    await this.redis.del(traceKey(rideId));
    await this.driverStep(driverProfileId, rideId, 'START', { startedAt: now }, now);
    return this.view(rideId, 'DRIVER');
  }

  /**
   * Safety PIN: the trip starts only with the passenger's code. Wrong codes are counted in
   * the database (atomic increment), and after MAX_PIN_ATTEMPTS the trip is locked and the
   * safety team is alerted: someone may be trying to take a passenger who is not theirs.
   */
  private async checkPin(driverProfileId: string, rideId: string, pin: string | undefined): Promise<void> {
    const ride = await this.rideOf(rideId);
    if (ride.driverProfileId !== driverProfileId) throw new AppError(ErrorCode.NOT_FOUND);
    if (!ride.startPin || ride.status !== 'DRIVER_ARRIVED') return;
    if (ride.pinFailedAttempts >= MAX_PIN_ATTEMPTS) throw new AppError(ErrorCode.PIN_LOCKED);
    if (!pin) throw new AppError(ErrorCode.PIN_REQUIRED);
    if (safeEqual(pin, ride.startPin)) return;
    const [r] = await this.db
      .update(rides)
      .set({ pinFailedAttempts: sql`${rides.pinFailedAttempts} + 1` })
      .where(and(eq(rides.id, rideId), sql`${rides.pinFailedAttempts} < ${MAX_PIN_ATTEMPTS}`))
      .returning({ attempts: rides.pinFailedAttempts });
    const attempts = r?.attempts ?? MAX_PIN_ATTEMPTS;
    if (attempts >= MAX_PIN_ATTEMPTS) {
      this.events.publish('ride.pin_locked', { rideId, passengerUserId: ride.passengerUserId, driverProfileId });
      throw new AppError(ErrorCode.PIN_LOCKED);
    }
    throw new AppError(ErrorCode.PIN_INVALID, undefined, { left: MAX_PIN_ATTEMPTS - attempts });
  }

  /** Ends the trip. Phase 4 is cash: the passenger pays the agreed fare to the driver. */
  async complete(driverProfileId: string, rideId: string, now = new Date()): Promise<RideDto> {
    const ride = await this.rideOf(rideId);
    if (ride.driverProfileId !== driverProfileId) throw new AppError(ErrorCode.NOT_FOUND);
    const points = await this.tracePoints(rideId);
    let actualDistanceM = 0;
    for (let i = 1; i < points.length; i += 1) actualDistanceM += haversineM(points[i - 1]!, points[i]!);
    const routeTrace =
      points.length >= 2
        ? sql`ST_Simplify(ST_GeomFromText(${`LINESTRING(${points.map((p) => `${p.lng} ${p.lat}`).join(',')})`}, 4326), ${TRACE_SIMPLIFY_DEG})::geography`
        : null;
    await this.driverStep(
      driverProfileId,
      rideId,
      'COMPLETE',
      {
        completedAt: now,
        // Without a GPS trace there is no measured distance (null, not 0 km).
        actualDistanceM: points.length >= 2 ? Math.round(actualDistanceM) : null,
        actualDurationS: ride.startedAt ? Math.max(0, Math.round((now.getTime() - ride.startedAt.getTime()) / 1000)) : null,
        ...(routeTrace ? { routeTrace: routeTrace as unknown as string } : {}),
      },
      now,
      // Money moves in the same transaction as the status: both happen or neither does.
      async (tx) => {
        const country = await this.ledger.countryForCity(ride.cityId, tx);
        if (!country) throw new Error(`city ${ride.cityId} has no country`);
        const promoDiscountMinor = await this.promos.applyForRide(tx, rideId, ride.agreedFareMinor!, now);
        const s = await this.ledger.settleRide(tx, {
          promoDiscountMinor,
          rideId,
          passengerUserId: ride.passengerUserId,
          driverProfileId,
          currency: ride.currency,
          fareMinor: ride.agreedFareMinor!,
          applyCredits: ride.applyCredits,
          country,
        });
        return { creditsAppliedMinor: s.creditsAppliedMinor, cashPayableMinor: s.cashPayableMinor, promoDiscountMinor: s.promoDiscountMinor };
      },
    );
    await this.redis.del(traceKey(rideId));
    await this.releaseDriver(driverProfileId, rideId);
    // Over the country's debt limit: no new rides until the driver settles with the company.
    if (await this.ledger.driverOverDebtLimit(driverProfileId, ride.cityId)) await this.store.remove(driverProfileId);
    return this.view(rideId, 'DRIVER');
  }

  /**
   * The driver backs out before the trip starts: the passenger is not left stranded, the
   * ride goes back to SEARCHING (with a fresh search window) and this driver is excluded.
   */
  async cancelByDriver(driverProfileId: string, rideId: string, reason: string | undefined, now = new Date()): Promise<void> {
    const ride = await this.rideOf(rideId);
    if (ride.driverProfileId !== driverProfileId) throw new AppError(ErrorCode.NOT_FOUND);
    const from = ride.status as RideStatus;
    const to = nextStatus(from, 'DRIVER_CANCEL', 'DRIVER');
    const rule = await this.pricing.getRule(ride.pricingRuleId);
    const searchMs = (rule?.dispatchRadiiM.length ?? 1) * (rule?.ringTimeoutSec ?? 30) * 1000;
    await this.db.transaction(async (tx) => {
      const res = await tx
        .update(rides)
        .set({
          status: to,
          driverProfileId: null,
          vehicleId: null,
          agreedFareMinor: null,
          assignedAt: null,
          arrivedAt: null,
          assignedVia: null,
          startPin: null,
          pinFailedAttempts: 0,
          dispatchRing: 0,
          searchExpiresAt: new Date(now.getTime() + searchMs),
          version: sql`${rides.version} + 1`,
        })
        .where(and(eq(rides.id, rideId), eq(rides.status, from), eq(rides.driverProfileId, driverProfileId)))
        .returning({ id: rides.id });
      if (res.length === 0) throw new AppError(ErrorCode.INVALID_RIDE_TRANSITION);
      await this.repo.history(tx, {
        rideId,
        from,
        to,
        actor: 'DRIVER',
        actorId: driverProfileId,
        metadata: { driverCancelled: true, ...(reason ? { reason } : {}) },
      });
      // The search starts over at the passenger's current offer.
      await tx.insert(rideOffers).values({ rideId, kind: 'PASSENGER_OFFER', amountMinor: ride.passengerOfferMinor, createdAt: now });
    });
    await this.dispatch.markResponse(rideId, [driverProfileId], 'CANCELLED_BY_DRIVER', now);
    await this.releaseDriver(driverProfileId, rideId);
    await this.announce({ ...ride, driverProfileId }, to, now);
    await this.dispatch.runRing(rideId, 0, now);
  }

  // ---- shared ----------------------------------------------------------------------------

  private async driverStep(
    driverProfileId: string,
    rideId: string,
    action: RideAction,
    set: Partial<typeof rides.$inferInsert>,
    now: Date,
    inTx?: (tx: DbOrTx) => Promise<Partial<typeof rides.$inferInsert>>,
  ): Promise<void> {
    const ride = await this.rideOf(rideId);
    if (ride.driverProfileId !== driverProfileId) throw new AppError(ErrorCode.NOT_FOUND);
    const from = ride.status as RideStatus;
    const to = nextStatus(from, action, 'DRIVER');
    await this.db.transaction(async (tx) => {
      const more = inTx ? await inTx(tx) : {};
      const res = await tx
        .update(rides)
        .set({ ...set, ...more, status: to, version: sql`${rides.version} + 1` })
        .where(and(eq(rides.id, rideId), eq(rides.status, from), eq(rides.driverProfileId, driverProfileId)))
        .returning({ id: rides.id });
      if (res.length === 0) throw new AppError(ErrorCode.INVALID_RIDE_TRANSITION);
      await this.repo.history(tx, { rideId, from, to, actor: 'DRIVER', actorId: driverProfileId });
    });
    await this.announce(ride, to, now);
  }

  /** Back to AVAILABLE (if still online) so the driver can be offered the next ride. */
  private async releaseDriver(driverProfileId: string, rideId: string): Promise<void> {
    const state = await this.store.get(driverProfileId);
    if (state && state.rideId === rideId) await this.store.put({ ...state, status: 'AVAILABLE', rideId: null });
  }

  private async announce(ride: Pick<RideRow, 'id' | 'passengerUserId' | 'driverProfileId'>, status: RideStatus, now: Date) {
    const userIds = [ride.passengerUserId];
    if (ride.driverProfileId) {
      const driverUser = await this.repo.driverUserId(ride.driverProfileId);
      if (driverUser) userIds.push(driverUser);
    }
    this.events.publish('ride.status_changed', { rideId: ride.id, status, at: now.toISOString(), userIds });
  }

  private async assertCreditsEnabled(cityId: string): Promise<void> {
    const country = await this.ledger.countryForCity(cityId);
    if (!country?.creditsEnabled) throw new AppError(ErrorCode.CREDITS_DISABLED);
  }

  /** The passenger may switch "use my credits" on or off until the trip is completed. */
  async setPayment(userId: string, rideId: string, applyCredits: boolean): Promise<RideDto> {
    const ride = await this.rideOf(rideId);
    if (ride.passengerUserId !== userId) throw new AppError(ErrorCode.NOT_FOUND);
    if (applyCredits) await this.assertCreditsEnabled(ride.cityId);
    const res = await this.db
      .update(rides)
      .set({ applyCredits, version: sql`${rides.version} + 1` })
      .where(
        and(
          eq(rides.id, rideId),
          eq(rides.passengerUserId, userId),
          sql`${rides.status} IN ('SEARCHING','DRIVER_ASSIGNED','DRIVER_ARRIVED','IN_PROGRESS')`,
        ),
      )
      .returning({ id: rides.id });
    if (res.length === 0) throw new AppError(ErrorCode.PAYMENT_LOCKED);
    if (ride.applyCredits !== applyCredits) await this.announce(ride, ride.status as RideStatus, new Date());
    return this.view(rideId, 'PASSENGER');
  }

  async rideOf(rideId: string): Promise<RideRow> {
    const [ride] = await this.db.select().from(rides).where(eq(rides.id, rideId)).limit(1);
    if (!ride) throw new AppError(ErrorCode.NOT_FOUND);
    return ride;
  }

  async view(rideId: string, viewer: 'PASSENGER' | 'DRIVER'): Promise<RideDto> {
    const v = await this.repo.findView(rideId);
    if (!v) throw new AppError(ErrorCode.NOT_FOUND);
    return this.toDto(v, viewer);
  }

  private async toDto(v: NonNullable<Awaited<ReturnType<RidesRepository['findView']>>>, viewer: 'PASSENGER' | 'DRIVER') {
    const state = v.ride.driverProfileId ? await this.store.get(v.ride.driverProfileId) : null;
    const done = v.ride.status === 'COMPLETED';
    const myRating = done ? await this.repo.ratingStars(v.ride.id, viewer) : null;
    const change = done ? await this.repo.changeFor(v.ride.id, v.currencyMinorUnit, v.driverFirstName) : null;
    const promo = await this.promos.forRide(v.ride.id);
    return toRideDto(v, viewer, state, myRating, change, promo);
  }

  async appendTrace(rideId: string, points: { lat: number; lng: number }[]): Promise<void> {
    if (points.length === 0) return;
    const key = traceKey(rideId);
    await this.redis.multi().rpush(key, ...points.map((p) => `${p.lng},${p.lat}`)).expire(key, TRACE_TTL_SEC).exec();
  }

  private async tracePoints(rideId: string): Promise<{ lat: number; lng: number }[]> {
    const raw = await this.redis.lrange(traceKey(rideId), 0, -1);
    return raw.map((s) => {
      const [lng, lat] = s.split(',').map(Number);
      return { lat: lat!, lng: lng! };
    });
  }
}
