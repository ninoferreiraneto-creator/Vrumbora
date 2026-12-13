import { Inject, Injectable } from '@nestjs/common';
import {
  CHANGE_CONFIRM_WINDOW_MIN,
  ErrorCode,
  MAX_CHANGE_PROPOSALS_PER_DAY,
  type ChangeTransferDto,
  type DriverLedgerDto,
  type LedgerEntryKind,
  type ProposeChangeInput,
  type WalletDto,
  type WalletTransactionDto,
  type WalletTransactionsQuery,
  type WalletTransactionsResponse,
} from '@vrumbora/contracts';
import { formatMoney } from '@vrumbora/money';
import { and, count, desc, eq, gt, lt, lte, type SQL } from 'drizzle-orm';
import { AppError } from '../../common/errors/app-error.js';
import { isUniqueViolation } from '../../common/errors/pg-errors.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import {
  changeTransfers,
  currencies,
  driverProfiles,
  ledgerAccounts,
  ledgerEntries,
  rides,
  users,
} from '../../infrastructure/database/schema/index.js';
import { AuditService } from '../admin/index.js';
import { LedgerFacade, overDebtLimit, toChangeTransferDto, type AccountOwner } from '../ledger/index.js';

/** After this long a finished ride can no longer get a change proposal. */
const PROPOSE_WINDOW_MS = 30 * 60_000;

