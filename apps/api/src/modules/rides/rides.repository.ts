import { Inject, Injectable } from '@nestjs/common';
import {
  ACTIVE_RIDE_STATUSES,
  type ChangeTransferDto,
  type OfferStatus,
  type PaymentMethod,
  type RideDto,
  type RideRequestDto,
  type RideStatus,
} from '@vrumbora/contracts';
import { and, desc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DB, type Database, type DbOrTx } from '../../infrastructure/database/database.module.js';
import {
  changeTransfers,
  cityPricingRules,
  currencies,
  driverProfiles,
  rideDispatchAttempts,
  rideOffers,
  ratings,
  rides,
  rideStatusHistory,
  users,
  vehicleCategories,
  vehicles,
} from '../../infrastructure/database/schema/index.js';
import { toChangeTransferDto } from '../ledger/index.js';
import type { DriverLiveState } from '../location/index.js';
import type { RideActor } from './ride-state.js';

export type RideRow = typeof rides.$inferSelect;

const passengerUser = alias(users, 'passenger_user');
const driverUser = alias(users, 'driver_user');

/** Statuses in which both sides may see each other's phone number. */
const CONTACT_STATUSES: readonly RideStatus[] = ['DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS'];

/** Everything needed to show a ride to either side, in one query. */
export interface RideView {
  ride: RideRow;
  roundingIncrementMinor: number;
  maxCounterOffersPerDriver: number;
  pickupLat: number;
  pickupLng: number;
  dropoffLat: number;
  dropoffLng: number;
  categoryName: Record<string, string>;
  categoryCode: string;
  currencyMinorUnit: number;
  passengerFirstName: string | null;
  passengerPhone: string;
  driverUserId: string | null;
  driverFirstName: string | null;
  driverPhone: string | null;
  driverRatingAvg: number | null;
  vehicle: { make: string; model: string; color: string; year: number; plateNumber: string } | null;
}

