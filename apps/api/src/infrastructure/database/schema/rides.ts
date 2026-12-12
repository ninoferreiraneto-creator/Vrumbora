/**
 * Owned by modules/rides — rides, their audit trail and dispatch log.
 * Fare bounds are copied from the quote and never change; the database re-checks every
 * money rule so a bug in the application cannot produce an out-of-range fare.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { cities } from './geo.js';
import { driverProfiles, users } from './identity.js';
import { vehicleCategories, vehicles } from './kyc.js';
import { cityPricingRules, fareQuotes } from './pricing.js';
import { createdAt, geographyLineString, geographyPoint, pk } from './types.js';

const minor = (name: string) => bigint(name, { mode: 'number' });

/** Statuses during which a ride occupies its passenger / its driver. */
export const PASSENGER_ACTIVE_STATUSES = ['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS'] as const;
export const DRIVER_ACTIVE_STATUSES = ['DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS'] as const;

export const rides = pgTable(
  'rides',
  {
    id: pk(),
    passengerUserId: uuid('passenger_user_id')
      .notNull()
      .references(() => users.id),
    driverProfileId: uuid('driver_profile_id').references(() => driverProfiles.id),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id),
    cityId: uuid('city_id')
      .notNull()
      .references(() => cities.id),
    vehicleCategoryId: uuid('vehicle_category_id')
      .notNull()
      .references(() => vehicleCategories.id),
    fareQuoteId: uuid('fare_quote_id')
      .notNull()
      .unique()
      .references(() => fareQuotes.id),
    pricingRuleId: uuid('pricing_rule_id')
      .notNull()
      .references(() => cityPricingRules.id),
    status: text('status').notNull(),
    dispatchPhase: text('dispatch_phase'),
    /** Index into the rule's dispatch radii (search ring currently notified). */
    dispatchRing: smallint('dispatch_ring').notNull().default(0),
    /** When the next ring starts (or the search times out). */
    dispatchDeadlineAt: timestamp('dispatch_deadline_at', { withTimezone: true }),
    searchExpiresAt: timestamp('search_expires_at', { withTimezone: true }),
    pickup: geographyPoint('pickup').notNull(),
    dropoff: geographyPoint('dropoff').notNull(),
    pickupAddress: text('pickup_address'),
    dropoffAddress: text('dropoff_address'),
    distanceM: integer('distance_m').notNull(),
    durationS: integer('duration_s').notNull(),
    routePolyline: text('route_polyline'),
    currency: char('currency', { length: 3 }).notNull(),
    suggestedFareMinor: minor('suggested_fare_minor').notNull(),
    minimumFloorFareMinor: minor('minimum_floor_fare_minor').notNull(),
    maximumOfferFareMinor: minor('maximum_offer_fare_minor').notNull(),
    passengerOfferMinor: minor('passenger_offer_minor').notNull(),
    agreedFareMinor: minor('agreed_fare_minor'),
    paymentMethod: text('payment_method').notNull().default('CASH'),
    /** Phase 7: the passenger chose to pay part of the fare with wallet credits. */
    applyCredits: boolean('apply_credits').notNull().default(false),
    /** Set at completion: credits taken from the wallet and the cash still to be paid. */
    creditsAppliedMinor: minor('credits_applied_minor'),
    cashPayableMinor: minor('cash_payable_minor'),
    /** Phase 9: promotion discount, set at completion (platform-funded). */
    promoDiscountMinor: minor('promo_discount_minor'),
    assignedVia: text('assigned_via'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    assignedAt: timestamp('assigned_at', { withTimezone: true }),
    arrivedAt: timestamp('arrived_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: text('cancelled_by'),
    cancellationReason: text('cancellation_reason'),
    actualDistanceM: integer('actual_distance_m'),
    actualDurationS: integer('actual_duration_s'),
    routeTrace: geographyLineString('route_trace'),
    /** Safety PIN (Phase 8): the passenger tells it to the driver, who must enter it to start. */
    startPin: text('start_pin'),
    pinFailedAttempts: smallint('pin_failed_attempts').notNull().default(0),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    check(
      'rides_status_chk',
      sql`${t.status} IN ('SEARCHING','DRIVER_ASSIGNED','DRIVER_ARRIVED','IN_PROGRESS','COMPLETED','CANCELLED','NO_DRIVERS_FOUND')`,
    ),
    check('rides_payment_chk', sql`${t.paymentMethod} IN ('CASH')`),
    check(
      'rides_bounds_chk',
      sql`0 < ${t.minimumFloorFareMinor} AND ${t.minimumFloorFareMinor} <= ${t.suggestedFareMinor}
        AND ${t.suggestedFareMinor} <= ${t.maximumOfferFareMinor}`,
    ),
    check(
      'rides_offer_chk',
      sql`${t.passengerOfferMinor} BETWEEN ${t.minimumFloorFareMinor} AND ${t.maximumOfferFareMinor}`,
    ),
    check(
      'rides_agreed_chk',
      sql`${t.agreedFareMinor} IS NULL OR ${t.agreedFareMinor} BETWEEN ${t.minimumFloorFareMinor} AND ${t.maximumOfferFareMinor}`,
    ),
    // A driver is attached exactly in the statuses where one is needed.
    check(
      'rides_driver_chk',
      sql`(${t.status} IN ('DRIVER_ASSIGNED','DRIVER_ARRIVED','IN_PROGRESS','COMPLETED'))
        = (${t.driverProfileId} IS NOT NULL AND ${t.agreedFareMinor} IS NOT NULL AND ${t.assignedAt} IS NOT NULL)
        OR ${t.status} = 'CANCELLED'`,
    ),
    check(
      'rides_cancel_chk',
      sql`(${t.status} = 'CANCELLED') = (${t.cancelledAt} IS NOT NULL AND ${t.cancelledBy} IS NOT NULL)`,
    ),
    check('rides_cancelled_by_chk', sql`${t.cancelledBy} IS NULL OR ${t.cancelledBy} IN ('PASSENGER','DRIVER','SYSTEM','ADMIN')`),
    check('rides_completed_chk', sql`${t.status} <> 'COMPLETED' OR (${t.startedAt} IS NOT NULL AND ${t.completedAt} IS NOT NULL)`),
    check(
      'rides_settlement_chk',
      sql`(${t.creditsAppliedMinor} IS NULL) = (${t.cashPayableMinor} IS NULL)
        AND (${t.cashPayableMinor} IS NULL OR (${t.creditsAppliedMinor} >= 0 AND ${t.cashPayableMinor} >= 0
          AND coalesce(${t.promoDiscountMinor}, 0) >= 0
          AND ${t.creditsAppliedMinor} + ${t.cashPayableMinor} + coalesce(${t.promoDiscountMinor}, 0) = ${t.agreedFareMinor}))`,
    ),
    check('rides_start_pin_chk', sql`${t.startPin} IS NULL OR ${t.startPin} ~ '^[0-9]{4}$'`),
    uniqueIndex('rides_one_active_per_passenger')
      .on(t.passengerUserId)
      .where(sql`${t.status} IN ('SEARCHING','DRIVER_ASSIGNED','DRIVER_ARRIVED','IN_PROGRESS')`),
    uniqueIndex('rides_one_active_per_driver')
      .on(t.driverProfileId)
      .where(sql`${t.status} IN ('DRIVER_ASSIGNED','DRIVER_ARRIVED','IN_PROGRESS')`),
    index('rides_passenger_idx').on(t.passengerUserId, t.requestedAt),
    index('rides_driver_idx').on(t.driverProfileId, t.requestedAt),
    index('rides_city_status_idx').on(t.cityId, t.status, t.requestedAt),
    index('rides_pickup_gix').using('gist', t.pickup),
  ],
);

/** Append-only audit trail of every status change. */
export const rideStatusHistory = pgTable(
  'ride_status_history',
  {
    id: pk(),
    rideId: uuid('ride_id')
      .notNull()
      .references(() => rides.id),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    actorType: text('actor_type').notNull(),
    actorId: uuid('actor_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    check('ride_status_history_actor_chk', sql`${t.actorType} IN ('PASSENGER','DRIVER','SYSTEM','ADMIN')`),
    index('ride_status_history_ride_idx').on(t.rideId, t.createdAt),
  ],
);

/** Who was offered a ride, when, and what they did (fairness analytics and debugging). */
export const rideDispatchAttempts = pgTable(
  'ride_dispatch_attempts',
  {
    id: pk(),
    rideId: uuid('ride_id')
      .notNull()
      .references(() => rides.id),
    driverProfileId: uuid('driver_profile_id')
      .notNull()
      .references(() => driverProfiles.id),
    phase: text('phase').notNull(),
    ring: smallint('ring').notNull(),
    radiusM: integer('radius_m').notNull(),
    distanceM: integer('distance_m').notNull(),
    notifiedAt: timestamp('notified_at', { withTimezone: true }).notNull().defaultNow(),
    response: text('response'),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
  },
  (t) => [
    check(
      'ride_dispatch_attempts_response_chk',
      sql`${t.response} IS NULL OR ${t.response} IN ('ACCEPTED','COUNTERED','DECLINED','IGNORED','TOO_LATE','CANCELLED_BY_DRIVER')`,
    ),
    uniqueIndex('ride_dispatch_attempts_uq').on(t.rideId, t.driverProfileId),
    index('ride_dispatch_attempts_driver_idx').on(t.driverProfileId, t.notifiedAt),
  ],
);

/**
 * The negotiation log (architecture §6.4): the passenger's first offer and raises, and
 * drivers' counter-offers. A trigger re-checks every amount against the ride's bounds.
 */
export const rideOffers = pgTable(
  'ride_offers',
  {
    id: pk(),
    rideId: uuid('ride_id')
      .notNull()
      .references(() => rides.id),
    /** NULL for the passenger's own offers. */
    driverProfileId: uuid('driver_profile_id').references(() => driverProfiles.id),
    kind: text('kind').notNull(),
    amountMinor: minor('amount_minor').notNull(),
    /** Driver's distance to the pickup when they countered (shown to the passenger). */
    distanceToPickupM: integer('distance_to_pickup_m'),
    status: text('status').notNull().default('ACTIVE'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: createdAt(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [
    check('ride_offers_kind_chk', sql`${t.kind} IN ('PASSENGER_OFFER','PASSENGER_RAISE','DRIVER_COUNTER')`),
    check('ride_offers_status_chk', sql`${t.status} IN ('ACTIVE','ACCEPTED','DECLINED','EXPIRED','WITHDRAWN','SUPERSEDED')`),
    check(
      'ride_offers_party_chk',
      sql`(${t.kind} = 'DRIVER_COUNTER') = (${t.driverProfileId} IS NOT NULL AND ${t.expiresAt} IS NOT NULL)`,
    ),
    check('ride_offers_closed_chk', sql`(${t.status} = 'ACTIVE') = (${t.closedAt} IS NULL)`),
    // One open counter per driver per ride, and one open passenger offer per ride.
    uniqueIndex('ride_offers_one_active_counter')
      .on(t.rideId, t.driverProfileId)
      .where(sql`${t.status} = 'ACTIVE' AND ${t.kind} = 'DRIVER_COUNTER'`),
    uniqueIndex('ride_offers_one_active_passenger')
      .on(t.rideId)
      .where(sql`${t.status} = 'ACTIVE' AND ${t.kind} <> 'DRIVER_COUNTER'`),
    index('ride_offers_ride_idx').on(t.rideId, t.createdAt),
  ],
);
