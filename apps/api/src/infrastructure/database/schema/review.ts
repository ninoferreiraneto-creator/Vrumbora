/** Owned by modules/auth. Fixed sign-in codes for app-store reviewers (see docs/GUIA-LANCAMENTO.md). */
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { adminUsers } from './admin.js';
import { createdAt, pk } from './types.js';

export const reviewAccess = pgTable(
  'review_access',
  {
    id: pk(),
    phoneE164: text('phone_e164').notNull(),
    label: text('label').notNull(),
    /** HMAC of phone + code with OTP_HMAC_SECRET. The code itself is never stored. */
    codeHash: text('code_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    useCount: integer('use_count').notNull().default(0),
    createdByAdminId: uuid('created_by_admin_id')
      .notNull()
      .references(() => adminUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    // At most one usable access per phone number.
    uniqueIndex('review_access_active_phone_uq').on(t.phoneE164).where(sql`${t.disabledAt} IS NULL`),
    index('review_access_created_idx').on(t.createdAt),
    check('review_access_label_chk', sql`char_length(${t.label}) BETWEEN 2 AND 80`),
  ],
);
