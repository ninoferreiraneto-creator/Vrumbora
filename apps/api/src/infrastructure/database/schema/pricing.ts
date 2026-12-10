/**
 * Owned by modules/pricing — versioned fare rules and server-computed quotes.
 * A rule is never edited once it is live: changing prices means a new version, so every
 * ride can always be explained by the exact rule it was priced with.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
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
import { users } from './identity.js';
import { vehicleCategories } from './kyc.js';
import { createdAt, geographyPoint, pk } from './types.js';

const minor = (name: string) => bigint(name, { mode: 'number' });

/** Local-time window with a price multiplier; `from` > `to` wraps past midnight. */
export interface TimeMultiplier {
  from: string;
  to: string;
  bps: number;
}

export interface FareBreakdown {
  baseMinor: number;
  distanceMinor: number;
  timeMinor: number;
  bookingFeeMinor: number;
  rawMinor: number;
  timeMultiplierBps: number;
}

export const cityPricingRules = pgTable(
  'city_pricing_rules',
  {
    id: pk(),
    cityId: uuid('city_id')
      .notNull()
      .references(() => cities.id),
    vehicleCategoryId: uuid('vehicle_category_id')
      .notNull()
      .references(() => vehicleCategories.id),
    version: integer('version').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    baseFareMinor: minor('base_fare_minor').notNull(),
    perKmMinor: minor('per_km_minor').notNull(),
    perMinuteMinor: minor('per_minute_minor').notNull(),
    bookingFeeMinor: minor('booking_fee_minor').notNull().default(0),
    minimumFareMinor: minor('minimum_fare_minor').notNull(),
    /** Lowest offer a passenger may make, as a share of the raw fare (8500 = 85%). */
    floorRatioBps: integer('floor_ratio_bps').notNull(),
    /** Legal minimum fare where a regulator sets one; 0 = none. */
    regulatoryFloorMinor: minor('regulatory_floor_minor').notNull().default(0),
    /** Highest offer a passenger may make, as a share of the suggested fare (25000 = 250%). */
    maxOfferRatioBps: integer('max_offer_ratio_bps').notNull(),
    /** Cash-friendly rounding step (e.g. 5000 = 50.00). */
    roundingIncrementMinor: integer('rounding_increment_minor').notNull(),
    timeMultipliers: jsonb('time_multipliers').$type<TimeMultiplier[]>().notNull().default([]),
    /** Search rings for public dispatch, in metres, ascending (e.g. {2000,4000,6000}). */
    dispatchRadiiM: integer('dispatch_radii_m').array().notNull(),
    ringTimeoutSec: smallint('ring_timeout_sec').notNull(),
    maxCandidatesPerRing: smallint('max_candidates_per_ring').notNull(),
    /** How many counter-offers one driver may make on one ride (0 = negotiation off). */
    maxCounterOffersPerDriver: smallint('max_counter_offers_per_driver').notNull().default(1),
    /** How long a driver's counter-offer stays open for the passenger. */
    counterOfferTtlSec: smallint('counter_offer_ttl_sec').notNull().default(30),
    /** Exclusive head start for the passenger's trusted drivers (seconds). */
    favoritePriorityWindowSec: smallint('favorite_priority_window_sec').notNull().default(25),
    /** Trusted drivers further than this from the pickup do not get the head start. */
    favoriteMaxPickupM: integer('favorite_max_pickup_m').notNull().default(5000),
    status: text('status').notNull().default('DRAFT'),
    notes: text('notes'),
    createdByAdminId: uuid('created_by_admin_id'),
    createdAt: createdAt(),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
  },
  (t) => [
    check('city_pricing_rules_status_chk', sql`${t.status} IN ('DRAFT','ACTIVE','RETIRED')`),
    check(
      'city_pricing_rules_amounts_chk',
      sql`${t.baseFareMinor} >= 0 AND ${t.perKmMinor} >= 0 AND ${t.perMinuteMinor} >= 0
        AND ${t.bookingFeeMinor} >= 0 AND ${t.minimumFareMinor} > 0 AND ${t.regulatoryFloorMinor} >= 0`,
    ),
    check('city_pricing_rules_ratios_chk', sql`${t.floorRatioBps} BETWEEN 1000 AND 10000 AND ${t.maxOfferRatioBps} BETWEEN 10000 AND 50000`),
    check('city_pricing_rules_rounding_chk', sql`${t.roundingIncrementMinor} > 0`),
    check(
      'city_pricing_rules_dispatch_chk',
      sql`cardinality(${t.dispatchRadiiM}) BETWEEN 1 AND 6 AND ${t.ringTimeoutSec} BETWEEN 5 AND 300
        AND ${t.maxCandidatesPerRing} BETWEEN 1 AND 50`,
    ),
    check(
      'city_pricing_rules_negotiation_chk',
      sql`${t.maxCounterOffersPerDriver} BETWEEN 0 AND 5 AND ${t.counterOfferTtlSec} BETWEEN 10 AND 120`,
    ),
    check(
      'city_pricing_rules_favorites_chk',
      sql`${t.favoritePriorityWindowSec} BETWEEN 10 AND 60 AND ${t.favoriteMaxPickupM} BETWEEN 500 AND 20000`,
    ),
    check(
      'city_pricing_rules_lifecycle_chk',
      sql`(${t.status} = 'DRAFT' AND ${t.activatedAt} IS NULL)
        OR (${t.status} = 'ACTIVE' AND ${t.activatedAt} IS NOT NULL AND ${t.retiredAt} IS NULL)
        OR (${t.status} = 'RETIRED' AND ${t.retiredAt} IS NOT NULL)`,
    ),
    uniqueIndex('city_pricing_rules_version_uq').on(t.cityId, t.vehicleCategoryId, t.version),
    // Exactly one live price list per city and category.
    uniqueIndex('city_pricing_rules_active_uq')
      .on(t.cityId, t.vehicleCategoryId)
      .where(sql`${t.status} = 'ACTIVE'`),
  ],
);

