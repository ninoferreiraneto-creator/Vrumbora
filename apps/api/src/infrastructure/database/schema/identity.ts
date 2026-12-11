/**
 * Owned by modules/auth (users, roles, sessions) and modules/drivers (driver_profiles).
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  inet,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { cities, countries } from './geo.js';
import { createdAt, pk, updatedAt } from './types.js';

export const users = pgTable(
  'users',
  {
    id: pk(),
    phoneE164: text('phone_e164').notNull().unique(),
    phoneVerifiedAt: timestamp('phone_verified_at', { withTimezone: true }),
    email: text('email'),
    firstName: text('first_name'),
    lastName: text('last_name'),
    preferredLocale: text('preferred_locale'),
    homeCountryId: uuid('home_country_id').references(() => countries.id),
    status: text('status').notNull().default('ACTIVE'),
    lastActiveMode: text('last_active_mode').notNull().default('PASSENGER'),
    /** Bump to invalidate every access token of this user immediately. */
    tokenVersion: integer('token_version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('users_status_chk', sql`${t.status} IN ('ACTIVE','SUSPENDED','BANNED','DELETED')`),
    check('users_mode_chk', sql`${t.lastActiveMode} IN ('PASSENGER','DRIVER')`),
    uniqueIndex('users_email_uq').on(sql`lower(${t.email})`),
  ],
);

export const roles = pgTable('roles', {
  code: text('code').primaryKey(),
  description: text('description').notNull(),
});

export const userRoles = pgTable(
  'user_roles',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    roleCode: text('role_code')
      .notNull()
      .references(() => roles.code),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
    /** Admin user id, or NULL when granted by the system (e.g. PASSENGER at sign-up). */
    grantedByAdminId: uuid('granted_by_admin_id'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('user_roles_active_uq')
      .on(t.userId, t.roleCode)
      .where(sql`${t.revokedAt} IS NULL`),
  ],
);

/** One row per logged-in device. The active mode lives here, not on the client. */
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    deviceId: text('device_id').notNull(),
    activeMode: text('active_mode').notNull().default('PASSENGER'),
    ip: inet('ip'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokeReason: text('revoke_reason'),
  },
  (t) => [
    check('auth_sessions_mode_chk', sql`${t.activeMode} IN ('PASSENGER','DRIVER')`),
    index('auth_sessions_user_idx').on(t.userId),
  ],
);

/**
 * Refresh tokens are single-use and stored only as SHA-256 hashes. Presenting a token
 * that was already used means it leaked: the whole session is revoked.
 */
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: pk(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => authSessions.id),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [index('refresh_tokens_session_idx').on(t.sessionId)],
);

export const deviceTokens = pgTable(
  'device_tokens',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    platform: text('platform').notNull(),
    token: text('token').notNull().unique(),
    appVersion: text('app_version'),
    locale: text('locale'),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [check('device_tokens_platform_chk', sql`${t.platform} IN ('ios','android')`)],
);

export const passengerProfiles = pgTable('passenger_profiles', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id),
  ratingAvg: numeric('rating_avg', { precision: 3, scale: 2 }),
  ratingCount: integer('rating_count').notNull().default(0),
  safetyPinEnabled: boolean('safety_pin_enabled').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Driver application + approval state. Documents/vehicles live in schema/kyc.ts. */
export const driverProfiles = pgTable(
  'driver_profiles',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .unique()
      .references(() => users.id),
    cityId: uuid('city_id')
      .notNull()
      .references(() => cities.id),
    status: text('status').notNull().default('DRAFT'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvedByAdminId: uuid('approved_by_admin_id'),
    /** Last admin decision note shown to the applicant (changes requested / rejection). */
    decisionReason: text('decision_reason'),
    suspensionReason: text('suspension_reason'),
    /** FK to vehicles(id) is added in SQL (avoids a circular schema import). */
    activeVehicleId: uuid('active_vehicle_id'),
    acceptsFavorites: boolean('accepts_favorites').notNull().default(true),
    acceptsSharedFavorites: boolean('accepts_shared_favorites').notNull().default(false),
    ratingAvg: numeric('rating_avg', { precision: 3, scale: 2 }),
    ratingCount: integer('rating_count').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'driver_profiles_status_chk',
      sql`${t.status} IN ('DRAFT','PENDING_REVIEW','CHANGES_REQUESTED','APPROVED','SUSPENDED','REJECTED')`,
    ),
    check(
      'driver_profiles_approved_chk',
      sql`${t.status} <> 'APPROVED' OR ${t.approvedAt} IS NOT NULL`,
    ),
  ],
);
