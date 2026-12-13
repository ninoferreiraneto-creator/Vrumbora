/**
 * Owned by modules/promotions — promo codes funded by the platform (Phase 9).
 * A discount lowers what the passenger pays in cash; the platform pays the driver the
 * difference through the ledger, so drivers never lose money on a promotion.
 */
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { adminUsers } from './admin.js';
import { countries } from './geo.js';
import { users } from './identity.js';
import { rides } from './rides.js';
import { createdAt, pk, updatedAt } from './types.js';

const minor = (name: string) => bigint(name, { mode: 'number' });

export const promoCodes = pgTable(
  'promo_codes',
  {
    id: pk(),
    countryId: uuid('country_id')
      .notNull()
      .references(() => countries.id),
    /** Stored upper-case; unique per country. */
    code: text('code').notNull(),
    description: text('description'),
    kind: text('kind').notNull(),
    /** PERCENT: basis points (1000 = 10 %). FIXED: minor units of the country currency. */
    value: integer('value').notNull(),
    maxDiscountMinor: minor('max_discount_minor'),
    minFareMinor: minor('min_fare_minor'),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    maxRedemptions: integer('max_redemptions'),
    perUserLimit: integer('per_user_limit').notNull().default(1),
    firstRideOnly: boolean('first_ride_only').notNull().default(false),
    active: boolean('active').notNull().default(true),
    /** Reserved + applied redemptions, kept in step under a row lock. */
    redemptionCount: integer('redemption_count').notNull().default(0),
    createdByAdminId: uuid('created_by_admin_id').references(() => adminUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('promo_codes_code_chk', sql`${t.code} ~ '^[A-Z0-9]{3,20}$'`),
    check('promo_codes_kind_chk', sql`${t.kind} IN ('PERCENT','FIXED')`),
    check(
      'promo_codes_value_chk',
      sql`(${t.kind} = 'PERCENT' AND ${t.value} BETWEEN 1 AND 10000) OR (${t.kind} = 'FIXED' AND ${t.value} > 0)`,
    ),
    check('promo_codes_window_chk', sql`${t.startsAt} < ${t.endsAt}`),
    check('promo_codes_limits_chk', sql`(${t.maxRedemptions} IS NULL OR ${t.maxRedemptions} > 0) AND ${t.perUserLimit} > 0`),
    check('promo_codes_count_chk', sql`${t.redemptionCount} >= 0 AND (${t.maxRedemptions} IS NULL OR ${t.redemptionCount} <= ${t.maxRedemptions})`),
    check('promo_codes_amounts_chk', sql`(${t.maxDiscountMinor} IS NULL OR ${t.maxDiscountMinor} > 0) AND (${t.minFareMinor} IS NULL OR ${t.minFareMinor} >= 0)`),
    uniqueIndex('promo_codes_country_code_uq').on(t.countryId, t.code),
  ],
);

export const promoRedemptions = pgTable(
  'promo_redemptions',
  {
    id: pk(),
    promoCodeId: uuid('promo_code_id')
      .notNull()
      .references(() => promoCodes.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    rideId: uuid('ride_id')
      .notNull()
      .unique()
      .references(() => rides.id),
    /** RESERVED at request, APPLIED when the ride completes, RELEASED if it does not. */
    status: text('status').notNull().default('RESERVED'),
    discountMinor: minor('discount_minor'),
    createdAt: createdAt(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (t) => [
    check('promo_redemptions_status_chk', sql`${t.status} IN ('RESERVED','APPLIED','RELEASED')`),
    check('promo_redemptions_applied_chk', sql`(${t.status} = 'APPLIED') = (${t.discountMinor} IS NOT NULL)`),
    check('promo_redemptions_discount_chk', sql`${t.discountMinor} IS NULL OR ${t.discountMinor} >= 0`),
    index('promo_redemptions_user_idx').on(t.userId, t.promoCodeId),
  ],
);
