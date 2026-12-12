/**
 * Owned by modules/support — help requests from passengers and drivers (Phase 9).
 * Messages are append-only: they are the record of what the company told a customer.
 */
import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { adminUsers } from './admin.js';
import { users } from './identity.js';
import { rides } from './rides.js';
import { createdAt, pk, updatedAt } from './types.js';

export const supportTickets = pgTable(
  'support_tickets',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** The app mode the person wrote from. */
    role: text('role').notNull(),
    rideId: uuid('ride_id').references(() => rides.id),
    category: text('category').notNull(),
    subject: text('subject').notNull(),
    /** OPEN: waiting for the team · ANSWERED: waiting for the customer · RESOLVED: closed. */
    status: text('status').notNull().default('OPEN'),
    assignedAdminId: uuid('assigned_admin_id').references(() => adminUsers.id),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('support_tickets_role_chk', sql`${t.role} IN ('PASSENGER','DRIVER')`),
    check(
      'support_tickets_category_chk',
      sql`${t.category} IN ('RIDE','PAYMENT','ACCOUNT','DRIVER_APPLICATION','LOST_ITEM','SAFETY','OTHER')`,
    ),
    check('support_tickets_status_chk', sql`${t.status} IN ('OPEN','ANSWERED','RESOLVED')`),
    check('support_tickets_subject_chk', sql`char_length(${t.subject}) BETWEEN 3 AND 120`),
    check('support_tickets_resolved_chk', sql`(${t.status} = 'RESOLVED') = (${t.resolvedAt} IS NOT NULL)`),
    index('support_tickets_user_idx').on(t.userId, t.lastMessageAt),
    index('support_tickets_status_idx').on(t.status, t.lastMessageAt),
  ],
);

export const supportMessages = pgTable(
  'support_messages',
  {
    id: pk(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => supportTickets.id),
    authorType: text('author_type').notNull(),
    authorUserId: uuid('author_user_id').references(() => users.id),
    authorAdminId: uuid('author_admin_id').references(() => adminUsers.id),
    body: text('body').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('support_messages_author_chk', sql`(${t.authorType} = 'USER' AND ${t.authorUserId} IS NOT NULL AND ${t.authorAdminId} IS NULL)
      OR (${t.authorType} = 'ADMIN' AND ${t.authorAdminId} IS NOT NULL AND ${t.authorUserId} IS NULL)`),
    check('support_messages_body_chk', sql`char_length(${t.body}) BETWEEN 1 AND 2000`),
    index('support_messages_ticket_idx').on(t.ticketId, t.createdAt),
  ],
);