@Injectable()
export class RidesRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findView(rideId: string, tx: DbOrTx = this.db): Promise<RideView | null> {
    const [row] = await this.viewQuery(tx).where(eq(rides.id, rideId)).limit(1);
    return row ? toView(row) : null;
  }

  async findViews(where: SQL | undefined, limit: number, tx: DbOrTx = this.db): Promise<RideView[]> {
    const rows = await this.viewQuery(tx)
      .where(where)
      .orderBy(sql`${rides.requestedAt} DESC, ${rides.id} DESC`)
      .limit(limit);
    return rows.map(toView);
  }

  async activeRideIdForPassenger(userId: string, tx: DbOrTx = this.db): Promise<string | null> {
    const [r] = await tx
      .select({ id: rides.id })
      .from(rides)
      .where(and(eq(rides.passengerUserId, userId), inArray(rides.status, [...ACTIVE_RIDE_STATUSES])))
      .limit(1);
    return r?.id ?? null;
  }

  async activeRideIdForDriver(driverProfileId: string, tx: DbOrTx = this.db): Promise<string | null> {
    const [r] = await tx
      .select({ id: rides.id })
      .from(rides)
      .where(
        and(eq(rides.driverProfileId, driverProfileId), inArray(rides.status, ['DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS'])),
      )
      .limit(1);
    return r?.id ?? null;
  }

  async driverUserId(driverProfileId: string): Promise<string | null> {
    const [r] = await this.db
      .select({ userId: driverProfiles.userId })
      .from(driverProfiles)
      .where(eq(driverProfiles.id, driverProfileId))
      .limit(1);
    return r?.userId ?? null;
  }

  async driverProfileIdOfUser(userId: string): Promise<string | null> {
    const [r] = await this.db.select({ id: driverProfiles.id }).from(driverProfiles).where(eq(driverProfiles.userId, userId)).limit(1);
    return r?.id ?? null;
  }

  async history(
    tx: DbOrTx,
    entry: { rideId: string; from: RideStatus | null; to: RideStatus; actor: RideActor; actorId?: string | null; metadata?: Record<string, unknown> },
  ): Promise<void> {
    await tx.insert(rideStatusHistory).values({
      rideId: entry.rideId,
      fromStatus: entry.from,
      toStatus: entry.to,
      actorType: entry.actor,
      actorId: entry.actorId ?? null,
      metadata: entry.metadata ?? {},
    });
  }

  /** Stars the viewer gave on a ride (null = not rated yet). */
  /** "Change as credits" for a ride, if the driver proposed it (read-only; wallet owns it). */
  async changeFor(rideId: string, minorUnit: number, driverFirstName: string | null): Promise<ChangeTransferDto | null> {
    const [row] = await this.db.select().from(changeTransfers).where(eq(changeTransfers.rideId, rideId)).limit(1);
    return row ? toChangeTransferDto(row, minorUnit, driverFirstName) : null;
  }

  async ratingStars(rideId: string, raterRole: 'PASSENGER' | 'DRIVER'): Promise<number | null> {
    const [r] = await this.db
      .select({ stars: ratings.stars })
      .from(ratings)
      .where(and(eq(ratings.rideId, rideId), eq(ratings.raterRole, raterRole)))
      .limit(1);
    return r?.stars ?? null;
  }

  /** Requests a driver was offered and has not answered (or countered), for rides still searching. */
  async pendingRequestsForDriver(driverProfileId: string): Promise<RideRequestDto[]> {
    const attempts = await this.db
      .select({
        rideId: rideDispatchAttempts.rideId,
        distanceM: rideDispatchAttempts.distanceM,
        notifiedAt: rideDispatchAttempts.notifiedAt,
        phase: rideDispatchAttempts.phase,
      })
      .from(rideDispatchAttempts)
      .innerJoin(rides, eq(rides.id, rideDispatchAttempts.rideId))
      .where(
        and(
          eq(rideDispatchAttempts.driverProfileId, driverProfileId),
          or(isNull(rideDispatchAttempts.response), eq(rideDispatchAttempts.response, 'COUNTERED')),
          eq(rides.status, 'SEARCHING'),
        ),
      )
      .orderBy(rideDispatchAttempts.notifiedAt)
      .limit(20);
    if (attempts.length === 0) return [];
    const views = await this.findViews(inArray(rides.id, attempts.map((a) => a.rideId)), attempts.length);
    const byId = new Map(views.map((v) => [v.ride.id, v]));
    const counters = await this.counterStates(attempts.map((a) => a.rideId), driverProfileId);
    return attempts.flatMap((a) => {
      const v = byId.get(a.rideId);
      return v ? [toRequestDto(v, a.distanceM, a.notifiedAt, counters.get(a.rideId), a.phase === 'PRIORITY_FAVORITES')] : [];
    });
  }

  /** How many counter-offers a driver made on each ride, and the latest one. */
  async counterStates(rideIds: string[], driverProfileId: string, tx: DbOrTx = this.db): Promise<Map<string, CounterState>> {
    const out = new Map<string, CounterState>();
    if (rideIds.length === 0) return out;
    const rows = await tx
      .select({
        id: rideOffers.id,
        rideId: rideOffers.rideId,
        amountMinor: rideOffers.amountMinor,
        status: rideOffers.status,
        expiresAt: rideOffers.expiresAt,
      })
      .from(rideOffers)
      .where(
        and(
          inArray(rideOffers.rideId, rideIds),
          eq(rideOffers.driverProfileId, driverProfileId),
          eq(rideOffers.kind, 'DRIVER_COUNTER'),
        ),
      )
      .orderBy(desc(rideOffers.createdAt));
    for (const r of rows) {
      const cur = out.get(r.rideId);
      if (cur) cur.used += 1;
      else
        out.set(r.rideId, {
          used: 1,
          latest: { id: r.id, amountMinor: r.amountMinor, status: r.status as OfferStatus, expiresAt: r.expiresAt! },
        });
    }
    return out;
  }

  private viewQuery(tx: DbOrTx) {
    return tx
      .select({
        ride: rides,
        pickupLat: sql<number>`ST_Y(${rides.pickup}::geometry)`,
        pickupLng: sql<number>`ST_X(${rides.pickup}::geometry)`,
        dropoffLat: sql<number>`ST_Y(${rides.dropoff}::geometry)`,
        dropoffLng: sql<number>`ST_X(${rides.dropoff}::geometry)`,
        categoryName: vehicleCategories.name,
        categoryCode: vehicleCategories.code,
        currencyMinorUnit: currencies.minorUnit,
        roundingIncrementMinor: cityPricingRules.roundingIncrementMinor,
        maxCounterOffersPerDriver: cityPricingRules.maxCounterOffersPerDriver,
        passengerFirstName: passengerUser.firstName,
        passengerPhone: passengerUser.phoneE164,
        driverUserId: driverProfiles.userId,
        driverFirstName: driverUser.firstName,
        driverPhone: driverUser.phoneE164,
        driverRatingAvg: driverProfiles.ratingAvg,
        vehicleMake: vehicles.make,
        vehicleModel: vehicles.model,
        vehicleColor: vehicles.color,
        vehicleYear: vehicles.year,
        vehiclePlate: vehicles.plateNumber,
      })
      .from(rides)
      .innerJoin(vehicleCategories, eq(vehicleCategories.id, rides.vehicleCategoryId))
      .innerJoin(currencies, eq(currencies.code, rides.currency))
      .innerJoin(cityPricingRules, eq(cityPricingRules.id, rides.pricingRuleId))
      .innerJoin(passengerUser, eq(passengerUser.id, rides.passengerUserId))
      .leftJoin(driverProfiles, eq(driverProfiles.id, rides.driverProfileId))
      .leftJoin(driverUser, eq(driverUser.id, driverProfiles.userId))
      .leftJoin(vehicles, eq(vehicles.id, rides.vehicleId));
  }
}

