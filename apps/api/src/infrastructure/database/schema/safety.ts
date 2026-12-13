/**
 * Owned by modules/safety — ratings, safety incidents (SOS and reports) and live trip-share
 * links (architecture §3.4.6). Incidents and their timeline are append-mostly: rows are never
 * deleted, and every staff action is a timeline entry.
 */
import { sql } from 'drizzle-orm';
import { check, index, pgTable, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { adminUsers } from './admin.js';
import { users } from './identity.js';
import { rides } from './rides.js';
import { createdAt, geographyPoint, pk } from './types.js';

/** One rating per ride per side: the passenger rates the driver and the driver rates the passenger. */
export const ratings = pgTable(
  'ratings',
  {
    id: pk(),
    rideId: uuid('ride_id')
      .notNull()
      .references(() => rides.id),
    raterUserId: uuid('rater_user_id')
      .notNull()
      .references(() => users.id),
    rateeUserId: uuid('ratee_user_id')
      .notNull()
      .references(() => users.id),
    raterRole: text('rater_role').notNull(),
    stars: smallint('stars').notNull(),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    comment: text('comment'),
    createdAt: createdAt(),
  },
  (t) => [
    check('ratings_role_chk', sql`${t.raterRole} IN ('PASSENGER','DRIVER')`),
    check('ratings_stars_chk', sql`${t.stars} BETWEEN 1 AND 5`),
    check('ratings_comment_chk', sql`${t.comment} IS NULL OR char_length(${t.comment}) <= 500`),
    check('ratings_not_self_chk', sql`${t.raterUserId} <> ${t.rateeUserId}`),
    uniqueIndex('ratings_ride_role_uq').on(t.rideId, t.raterRole),
    index('ratings_ratee_idx').on(t.rateeUserId, t.createdAt),
  ],
);

export const safetyIncidents = pgTable(
  'safety_incidents',
  {
    id: pk(),
    rideId: uuid('ride_id').references(() => rides.id),
    reporterUserId: uuid('reporter_user_id')
      .notNull()
      .references(() => users.id),
    reporterRole: text('reporter_role').notNull(),
    type: text('type').notNull(),
    severity: text('severity').notNull(),
    location: geographyPoint('location'),
    description: text('description'),
    status: text('status').notNull().default('OPEN'),
    assignedAdminId: uuid('assigned_admin_id').references(() => adminUsers.id),
    contactsNotified: smallint('contacts_notified').notNull().default(0),
    contactsNotifiedAt: timestamp('contacts_notified_at', { withTimezone: true }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check('safety_incidents_role_chk', sql`${t.reporterRole} IN ('PASSENGER','DRIVER')`),
    check(
      'safety_incidents_type_chk',
      sql`${t.type} IN ('SOS','ACCIDENT','HARASSMENT','ROUTE_DEVIATION','UNSAFE_DRIVING','PIN_FAILURES','OTHER')`,
    ),
    check('safety_incidents_severity_chk', sql`${t.severity} IN ('CRITICAL','HIGH','MEDIUM','LOW')`),
    check('safety_incidents_status_chk', sql`${t.status} IN ('OPEN','ACKNOWLEDGED','ESCALATED','RESOLVED')`),
    check('safety_incidents_sos_chk', sql`${t.type} <> 'SOS' OR ${t.severity} = 'CRITICAL'`),
    check('safety_incidents_description_chk', sql`${t.description} IS NULL OR char_length(${t.description}) <= 2000`),
    check('safety_incidents_resolved_chk', sql`(${t.status} = 'RESOLVED') = (${t.resolvedAt} IS NOT NULL)`),
    // One open SOS per person: pressing the button again returns the same alert.
    uniqueIndex('safety_incidents_one_open_sos')
      .on(t.reporterUserId)
      .where(sql`${t.type} = 'SOS' AND ${t.status} <> 'RESOLVED'`),
    index('safety_incidents_status_idx').on(t.status, t.createdAt),
    index('safety_incidents_ride_idx').on(t.rideId),
  ],
);

/** Timeline of an incident: creation, location updates, staff actions and notes. */
export const safetyIncidentEvents = pgTable(
  'safety_incident_events',
  {
    id: pk(),
    incidentId: uuid('incident_id')
      .notNull()
      .references(() => safetyIncidents.id),
    action: text('action').notNull(),
    adminId: uuid('admin_id').references(() => adminUsers.id),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'safety_incident_events_action_chk',
      sql`${t.action} IN ('CREATED','CONTACTS_NOTIFIED','LOCATION_UPDATED','ACKNOWLEDGED','ESCALATED','RESOLVED','NOTE','CANCELLED_BY_USER')`,
    ),
    check('safety_incident_events_note_chk', sql`${t.note} IS NULL OR char_length(${t.note}) <= 2000`),
    index('safety_incident_events_incident_idx').on(t.incidentId, t.createdAt),
  ],
);

/**
 * A live link to follow one ride without logging in. Only the SHA-256 of the token is
 * stored; the link works while the ride is active and for 30 minutes after it ends.
 */
export const tripShares = pgTable(
  'trip_shares',
  {
    id: pk(),
    rideId: uuid('ride_id')
      .notNull()
      .references(() => rides.id),
    sharedByUserId: uuid('shared_by_user_id')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull().unique(),
    /** Set when the link was created by an SOS. */
    incidentId: uuid('incident_id').references(() => safetyIncidents.id),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('trip_shares_ride_idx').on(t.rideId)],
);
