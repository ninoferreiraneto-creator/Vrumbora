/**
 * Owned by modules/ledger (accounts, journals, entries) and modules/wallet (change transfers).
 * Innovation 3, "instant digital change" (architecture §3.4.5, §5.7).
 *
 * Double-entry: every money event is one journal whose entries sum to zero. One accounts
 * table holds three kinds of account, each in one currency:
 *  - USER_CREDITS   a passenger's credits (what the platform owes them in rides); never < 0
 *  - DRIVER         a driver's balance: > 0 the platform owes the driver, < 0 the driver owes
 *  - PLATFORM       the company's own accounts (commission revenue, tax payable, cash clearing)
 * With this sign convention the balances of all accounts in a currency always sum to zero.
 *
 * The database enforces the rules (migration 0010): entries are append-only, each entry moves
 * its account's cached balance atomically, a credit balance can never go negative, and a
 * journal that does not sum to zero cannot be committed.
 */
import { sql } from 'drizzle-orm';
import { bigint, char, check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { adminUsers } from './admin.js';
import { driverProfiles, users } from './identity.js';
import { rides } from './rides.js';
import { createdAt, pk } from './types.js';

const minor = (name: string) => bigint(name, { mode: 'number' });

export const ledgerAccounts = pgTable(
  'ledger_accounts',
  {
    id: pk(),
    ownerType: text('owner_type').notNull(),
    userId: uuid('user_id').references(() => users.id),
    driverProfileId: uuid('driver_profile_id').references(() => driverProfiles.id),
    platformCode: text('platform_code'),
    currency: char('currency', { length: 3 }).notNull(),
    /** Cached sum of the account's entries, maintained only by the entry trigger. */
    balanceMinor: minor('balance_minor').notNull().default(0),
    status: text('status').notNull().default('ACTIVE'),
    createdAt: createdAt(),
  },
  (t) => [
    check('ledger_accounts_owner_chk', sql`${t.ownerType} IN ('USER_CREDITS','DRIVER','PLATFORM')`),
    check(
      'ledger_accounts_owner_ref_chk',
      sql`(${t.ownerType} = 'USER_CREDITS' AND ${t.userId} IS NOT NULL AND ${t.driverProfileId} IS NULL AND ${t.platformCode} IS NULL)
        OR (${t.ownerType} = 'DRIVER' AND ${t.driverProfileId} IS NOT NULL AND ${t.userId} IS NULL AND ${t.platformCode} IS NULL)
        OR (${t.ownerType} = 'PLATFORM' AND ${t.platformCode} IS NOT NULL AND ${t.userId} IS NULL AND ${t.driverProfileId} IS NULL)`,
    ),
    check('ledger_accounts_platform_code_chk', sql`${t.platformCode} IS NULL OR ${t.platformCode} IN ('COMMISSION_REVENUE','TAX_PAYABLE','CASH_CLEARING','ADJUSTMENTS','PROMOTIONS')`),
    check('ledger_accounts_credits_non_negative_chk', sql`${t.ownerType} <> 'USER_CREDITS' OR ${t.balanceMinor} >= 0`),
    check('ledger_accounts_status_chk', sql`${t.status} IN ('ACTIVE','FROZEN')`),
    uniqueIndex('ledger_accounts_user_uq').on(t.userId, t.currency).where(sql`${t.ownerType} = 'USER_CREDITS'`),
    uniqueIndex('ledger_accounts_driver_uq').on(t.driverProfileId, t.currency).where(sql`${t.ownerType} = 'DRIVER'`),
    uniqueIndex('ledger_accounts_platform_uq').on(t.platformCode, t.currency).where(sql`${t.ownerType} = 'PLATFORM'`),
  ],
);

export const ledgerJournals = pgTable(
  'ledger_journals',
  {
    id: pk(),
    type: text('type').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    rideId: uuid('ride_id').references(() => rides.id),
    /** A retried request can never post twice (e.g. `ride:<id>:settlement`). */
    idempotencyKey: text('idempotency_key').notNull().unique(),
    reversesJournalId: uuid('reverses_journal_id'),
    createdByType: text('created_by_type').notNull(),
    createdById: uuid('created_by_id'),
    memo: text('memo'),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'ledger_journals_type_chk',
      sql`${t.type} IN ('RIDE_SETTLEMENT','CHANGE_AS_CREDITS','DRIVER_PAYMENT','DRIVER_PAYOUT','ADJUSTMENT','REVERSAL')`,
    ),
    check('ledger_journals_creator_chk', sql`${t.createdByType} IN ('SYSTEM','USER','ADMIN')`),
    check('ledger_journals_memo_chk', sql`${t.memo} IS NULL OR char_length(${t.memo}) <= 500`),
    index('ledger_journals_ride_idx').on(t.rideId),
  ],
);

