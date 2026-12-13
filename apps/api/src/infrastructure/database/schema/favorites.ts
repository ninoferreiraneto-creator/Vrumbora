/**
 * Owned by modules/favorites — the trusted driver network (architecture §3.4.3).
 * A passenger can only save a driver after a completed ride with them; the driver's phone
 * number is never part of a favourite or a share.
 */
import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { driverProfiles, users } from './identity.js';
import { rides } from './rides.js';
import { createdAt, pk } from './types.js';

export const favoriteDrivers = pgTable(
  'favorite_drivers',
  {
    id: pk(),
    passengerUserId: uuid('passenger_user_id')
      .notNull()
      .references(() => users.id),
    driverProfileId: uuid('driver_profile_id')
      .notNull()
      .references(() => driverProfiles.id),
    /** The completed ride that earned the trust (own rides only). */
    sourceRideId: uuid('source_ride_id').references(() => rides.id),
    source: text('source').notNull(),
    sharedFromFavoriteId: uuid('shared_from_favorite_id'),
    nickname: text('nickname'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    check('favorite_drivers_source_chk', sql`${t.source} IN ('OWN_RIDE','SHARED_BY_CONTACT')`),
    check(
      'favorite_drivers_origin_chk',
      sql`(${t.source} = 'OWN_RIDE' AND ${t.sourceRideId} IS NOT NULL)
        OR (${t.source} = 'SHARED_BY_CONTACT' AND ${t.sharedFromFavoriteId} IS NOT NULL)`,
    ),
    check('favorite_drivers_nickname_chk', sql`${t.nickname} IS NULL OR char_length(${t.nickname}) <= 40`),
    uniqueIndex('favorite_drivers_uq').on(t.passengerUserId, t.driverProfileId),
    index('favorite_drivers_driver_idx').on(t.driverProfileId),
  ],
);

/** A passenger's trusted circle (family, friends): SOS, trip sharing, favourite sharing. */
export const trustedContacts = pgTable(
  'trusted_contacts',
  {
    id: pk(),
    ownerUserId: uuid('owner_user_id')
      .notNull()
      .references(() => users.id),
    /** Set when the contact has a VRUMBORA account and accepted the link. */
    contactUserId: uuid('contact_user_id').references(() => users.id),
    /** Always kept: SOS messages go by SMS even to people without the app. */
    contactPhoneE164: text('contact_phone_e164').notNull(),
    displayName: text('display_name').notNull(),
    relationship: text('relationship').notNull(),
    canReceiveSos: boolean('can_receive_sos').notNull().default(true),
    canReceiveTripShares: boolean('can_receive_trip_shares').notNull().default(true),
    canReceiveFavoriteShares: boolean('can_receive_favorite_shares').notNull().default(true),
    status: text('status').notNull().default('PENDING'),
    createdAt: createdAt(),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
  },
  (t) => [
    check('trusted_contacts_relationship_chk', sql`${t.relationship} IN ('FAMILY','FRIEND','OTHER')`),
    check('trusted_contacts_status_chk', sql`${t.status} IN ('PENDING','ACCEPTED','DECLINED')`),
    check('trusted_contacts_linked_chk', sql`${t.status} <> 'ACCEPTED' OR ${t.contactUserId} IS NOT NULL`),
    check('trusted_contacts_not_self_chk', sql`${t.contactUserId} IS NULL OR ${t.contactUserId} <> ${t.ownerUserId}`),
    check('trusted_contacts_name_chk', sql`char_length(${t.displayName}) BETWEEN 1 AND 60`),
    uniqueIndex('trusted_contacts_uq').on(t.ownerUserId, t.contactPhoneE164),
    index('trusted_contacts_phone_idx').on(t.contactPhoneE164),
    index('trusted_contacts_contact_idx').on(t.contactUserId),
  ],
);

/** A passenger recommends one of their trusted drivers to someone in their circle. */
export const favoriteShares = pgTable(
  'favorite_shares',
  {
    id: pk(),
    favoriteDriverId: uuid('favorite_driver_id')
      .notNull()
      .references(() => favoriteDrivers.id),
    fromUserId: uuid('from_user_id')
      .notNull()
      .references(() => users.id),
    toUserId: uuid('to_user_id')
      .notNull()
      .references(() => users.id),
    status: text('status').notNull().default('PENDING'),
    createdAt: createdAt(),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
  },
  (t) => [
    check('favorite_shares_status_chk', sql`${t.status} IN ('PENDING','ACCEPTED','DECLINED','REVOKED')`),
    check('favorite_shares_not_self_chk', sql`${t.fromUserId} <> ${t.toUserId}`),
    uniqueIndex('favorite_shares_one_pending')
      .on(t.favoriteDriverId, t.toUserId)
      .where(sql`${t.status} = 'PENDING'`),
    index('favorite_shares_to_idx').on(t.toUserId, t.status),
  ],
);