type ViewRow = {
  ride: RideRow;
  roundingIncrementMinor: number;
  maxCounterOffersPerDriver: number;
  pickupLat: number;
  pickupLng: number;
  dropoffLat: number;
  dropoffLng: number;
  categoryName: Record<string, string>;
  categoryCode: string;
  currencyMinorUnit: number;
  passengerFirstName: string | null;
  passengerPhone: string;
  driverUserId: string | null;
  driverFirstName: string | null;
  driverPhone: string | null;
  driverRatingAvg: string | null;
  vehicleMake: string | null;
  vehicleModel: string | null;
  vehicleColor: string | null;
  vehicleYear: number | null;
  vehiclePlate: string | null;
};

function toView(r: ViewRow): RideView {
  return {
    ride: r.ride,
    pickupLat: Number(r.pickupLat),
    pickupLng: Number(r.pickupLng),
    dropoffLat: Number(r.dropoffLat),
    dropoffLng: Number(r.dropoffLng),
    categoryName: r.categoryName,
    categoryCode: r.categoryCode,
    currencyMinorUnit: r.currencyMinorUnit,
    roundingIncrementMinor: r.roundingIncrementMinor,
    maxCounterOffersPerDriver: r.maxCounterOffersPerDriver,
    passengerFirstName: r.passengerFirstName,
    passengerPhone: r.passengerPhone,
    driverUserId: r.driverUserId,
    driverFirstName: r.driverFirstName,
    driverPhone: r.driverPhone,
    driverRatingAvg: r.driverRatingAvg === null ? null : Number(r.driverRatingAvg),
    vehicle:
      r.vehicleMake && r.vehicleModel && r.vehicleColor && r.vehicleYear && r.vehiclePlate
        ? { make: r.vehicleMake, model: r.vehicleModel, color: r.vehicleColor, year: r.vehicleYear, plateNumber: r.vehiclePlate }
        : null,
  };
}

/** Before the trip starts the passenger needs the PIN to hand to the driver. */
const PIN_VISIBLE: RideStatus[] = ['DRIVER_ASSIGNED', 'DRIVER_ARRIVED'];

const iso = (d: Date | null) => d?.toISOString() ?? null;

