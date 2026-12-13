import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type LedgerEntryKind } from '@vrumbora/contracts';
import { and, eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { AppError } from '../../common/errors/app-error.js';
import { DB, type Database, type DbOrTx } from '../../infrastructure/database/database.module.js';
import { cities, countries, ledgerAccounts, ledgerEntries, ledgerJournals } from '../../infrastructure/database/schema/index.js';

export type PlatformAccount = 'COMMISSION_REVENUE' | 'TAX_PAYABLE' | 'CASH_CLEARING' | 'ADJUSTMENTS' | 'PROMOTIONS';
export type AccountOwner =
  | { type: 'USER_CREDITS'; userId: string }
  | { type: 'DRIVER'; driverProfileId: string }
  | { type: 'PLATFORM'; code: PlatformAccount };

export type JournalType = 'RIDE_SETTLEMENT' | 'CHANGE_AS_CREDITS' | 'DRIVER_PAYMENT' | 'DRIVER_PAYOUT' | 'ADJUSTMENT' | 'REVERSAL';

export interface PostingLine {
  owner: AccountOwner;
  amountMinor: number;
  kind: LedgerEntryKind;
}

export interface PostJournalInput {
  type: JournalType;
  currency: string;
  idempotencyKey: string;
  rideId?: string | null;
  createdBy: { type: 'SYSTEM' | 'USER' | 'ADMIN'; id?: string | null };
  memo?: string | null;
  lines: PostingLine[];
}

export interface PostResult {
  journalId: string;
  /** True when the idempotency key had already been posted: nothing new was written. */
  replayed: boolean;
}

/** Country money settings that drive settlement and the wallet. All of it is data. */
export interface CountryWallet {
  countryId: string;
  currency: string;
  commissionBps: number;
  vatBps: number;
  vatAppliesTo: 'commission' | 'fare' | null;
  creditsEnabled: boolean;
  maxChangeCreditMinor: number | null;
  driverDebtLimitMinor: number | null;
}

export interface RideSettlementInput {
  rideId: string;
  passengerUserId: string;
  driverProfileId: string;
  currency: string;
  fareMinor: number;
  applyCredits: boolean;
  country: CountryWallet;
  /** Platform-funded promotion discount already worked out by the promotions module. */
  promoDiscountMinor?: number;
}

export interface RideSettlement {
  creditsAppliedMinor: number;
  cashPayableMinor: number;
  commissionMinor: number;
  taxMinor: number;
  promoDiscountMinor: number;
}

/** Basis points, rounded half up, in integer arithmetic. */
export function bps(amountMinor: number, rateBps: number): number {
  return Number((BigInt(amountMinor) * BigInt(rateBps) + 5000n) / 10000n);
}

/**
 * Pure calculation of a cash ride's settlement (unit-tested). The commission is charged on
 * the agreed fare. When the country's tax rule applies to the commission, the tax is taken
 * out of it (the commission is tax-inclusive), so the driver's cost is the same either way.
 */
export function computeSettlement(
  fareMinor: number,
  creditsAvailableMinor: number,
  country: CountryWallet,
  applyCredits: boolean,
  promoDiscountMinor = 0,
): RideSettlement {
  // The promotion comes off first; credits can then cover part or all of the rest.
  const promo = Math.max(0, Math.min(promoDiscountMinor, fareMinor));
  const creditsAppliedMinor = applyCredits && country.creditsEnabled ? Math.max(0, Math.min(creditsAvailableMinor, fareMinor - promo)) : 0;
  const commissionMinor = bps(fareMinor, country.commissionBps);
  const taxMinor =
    country.vatAppliesTo === 'commission' && country.vatBps > 0
      ? Number((BigInt(commissionMinor) * BigInt(country.vatBps) + BigInt(10000 + country.vatBps) / 2n) / BigInt(10000 + country.vatBps))
      : 0;
  return { creditsAppliedMinor, cashPayableMinor: fareMinor - promo - creditsAppliedMinor, commissionMinor, taxMinor, promoDiscountMinor: promo };
}

/**
 * The only writer of money. Every movement is a journal of entries that sum to zero; the
 * database enforces that, keeps balances in step and refuses edits (migration 0010).
 */
@Injectable()
export class LedgerService {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Get or create an account. `lock` takes a row lock for read-then-write decisions. */
  async account(tx: DbOrTx, owner: AccountOwner, currency: string, lock = false): Promise<{ id: string; balanceMinor: number }> {
    const userId = owner.type === 'USER_CREDITS' ? owner.userId : null;
    const driverProfileId = owner.type === 'DRIVER' ? owner.driverProfileId : null;
    const platformCode = owner.type === 'PLATFORM' ? owner.code : null;
    await tx.execute(sql`
      INSERT INTO ledger_accounts (id, owner_type, user_id, driver_profile_id, platform_code, currency)
      VALUES (${uuidv7()}, ${owner.type}, ${userId}, ${driverProfileId}, ${platformCode}, ${currency})
      ON CONFLICT DO NOTHING`);
    const ownerCond =
      owner.type === 'USER_CREDITS'
        ? eq(ledgerAccounts.userId, owner.userId)
        : owner.type === 'DRIVER'
          ? eq(ledgerAccounts.driverProfileId, owner.driverProfileId)
          : eq(ledgerAccounts.platformCode, owner.code);
    const q = tx
      .select({ id: ledgerAccounts.id, balanceMinor: ledgerAccounts.balanceMinor })
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.ownerType, owner.type), ownerCond, eq(ledgerAccounts.currency, currency)));
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw new Error('ledger account could not be created');
    return row;
  }

  /** Balance without creating the account. */
  async balance(owner: AccountOwner, currency: string, tx: DbOrTx = this.db): Promise<number> {
    const ownerCond =
      owner.type === 'USER_CREDITS'
        ? eq(ledgerAccounts.userId, owner.userId)
        : owner.type === 'DRIVER'
          ? eq(ledgerAccounts.driverProfileId, owner.driverProfileId)
          : eq(ledgerAccounts.platformCode, owner.code);
    const [row] = await tx
      .select({ b: ledgerAccounts.balanceMinor })
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.ownerType, owner.type), ownerCond, eq(ledgerAccounts.currency, currency)));
    return row?.b ?? 0;
  }

  /**
   * Post one balanced journal. Must run inside the caller's transaction when it goes with
   * other writes. Replaying an idempotency key returns the first journal and writes nothing.
   */
  async post(tx: DbOrTx, input: PostJournalInput): Promise<PostResult> {
    const lines = input.lines.filter((l) => l.amountMinor !== 0);
    const total = lines.reduce((s, l) => s + l.amountMinor, 0);
    if (total !== 0) throw new Error(`unbalanced journal ${input.idempotencyKey}: ${total}`);
    const id = uuidv7();
    const inserted = await tx
      .insert(ledgerJournals)
      .values({
        id,
        type: input.type,
        currency: input.currency,
        rideId: input.rideId ?? null,
        idempotencyKey: input.idempotencyKey,
        createdByType: input.createdBy.type,
        createdById: input.createdBy.id ?? null,
        memo: input.memo ?? null,
      })
      .onConflictDoNothing({ target: ledgerJournals.idempotencyKey })
      .returning({ id: ledgerJournals.id });
    if (inserted.length === 0) {
      const [existing] = await tx
        .select({ id: ledgerJournals.id, type: ledgerJournals.type })
        .from(ledgerJournals)
        .where(eq(ledgerJournals.idempotencyKey, input.idempotencyKey));
      if (!existing || existing.type !== input.type) throw new AppError(ErrorCode.IDEMPOTENCY_CONFLICT);
      return { journalId: existing.id, replayed: true };
    }
    if (lines.length === 0) return { journalId: id, replayed: false };
    // Accounts are locked in a fixed order so two concurrent journals cannot deadlock.
    const accounts = await Promise.all(lines.map((l) => this.account(tx, l.owner, input.currency)));
    const ordered = lines.map((l, i) => ({ ...l, accountId: accounts[i]!.id })).sort((a, b) => (a.accountId < b.accountId ? -1 : 1));
    for (const l of ordered) {
      await tx.insert(ledgerEntries).values({
        journalId: id,
        accountId: l.accountId,
        amountMinor: l.amountMinor,
        kind: l.kind,
        rideId: input.rideId ?? null,
      });
    }
    return { journalId: id, replayed: false };
  }

  /** Commission (and tax) on a completed cash ride, plus any wallet credits the passenger used. */
  async settleRide(tx: DbOrTx, input: RideSettlementInput): Promise<RideSettlement> {
    let available = 0;
    if (input.applyCredits && input.country.creditsEnabled) {
      const acc = await this.account(tx, { type: 'USER_CREDITS', userId: input.passengerUserId }, input.currency, true);
      available = acc.balanceMinor;
    }
    const s = computeSettlement(input.fareMinor, available, input.country, input.applyCredits, input.promoDiscountMinor ?? 0);
    const driver: AccountOwner = { type: 'DRIVER', driverProfileId: input.driverProfileId };
    await this.post(tx, {
      type: 'RIDE_SETTLEMENT',
      currency: input.currency,
      rideId: input.rideId,
      idempotencyKey: `ride:${input.rideId}:settlement`,
      createdBy: { type: 'SYSTEM' },
      lines: [
        { owner: driver, amountMinor: -s.commissionMinor, kind: 'COMMISSION' },
        { owner: { type: 'PLATFORM', code: 'COMMISSION_REVENUE' }, amountMinor: s.commissionMinor - s.taxMinor, kind: 'COMMISSION' },
        { owner: { type: 'PLATFORM', code: 'TAX_PAYABLE' }, amountMinor: s.taxMinor, kind: 'TAX_ON_COMMISSION' },
        { owner: { type: 'USER_CREDITS', userId: input.passengerUserId }, amountMinor: -s.creditsAppliedMinor, kind: 'CREDITS_REDEEMED' },
        { owner: driver, amountMinor: s.creditsAppliedMinor, kind: 'CREDITS_REDEEMED_COMPENSATION' },
        // The passenger paid less cash; the company pays the driver the promotion.
        { owner: driver, amountMinor: s.promoDiscountMinor, kind: 'PROMO_DISCOUNT' },
        { owner: { type: 'PLATFORM', code: 'PROMOTIONS' }, amountMinor: -s.promoDiscountMinor, kind: 'PROMO_DISCOUNT' },
      ],
    });
    return s;
  }

  async countryForCity(cityId: string, tx: DbOrTx = this.db): Promise<CountryWallet | null> {
    const [r] = await tx
      .select({ country: countries })
      .from(cities)
      .innerJoin(countries, eq(countries.id, cities.countryId))
      .where(eq(cities.id, cityId));
    return r ? toCountryWallet(r.country) : null;
  }

  async countryById(countryId: string, tx: DbOrTx = this.db): Promise<CountryWallet | null> {
    const [r] = await tx.select().from(countries).where(eq(countries.id, countryId));
    return r ? toCountryWallet(r) : null;
  }
}

export function toCountryWallet(c: typeof countries.$inferSelect): CountryWallet {
  return {
    countryId: c.id,
    currency: c.defaultCurrency,
    commissionBps: c.platformCommissionBps,
    vatBps: c.taxRules.vatBps ?? 0,
    vatAppliesTo: c.taxRules.appliesTo ?? null,
    creditsEnabled: c.creditsEnabled,
    maxChangeCreditMinor: c.maxChangeCreditMinor,
    driverDebtLimitMinor: c.driverDebtLimitMinor,
  };
}

/** A driver whose balance is below the negative limit cannot take new rides. */
export function overDebtLimit(balanceMinor: number, limitMinor: number | null): boolean {
  return limitMinor !== null && balanceMinor < -limitMinor;
}