export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: pk(),
    journalId: uuid('journal_id')
      .notNull()
      .references(() => ledgerJournals.id),
    accountId: uuid('account_id')
      .notNull()
      .references(() => ledgerAccounts.id),
    amountMinor: minor('amount_minor').notNull(),
    /** Set by the database trigger, never by the application. */
    balanceAfterMinor: minor('balance_after_minor').notNull().default(0),
    kind: text('kind').notNull(),
    rideId: uuid('ride_id').references(() => rides.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('ledger_entries_amount_chk', sql`${t.amountMinor} <> 0`),
    check(
      'ledger_entries_kind_chk',
      sql`${t.kind} IN ('COMMISSION','TAX_ON_COMMISSION','CREDITS_REDEEMED','CREDITS_REDEEMED_COMPENSATION','CHANGE_RECEIVED','CHANGE_ISSUED','DRIVER_PAYMENT','DRIVER_PAYOUT','ADJUSTMENT','REVERSAL','PROMO_DISCOUNT')`,
    ),
    index('ledger_entries_account_idx').on(t.accountId, t.createdAt),
    index('ledger_entries_journal_idx').on(t.journalId),
  ],
);

/** "Send change as credits": the driver proposes, the passenger confirms (two-sided). */
export const changeTransfers = pgTable(
  'change_transfers',
  {
    id: pk(),
    rideId: uuid('ride_id')
      .notNull()
      .unique()
      .references(() => rides.id),
    driverProfileId: uuid('driver_profile_id')
      .notNull()
      .references(() => driverProfiles.id),
    passengerUserId: uuid('passenger_user_id')
      .notNull()
      .references(() => users.id),
    currency: char('currency', { length: 3 }).notNull(),
    cashPayableMinor: minor('cash_payable_minor').notNull(),
    cashReceivedMinor: minor('cash_received_minor').notNull(),
    changeAmountMinor: minor('change_amount_minor').notNull(),
    status: text('status').notNull().default('PROPOSED'),
    journalId: uuid('journal_id').references(() => ledgerJournals.id),
    proposedAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedByAdminId: uuid('resolved_by_admin_id').references(() => adminUsers.id),
    resolutionNote: text('resolution_note'),
  },
  (t) => [
    check('change_transfers_status_chk', sql`${t.status} IN ('PROPOSED','CONFIRMED','DISPUTED','EXPIRED','REJECTED')`),
    check(
      'change_transfers_amount_chk',
      sql`${t.changeAmountMinor} > 0 AND ${t.cashPayableMinor} >= 0
        AND ${t.changeAmountMinor} <= ${t.cashReceivedMinor} - ${t.cashPayableMinor}`,
    ),
    check('change_transfers_confirmed_chk', sql`(${t.status} = 'CONFIRMED') = (${t.journalId} IS NOT NULL)`),
    check('change_transfers_note_chk', sql`${t.resolutionNote} IS NULL OR char_length(${t.resolutionNote}) <= 500`),
    index('change_transfers_passenger_idx').on(t.passengerUserId, t.status),
    index('change_transfers_driver_idx').on(t.driverProfileId, t.proposedAt),
    index('change_transfers_status_idx').on(t.status, t.proposedAt),
  ],
);

export type LedgerAccountRow = typeof ledgerAccounts.$inferSelect;