export const fareQuotes = pgTable(
  'fare_quotes',
  {
    id: pk(),
    passengerUserId: uuid('passenger_user_id')
      .notNull()
      .references(() => users.id),
    cityId: uuid('city_id')
      .notNull()
      .references(() => cities.id),
    vehicleCategoryId: uuid('vehicle_category_id')
      .notNull()
      .references(() => vehicleCategories.id),
    pricingRuleId: uuid('pricing_rule_id')
      .notNull()
      .references(() => cityPricingRules.id),
    pickup: geographyPoint('pickup').notNull(),
    dropoff: geographyPoint('dropoff').notNull(),
    pickupAddress: text('pickup_address'),
    dropoffAddress: text('dropoff_address'),
    distanceM: integer('distance_m').notNull(),
    durationS: integer('duration_s').notNull(),
    routePolyline: text('route_polyline'),
    routeProvider: text('route_provider').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    suggestedFareMinor: minor('suggested_fare_minor').notNull(),
    minimumFloorFareMinor: minor('minimum_floor_fare_minor').notNull(),
    maximumOfferFareMinor: minor('maximum_offer_fare_minor').notNull(),
    breakdown: jsonb('breakdown').$type<FareBreakdown>().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'fare_quotes_bounds_chk',
      sql`0 < ${t.minimumFloorFareMinor} AND ${t.minimumFloorFareMinor} <= ${t.suggestedFareMinor}
        AND ${t.suggestedFareMinor} <= ${t.maximumOfferFareMinor}`,
    ),
    check('fare_quotes_route_chk', sql`${t.distanceM} >= 0 AND ${t.durationS} >= 0`),
    index('fare_quotes_passenger_idx').on(t.passengerUserId, t.createdAt),
    index('fare_quotes_expires_idx').on(t.expiresAt),
  ],
);