@Injectable()
export class WalletService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly ledger: LedgerFacade,
    private readonly events: DomainEventBus,
    private readonly audit: AuditService,
  ) {}

  /* ---------------- passenger ---------------- */

  async wallet(userId: string, now = new Date()): Promise<WalletDto> {
    const [u] = await this.db.select({ homeCountryId: users.homeCountryId }).from(users).where(eq(users.id, userId));
    const country = u?.homeCountryId ? await this.ledger.countryById(u.homeCountryId) : null;
    const balances = await this.db
      .select({ currency: ledgerAccounts.currency, balanceMinor: ledgerAccounts.balanceMinor, minorUnit: currencies.minorUnit })
      .from(ledgerAccounts)
      .innerJoin(currencies, eq(currencies.code, ledgerAccounts.currency))
      .where(and(eq(ledgerAccounts.ownerType, 'USER_CREDITS'), eq(ledgerAccounts.userId, userId)));
    const pending = await this.changesWhere(
      and(eq(changeTransfers.passengerUserId, userId), eq(changeTransfers.status, 'PROPOSED'), gt(changeTransfers.expiresAt, now)),
      now,
    );
    const list = balances.map((b) => ({ currency: b.currency, currencyMinorUnit: b.minorUnit, balanceMinor: b.balanceMinor }));
    if (country && !list.some((b) => b.currency === country.currency)) {
      const [c] = await this.db.select({ minorUnit: currencies.minorUnit }).from(currencies).where(eq(currencies.code, country.currency));
      list.unshift({ currency: country.currency, currencyMinorUnit: c?.minorUnit ?? 2, balanceMinor: 0 });
    }
    return { creditsEnabled: country?.creditsEnabled ?? false, balances: list, pendingChanges: pending };
  }

  async transactions(owner: AccountOwner, q: WalletTransactionsQuery): Promise<WalletTransactionsResponse> {
    const ownerCond =
      owner.type === 'USER_CREDITS'
        ? and(eq(ledgerAccounts.ownerType, 'USER_CREDITS'), eq(ledgerAccounts.userId, owner.userId))
        : owner.type === 'DRIVER'
          ? and(eq(ledgerAccounts.ownerType, 'DRIVER'), eq(ledgerAccounts.driverProfileId, owner.driverProfileId))
          : undefined;
    if (!ownerCond) return { items: [], nextCursor: null };
    const conds: (SQL | undefined)[] = [ownerCond];
    if (q.currency) conds.push(eq(ledgerAccounts.currency, q.currency));
    if (q.cursor) conds.push(lt(ledgerEntries.id, q.cursor));
    const rows = await this.db
      .select({ e: ledgerEntries })
      .from(ledgerEntries)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerEntries.accountId))
      .where(and(...conds))
      .orderBy(desc(ledgerEntries.id))
      .limit(q.limit + 1);
    const items = rows.slice(0, q.limit).map((r) => toTx(r.e));
    return { items, nextCursor: rows.length > q.limit ? items[items.length - 1]!.id : null };
  }

  /** Two-sided: only the passenger's confirmation moves the credits. */
  async confirm(userId: string, changeId: string, now = new Date()): Promise<ChangeTransferDto> {
    const row = await this.db.transaction(async (tx) => {
      const [t] = await tx
        .select()
        .from(changeTransfers)
        .where(and(eq(changeTransfers.id, changeId), eq(changeTransfers.passengerUserId, userId)))
        .for('update');
      if (!t) throw new AppError(ErrorCode.NOT_FOUND);
      if (t.status !== 'PROPOSED' || t.expiresAt <= now) throw new AppError(ErrorCode.CHANGE_ALREADY_RESOLVED);
      const { journalId } = await this.postChange(tx, t, { type: 'USER', id: userId });
      const [updated] = await tx
        .update(changeTransfers)
        .set({ status: 'CONFIRMED', journalId, resolvedAt: now })
        .where(eq(changeTransfers.id, t.id))
        .returning();
      return updated!;
    });
    return this.resolved(row, now);
  }

  /** The passenger disagrees (wrong amount, never paid that much…): an operator decides. */
  async dispute(userId: string, changeId: string, reason: string | undefined, now = new Date()): Promise<ChangeTransferDto> {
    const row = await this.db.transaction(async (tx) => {
      const [t] = await tx
        .select()
        .from(changeTransfers)
        .where(and(eq(changeTransfers.id, changeId), eq(changeTransfers.passengerUserId, userId)))
        .for('update');
      if (!t) throw new AppError(ErrorCode.NOT_FOUND);
      if (t.status !== 'PROPOSED' && t.status !== 'EXPIRED') throw new AppError(ErrorCode.CHANGE_ALREADY_RESOLVED);
      const [updated] = await tx.update(changeTransfers).set({ status: 'DISPUTED' }).where(eq(changeTransfers.id, t.id)).returning();
      await this.audit.record(
        { actorType: 'USER', actorId: userId, action: 'wallet.change.disputed', entityType: 'CHANGE_TRANSFER', entityId: t.id, metadata: { reason: reason ?? null } },
        tx,
      );
      return updated!;
    });
    return this.resolved(row, now);
  }

  /* ---------------- driver ---------------- */

  /**
   * After a completed cash ride the driver had no coins: they record what they received and
   * send the difference as credits. Nothing moves until the passenger confirms.
   */
  async proposeChange(driverProfileId: string, rideId: string, input: ProposeChangeInput, now = new Date()): Promise<ChangeTransferDto> {
    const [ride] = await this.db.select().from(rides).where(eq(rides.id, rideId));
    if (!ride || ride.driverProfileId !== driverProfileId) throw new AppError(ErrorCode.NOT_FOUND);
    if (ride.status !== 'COMPLETED' || ride.cashPayableMinor === null || !ride.completedAt) throw new AppError(ErrorCode.CHANGE_NOT_ALLOWED);
    if (now.getTime() - ride.completedAt.getTime() > PROPOSE_WINDOW_MS) throw new AppError(ErrorCode.CHANGE_NOT_ALLOWED);
    const country = await this.ledger.countryForCity(ride.cityId);
    if (!country?.creditsEnabled || country.maxChangeCreditMinor === null) throw new AppError(ErrorCode.CREDITS_DISABLED);
    if (country.currency !== ride.currency) throw new AppError(ErrorCode.CHANGE_NOT_ALLOWED);
    if (input.cashReceivedMinor - ride.cashPayableMinor < input.changeAmountMinor) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'change is more than the cash received minus the fare', {
        issues: [{ path: 'changeAmountMinor', message: 'Too large for the cash received' }],
      });
    }
    if (input.changeAmountMinor > country.maxChangeCreditMinor) {
      throw new AppError(ErrorCode.CHANGE_TOO_LARGE, undefined, { max: country.maxChangeCreditMinor });
    }
    const [recent] = await this.db
      .select({ n: count() })
      .from(changeTransfers)
      .where(and(eq(changeTransfers.driverProfileId, driverProfileId), gt(changeTransfers.proposedAt, new Date(now.getTime() - 86_400_000))));
    if ((recent?.n ?? 0) >= MAX_CHANGE_PROPOSALS_PER_DAY) throw new AppError(ErrorCode.RATE_LIMITED);

    let row: typeof changeTransfers.$inferSelect;
    try {
      [row] = (await this.db
        .insert(changeTransfers)
        .values({
          rideId,
          driverProfileId,
          passengerUserId: ride.passengerUserId,
          currency: ride.currency,
          cashPayableMinor: ride.cashPayableMinor,
          cashReceivedMinor: input.cashReceivedMinor,
          changeAmountMinor: input.changeAmountMinor,
          proposedAt: now,
          expiresAt: new Date(now.getTime() + CHANGE_CONFIRM_WINDOW_MIN * 60_000),
        })
        .returning()) as [typeof changeTransfers.$inferSelect];
    } catch (e) {
      if (isUniqueViolation(e, 'change_transfers_ride_id_unique')) throw new AppError(ErrorCode.CHANGE_NOT_ALLOWED);
      throw e;
    }
    const dto = await this.toDto(row, now);
    const [p] = await this.db.select({ locale: users.preferredLocale }).from(users).where(eq(users.id, ride.passengerUserId));
    this.events.publish('wallet.change.proposed', {
      passengerUserId: ride.passengerUserId,
      change: dto,
      amountText: formatMoney({ amountMinor: dto.changeAmountMinor, currency: dto.currency }, p?.locale ?? 'en', dto.currencyMinorUnit),
    });
    return dto;
  }

  async driverLedger(driverProfileId: string): Promise<DriverLedgerDto> {
    const [d] = await this.db.select({ cityId: driverProfiles.cityId }).from(driverProfiles).where(eq(driverProfiles.id, driverProfileId));
    if (!d?.cityId) throw new AppError(ErrorCode.NOT_FOUND);
    const country = await this.ledger.countryForCity(d.cityId);
    if (!country) throw new AppError(ErrorCode.NOT_FOUND);
    const [c] = await this.db.select({ minorUnit: currencies.minorUnit }).from(currencies).where(eq(currencies.code, country.currency));
    const balanceMinor = await this.ledger.balance({ type: 'DRIVER', driverProfileId }, country.currency);
    const recent = await this.transactions({ type: 'DRIVER', driverProfileId }, { currency: country.currency, limit: 20 });
    return {
      currency: country.currency,
      currencyMinorUnit: c?.minorUnit ?? 2,
      balanceMinor,
      debtLimitMinor: country.driverDebtLimitMinor === null ? null : -country.driverDebtLimitMinor,
      blocked: overDebtLimit(balanceMinor, country.driverDebtLimitMinor),
      changeEnabled: country.creditsEnabled && country.maxChangeCreditMinor !== null,
      maxChangeMinor: country.maxChangeCreditMinor,
      recent: recent.items,
    };
  }

  /* ---------------- shared ---------------- */

  /** Journal for confirmed change: the passenger is owed credits, the driver owes the cash they kept. */
  postChange(tx: Parameters<Parameters<Database['transaction']>[0]>[0], t: typeof changeTransfers.$inferSelect, by: { type: 'USER' | 'ADMIN'; id: string }) {
    return this.ledger.post(tx, {
      type: 'CHANGE_AS_CREDITS',
      currency: t.currency,
      rideId: t.rideId,
      idempotencyKey: `ride:${t.rideId}:change`,
      createdBy: by,
      lines: [
        { owner: { type: 'USER_CREDITS', userId: t.passengerUserId }, amountMinor: t.changeAmountMinor, kind: 'CHANGE_RECEIVED' },
        { owner: { type: 'DRIVER', driverProfileId: t.driverProfileId }, amountMinor: -t.changeAmountMinor, kind: 'CHANGE_ISSUED' },
      ],
    });
  }

  /** Store EXPIRED on proposals nobody answered in time (reads already show them as expired). */
  async expireStale(now = new Date()): Promise<number> {
    const res = await this.db
      .update(changeTransfers)
      .set({ status: 'EXPIRED' })
      .where(and(eq(changeTransfers.status, 'PROPOSED'), lte(changeTransfers.expiresAt, now)))
      .returning({ id: changeTransfers.id });
    return res.length;
  }

  async resolved(row: typeof changeTransfers.$inferSelect, now: Date): Promise<ChangeTransferDto> {
    const dto = await this.toDto(row, now);
    const [d] = await this.db.select({ userId: driverProfiles.userId }).from(driverProfiles).where(eq(driverProfiles.id, row.driverProfileId));
    this.events.publish('wallet.change.resolved', {
      userIds: [row.passengerUserId, ...(d ? [d.userId] : [])],
      driverUserId: d?.userId ?? null,
      change: dto,
    });
    return dto;
  }

  async toDto(row: typeof changeTransfers.$inferSelect, now = new Date()): Promise<ChangeTransferDto> {
    const [[c], [d]] = await Promise.all([
      this.db.select({ minorUnit: currencies.minorUnit }).from(currencies).where(eq(currencies.code, row.currency)),
      this.db
        .select({ firstName: users.firstName })
        .from(driverProfiles)
        .innerJoin(users, eq(users.id, driverProfiles.userId))
        .where(eq(driverProfiles.id, row.driverProfileId)),
    ]);
    return toChangeTransferDto(row, c?.minorUnit ?? 2, d?.firstName ?? null, now);
  }

  private async changesWhere(where: SQL | undefined, now: Date): Promise<ChangeTransferDto[]> {
    const rows = await this.db.select().from(changeTransfers).where(where).orderBy(desc(changeTransfers.proposedAt)).limit(20);
    return Promise.all(rows.map((r) => this.toDto(r, now)));
  }
}

function toTx(e: typeof ledgerEntries.$inferSelect): WalletTransactionDto {
  return {
    id: e.id,
    kind: e.kind as LedgerEntryKind,
    amountMinor: e.amountMinor,
    balanceAfterMinor: e.balanceAfterMinor,
    rideId: e.rideId,
    createdAt: e.createdAt.toISOString(),
  };
}
