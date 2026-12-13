/** Owned by modules/admin. Staff accounts are separate from mobile-app users. */
import { sql } from 'drizzle-orm';
import { check, index, inet, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, pk, updatedAt } from './types.js';

export const adminUsers = pgTable(
  'admin_users',
  {
    id: pk(),
    email: text('email').notNull(),
    displayName: text('display_name').notNull(),
    passwordHash: text('password_hash').notNull(),
    /** AES-256-GCM encrypted base32 TOTP secret. */
    totpSecretEnc: text('totp_secret_enc').notNull(),
    role: text('role').notNull(),
    scopeCountryIds: uuid('scope_country_ids').array().notNull().default(sql`'{}'::uuid[]`),
    scopeCityIds: uuid('scope_city_ids').array().notNull().default(sql`'{}'::uuid[]`),
    status: text('status').notNull().default('ACTIVE'),
    /** Bumped on disable, role/scope change and credential reset: older tokens stop working at once. */
    tokenVersion: integer('token_version').notNull().default(0),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('admin_users_email_uq').on(sql`lower(${t.email})`),
    check(
      'admin_users_role_chk',
      sql`${t.role} IN ('SUPER_ADMIN','OPS_MANAGER','KYC_REVIEWER','SUPPORT_AGENT','FINANCE','ANALYST')`,
    ),
    check('admin_users_status_chk', sql`${t.status} IN ('ACTIVE','DISABLED')`),
  ],
);

/** Append-only. UPDATE/DELETE are blocked by a trigger (see migrations). */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').primaryKey(),
    actorType: text('actor_type').notNull(),
    actorId: uuid('actor_id'),
    action: text('action').notNull(),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    metadata: jsonb('metadata'),
    ip: inet('ip'),
    createdAt: createdAt(),
  },
  (t) => [
    check('audit_logs_actor_chk', sql`${t.actorType} IN ('ADMIN','USER','SYSTEM')`),
    index('audit_logs_entity_idx').on(t.entityType, t.entityId),
    index('audit_logs_created_idx').on(t.createdAt),
  ],
);