export function toRideDto(
  v: RideView,
  viewer: 'PASSENGER' | 'DRIVER',
  driverState: DriverLiveState | null,
  myRating: number | null = null,
  change: ChangeTransferDto | null = null,
  promo: RideDto['promo'] = null,
): RideDto {
  const r = v.ride;
  const status = r.status as RideStatus;
  const contact = CONTACT_STATUSES.includes(status);
  return {
    id: r.id,
    status,
    cityId: r.cityId,
    vehicleCategoryId: r.vehicleCategoryId,
    categoryName: v.categoryName,
    pickup: { lat: v.pickupLat, lng: v.pickupLng, address: r.pickupAddress },
    dropoff: { lat: v.dropoffLat, lng: v.dropoffLng, address: r.dropoffAddress },
    distanceM: r.distanceM,
    durationS: r.durationS,
    routePolyline: r.routePolyline,
    currency: r.currency,
    currencyMinorUnit: v.currencyMinorUnit,
    roundingIncrementMinor: v.roundingIncrementMinor,
    suggestedMinor: r.suggestedFareMinor,
    minimumFloorMinor: r.minimumFloorFareMinor,
    maximumOfferMinor: r.maximumOfferFareMinor,
    offerMinor: r.passengerOfferMinor,
    agreedFareMinor: r.agreedFareMinor,
    paymentMethod: r.paymentMethod as PaymentMethod,
    requestedAt: r.requestedAt.toISOString(),
    searchExpiresAt: status === 'SEARCHING' ? iso(r.searchExpiresAt) : null,
    dispatchPhase: status === 'SEARCHING' ? (r.dispatchPhase as RideDto['dispatchPhase']) : null,
    priorityEndsAt: status === 'SEARCHING' && r.dispatchPhase === 'PRIORITY_FAVORITES' ? iso(r.dispatchDeadlineAt) : null,
    assignedVia: r.assignedVia as RideDto['assignedVia'],
    assignedAt: iso(r.assignedAt),
    arrivedAt: iso(r.arrivedAt),
    startedAt: iso(r.startedAt),
    completedAt: iso(r.completedAt),
    cancelledAt: iso(r.cancelledAt),
    cancelledBy: r.cancelledBy as RideDto['cancelledBy'],
    cancellationReason: r.cancellationReason,
    actualDistanceM: r.actualDistanceM,
    actualDurationS: r.actualDurationS,
    viewer,
    driver: r.driverProfileId
      ? {
          firstName: v.driverFirstName,
          phoneE164: contact && viewer === 'PASSENGER' ? v.driverPhone : null,
          vehicle: v.vehicle,
          location:
            contact && driverState && driverState.rideId === r.id
              ? { lat: driverState.lat, lng: driverState.lng, heading: driverState.heading, at: driverState.at }
              : null,
          ratingAvg: v.driverRatingAvg,
        }
      : null,
    passenger:
      viewer === 'DRIVER' || contact
        ? { firstName: v.passengerFirstName, phoneE164: contact && viewer === 'DRIVER' ? v.passengerPhone : null }
        : null,
    startPin: viewer === 'PASSENGER' && PIN_VISIBLE.includes(status) ? r.startPin : null,
    pinRequired: PIN_VISIBLE.includes(status) && r.startPin !== null,
    myRating,
    applyCredits: r.applyCredits,
    creditsAppliedMinor: r.creditsAppliedMinor,
    cashPayableMinor: r.cashPayableMinor,
    promo,
    change,
  };
}

/** A driver's negotiation state on one ride. */
export interface CounterState {
  used: number;
  latest: { id: string; amountMinor: number; status: OfferStatus; expiresAt: Date } | null;
}
const NO_COUNTERS: CounterState = { used: 0, latest: null };

export function toRequestDto(
  v: RideView,
  distanceToPickupM: number,
  notifiedAt: Date,
  counters: CounterState = NO_COUNTERS,
  isFavorite = false,
): RideRequestDto {
  const r = v.ride;
  return {
    rideId: r.id,
    pickup: { lat: v.pickupLat, lng: v.pickupLng, address: r.pickupAddress },
    dropoff: { lat: v.dropoffLat, lng: v.dropoffLng, address: r.dropoffAddress },
    distanceToPickupM,
    tripDistanceM: r.distanceM,
    tripDurationS: r.durationS,
    offerMinor: r.passengerOfferMinor,
    currency: r.currency,
    currencyMinorUnit: v.currencyMinorUnit,
    categoryName: v.categoryName,
    passengerFirstName: v.passengerFirstName,
    notifiedAt: notifiedAt.toISOString(),
    isFavorite,
    maximumOfferMinor: r.maximumOfferFareMinor,
    roundingIncrementMinor: v.roundingIncrementMinor,
    countersLeft: Math.max(0, v.maxCounterOffersPerDriver - counters.used),
    myCounter: counters.latest
      ? { ...counters.latest, expiresAt: counters.latest.expiresAt.toISOString() }
      : null,
  };
}
