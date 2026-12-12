import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type AdminAdjustmentInput,
  type AdminChangeItem,
  type AdminChangesResponse,
  type AdminCountryWalletInput,
  type AdminCountryWalletSettings,
  type AdminDriverBalanceItem,
  type AdminDriverBalancesResponse,
  type AdminDriverMoneyInput,
  type AdminResolveChangeInput,
  type ChangeTransferDto,
  type ReconciliationReport,
} from '@vrumbora/contracts';
import { and, asc, count, desc, eq, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { AdminPrincipal } from '../../common/auth/auth-context.js';
import { AppError } from '../../common/errors/app-error.js';
import { isCheckViolation } from '../../common/errors/pg-errors.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import {
  changeTransfers,
  cities,
  countries,
  currencies,
  driverProfiles,
  ledgerAccounts,
  ledgerEntries,
  ledgerJournals,
  rides,
  users,
} from '../../infrastructure/database/schema/index.js';
import { AuditService, scopeOf } from '../admin/index.js';
import { LedgerFacade, overDebtLimit, toChangeTransferDto } from '../ledger/index.js';
import { WalletService } from './wallet.service.js';

const PAGE = 50;

/** Finance back office: driver balances, cash received, adjustments, change disputes, reconciliation. */
@Injectable()
export class AdminFinanceService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly ledger: LedgerFacade,
    private readonly wallet: WalletService,
    private readonly audit: AuditService,
  ) {}

  async driverBalances(admin: AdminPrincipal, q: { owing?: 'true' | 'false'; q?: string; page: number }): Promise<AdminDriverBalancesResponse> {
    const conds: (SQL | undefined)[] = [eq(ledgerAccounts.ownerType, 'DRIVER'), this.countryCond(admin, cities.countryId), this.cityCond(admin, driverProfiles.cityId)];
    if (q.owing === 'true') conds.push(lt(ledgerAccounts.balanceMinor, 0));
    if (q.q) {
      const like = `%${q.q.replace(/[%_\\]/g, '\\$&')}%`;
      conds.push(or(ilike(users.firstName, like), ilike(users.lastName, like), ilike(users.phoneE164, like)));
    }
    const where = and(...conds);
    const base = this.db
      .select({
        driverProfileId: driverProfiles.id,
        firstName: users.firstName,
        lastName: users.lastName,
        phone: users.phoneE164,
        cityName: cities.name,
        currency: ledgerAccounts.currency,
        minorUnit: currencies.minorUnit,
        balanceMinor: ledgerAccounts.balanceMinor,
        debtLimit: countries.driverDebtLimitMinor,
      })
      .from(ledgerAccounts)
      .innerJoin(driverProfiles, eq(driverProfiles.id, ledgerAccounts.driverProfileId))
      .innerJoin(users, eq(users.id, driverProfiles.userId))
      .innerJoin(currencies, eq(currencies.code, ledgerAccounts.currency))
      .leftJoin(cities, eq(cities.id, driverProfiles.cityId))
      .leftJoin(countries, eq(countries.id, cities.countryId));
    const [rows, [total]] = await Promise.all([
      base.where(where).orderBy(asc(ledgerAccounts.balanceMinor), asc(driverProfiles.id)).limit(PAGE).offset((q.page - 1) * PAGE),
      this.db
        .select({ n: count() })
        .from(ledgerAccounts)
        .innerJoin(driverProfiles, eq(driverProfiles.id, ledgerAccounts.driverProfileId))
        .innerJoin(users, eq(users.id, driverProfiles.userId))
        .leftJoin(cities, eq(cities.id, driverProfiles.cityId))
        .where(where),
    ]);
    const items: AdminDriverBalanceItem[] = rows.map((r) => ({
      driverProfileId: r.driverProfileId,
      driverName: [r.firstName, r.lastName].filter(Boolean).join(' ') || '—',
      phoneE164: r.phone,
      cityName: r.cityName,
      currency: r.currency,
      currencyMinorUnit: r.minorUnit,
      balanceMinor: r.balanceMinor,
      debtLimitMinor: r.debtLimit,
      blocked: overDebtLimit(r.balanceMinor, r.debtLimit),
    }));
    return { items, total: total?.n ?? 0, page: q.page, pageSize: PAGE };
  }

  /** Cash the driver paid the company (their debt goes down) or money the company paid out. */
  async driverMoney(admin: AdminPrincipal, driverProfileId: string, input: AdminDriverMoneyInput): Promise<{ balanceMinor: number; replayed: boolean }> {
    const country = await this.driverCountry(admin, driverProfileId);
    if (input.currency !== country.currency) throw new AppError(ErrorCode.VALIDATION_FAILED, 'currency must be the country currency', { issues: [{ path: 'currency', message: 'Wrong currency' }] });
    const sign = input.type === 'PAYMENT' ? 1 : -1;
    const replayed = await this.db.transaction(async (tx) => {
      if (input.type === 'PAYOUT') {
        const acc = await this.ledger.account(tx, { type: 'DRIVER', driverProfileId }, input.currency, true);
        if (acc.balanceMinor < input.amountMinor) throw new AppError(ErrorCode.INSUFFICIENT_BALANCE);
      }
      const r = await this.ledger.post(tx, {
        type: input.type === 'PAYMENT' ? 'DRIVER_PAYMENT' : 'DRIVER_PAYOUT',
        currency: input.currency,
        idempotencyKey: `admin:${input.idempotencyKey}`,
        createdBy: { type: 'ADMIN', id: admin.adminId },
        memo: input.reference,
        lines: [
          { owner: { type: 'DRIVER', driverProfileId }, amountMinor: sign * input.amountMinor, kind: input.type === 'PAYMENT' ? 'DRIVER_PAYMENT' : 'DRIVER_PAYOUT' },
          { owner: { type: 'PLATFORM', code: 'CASH_CLEARING' }, amountMinor: -sign * input.amountMinor, kind: input.type === 'PAYMENT' ? 'DRIVER_PAYMENT' : 'DRIVER_PAYOUT' },
        ],
      });
      if (!r.replayed) {
        await this.audit.record(
          { actorType: 'ADMIN', actorId: admin.adminId, action: `finance.driver_${input.type.toLowerCase()}`, entityType: 'DRIVER', entityId: driverProfileId, after: { amountMinor: input.amountMinor, currency: input.currency, reference: input.reference, journalId: r.journalId } },
          tx,
        );
      }
      return r.replayed;
    });
    return { balanceMinor: await this.ledger.balance({ type: 'DRIVER', driverProfileId }, input.currency), replayed };
  }

  /** A correction with a written reason, always against the ADJUSTMENTS account (audited). */
  async adjust(admin: AdminPrincipal, input: AdminAdjustmentInput): Promise<{ balanceMinor: number; replayed: boolean }> {
    let currency: string;
    let owner: { type: 'DRIVER'; driverProfileId: string } | { type: 'USER_CREDITS'; userId: string };
    if (input.target === 'DRIVER') {
      currency = (await this.driverCountry(admin, input.targetId)).currency;
      owner = { type: 'DRIVER', driverProfileId: input.targetId };
    } else {
      const [u] = await this.db.select({ countryId: users.homeCountryId }).from(users).where(eq(users.id, input.targetId));
      if (!u?.countryId || !this.countryVisible(admin, u.countryId)) throw new AppError(ErrorCode.NOT_FOUND);
      const country = await this.ledger.countryById(u.countryId);
      if (!country) throw new AppError(ErrorCode.NOT_FOUND);
      currency = country.currency;
      owner = { type: 'USER_CREDITS', userId: input.targetId };
    }
    if (input.currency !== currency) throw new AppError(ErrorCode.VALIDATION_FAILED, 'currency must be the country currency', { issues: [{ path: 'currency', message: 'Wrong currency' }] });
    try {
      const replayed = await this.db.transaction(async (tx) => {
        const r = await this.ledger.post(tx, {
          type: 'ADJUSTMENT',
          currency,
          idempotencyKey: `admin:${input.idempotencyKey}`,
          createdBy: { type: 'ADMIN', id: admin.adminId },
          memo: input.reason,
          lines: [
            { owner, amountMinor: input.amountMinor, kind: 'ADJUSTMENT' },
            { owner: { type: 'PLATFORM', code: 'ADJUSTMENTS' }, amountMinor: -input.amountMinor, kind: 'ADJUSTMENT' },
          ],
        });
        if (!r.replayed) {
          await this.audit.record(
            { actorType: 'ADMIN', actorId: admin.adminId, action: 'finance.adjustment', entityType: input.target, entityId: input.targetId, after: { amountMinor: input.amountMinor, currency, reason: input.reason, journalId: r.journalId } },
            tx,
          );
        }
        return r.replayed;
      });
      return { balanceMinor: await this.ledger.balance(owner, currency), replayed };
    } catch (e) {
      if (isCheckViolation(e, 'ledger_accounts_credits_non_negative_chk')) throw new AppError(ErrorCode.INSUFFICIENT_BALANCE);
      throw e;
    }
  }

  async changes(admin: AdminPrincipal, q: { status?: string; page: number }): Promise<AdminChangesResponse> {
    await this.wallet.expireStale();
    const pu = alias(users, 'pu');
    const du = alias(users, 'du');
    const conds: (SQL | undefined)[] = [this.countryCond(admin, cities.countryId), this.cityCond(admin, rides.cityId)];
    if (q.status) conds.push(eq(changeTransfers.status, q.status));
    const where = and(...conds);
    const [rows, [total]] = await Promise.all([
      this.db
        .select({ t: changeTransfers, minorUnit: currencies.minorUnit, pFirst: pu.firstName, pPhone: pu.phoneE164, dFirst: du.firstName, dLast: du.lastName, dPhone: du.phoneE164 })
        .from(changeTransfers)
        .innerJoin(rides, eq(rides.id, changeTransfers.rideId))
        .innerJoin(cities, eq(cities.id, rides.cityId))
        .innerJoin(currencies, eq(currencies.code, changeTransfers.currency))
        .innerJoin(pu, eq(pu.id, changeTransfers.passengerUserId))
        .innerJoin(driverProfiles, eq(driverProfiles.id, changeTransfers.driverProfileId))
        .innerJoin(du, eq(du.id, driverProfiles.userId))
        .where(where)
        // Disputed first: they need a person.
        .orderBy(sql`CASE ${changeTransfers.status} WHEN 'DISPUTED' THEN 0 WHEN 'EXPIRED' THEN 1 ELSE 2 END`, desc(changeTransfers.proposedAt))
        .limit(PAGE)
        .offset((q.page - 1) * PAGE),
      this.db
        .select({ n: count() })
        .from(changeTransfers)
        .innerJoin(rides, eq(rides.id, changeTransfers.rideId))
        .innerJoin(cities, eq(cities.id, rides.cityId))
        .where(where),
    ]);
    const items: AdminChangeItem[] = rows.map((r) => ({
      ...toChangeTransferDto(r.t, r.minorUnit, r.dFirst),
      passengerName: r.pFirst,
      passengerPhone: r.pPhone,
      driverName: [r.dFirst, r.dLast].filter(Boolean).join(' ') || '—',
      driverPhone: r.dPhone,
      resolutionNote: r.t.resolutionNote,
    }));
    return { items, total: total?.n ?? 0, page: q.page, pageSize: PAGE };
  }

  async resolveChange(admin: AdminPrincipal, id: string, input: AdminResolveChangeInput, now = new Date()): Promise<ChangeTransferDto> {
    const row = await this.db.transaction(async (tx) => {
      const [t] = await tx
        .select({ t: changeTransfers, countryId: cities.countryId, cityId: rides.cityId })
        .from(changeTransfers)
        .innerJoin(rides, eq(rides.id, changeTransfers.rideId))
        .innerJoin(cities, eq(cities.id, rides.cityId))
        .where(eq(changeTransfers.id, id))
        .for('update', { of: changeTransfers });
      if (!t || !this.countryVisible(admin, t.countryId) || !this.cityVisible(admin, t.cityId)) throw new AppError(ErrorCode.NOT_FOUND);
      const status = t.t.status === 'PROPOSED' && t.t.expiresAt <= now ? 'EXPIRED' : t.t.status;
      if (status !== 'DISPUTED' && status !== 'EXPIRED') throw new AppError(ErrorCode.CHANGE_ALREADY_RESOLVED);
      let journalId: string | null = null;
      if (input.decision === 'CONFIRM') journalId = (await this.wallet.postChange(tx, t.t, { type: 'ADMIN', id: admin.adminId })).journalId;
      const [updated] = await tx
        .update(changeTransfers)
        .set({ status: input.decision === 'CONFIRM' ? 'CONFIRMED' : 'REJECTED', journalId, resolvedAt: now, resolvedByAdminId: admin.adminId, resolutionNote: input.note })
        .where(eq(changeTransfers.id, id))
        .returning();
      await this.audit.record(
        { actorType: 'ADMIN', actorId: admin.adminId, action: `finance.change_${input.decision.toLowerCase()}`, entityType: 'CHANGE_TRANSFER', entityId: id, before: { status }, after: { status: updated!.status, note: input.note } },
        tx,
      );
      return updated!;
    });
    return this.wallet.resolved(row, now);
  }

  /** Proves the books: balances sum to zero per currency and every cached balance matches its entries. */
  async reconciliation(admin: AdminPrincipal): Promise<ReconciliationReport> {
    await this.wallet.expireStale();
    const scope = scopeOf(admin);
    let currencyFilter: string[] | null = null;
    if (scope.countries) {
      if (scope.countries.length === 0) currencyFilter = [];
      else {
        const cs = await this.db.selectDistinct({ c: countries.defaultCurrency }).from(countries).where(inArray(countries.id, scope.countries));
        currencyFilter = cs.map((c) => c.c);
      }
    }
    const inCur = (col: typeof ledgerAccounts.currency) => (currencyFilter ? (currencyFilter.length ? inArray(col, currencyFilter) : sql`false`) : undefined);
    const totals = await this.db
      .select({
        currency: ledgerAccounts.currency,
        minorUnit: currencies.minorUnit,
        sum: sql<string>`coalesce(sum(${ledgerAccounts.balanceMinor}), 0)`,
        credits: sql<string>`coalesce(sum(${ledgerAccounts.balanceMinor}) FILTER (WHERE ${ledgerAccounts.ownerType} = 'USER_CREDITS'), 0)`,
        owed: sql<string>`coalesce(sum(${ledgerAccounts.balanceMinor}) FILTER (WHERE ${ledgerAccounts.ownerType} = 'DRIVER' AND ${ledgerAccounts.balanceMinor} > 0), 0)`,
        owing: sql<string>`coalesce(sum(${ledgerAccounts.balanceMinor}) FILTER (WHERE ${ledgerAccounts.ownerType} = 'DRIVER' AND ${ledgerAccounts.balanceMinor} < 0), 0)`,
        revenue: sql<string>`coalesce(sum(${ledgerAccounts.balanceMinor}) FILTER (WHERE ${ledgerAccounts.platformCode} = 'COMMISSION_REVENUE'), 0)`,
        tax: sql<string>`coalesce(sum(${ledgerAccounts.balanceMinor}) FILTER (WHERE ${ledgerAccounts.platformCode} = 'TAX_PAYABLE'), 0)`,
        promos: sql<string>`coalesce(sum(${ledgerAccounts.balanceMinor}) FILTER (WHERE ${ledgerAccounts.platformCode} = 'PROMOTIONS'), 0)`,
      })
      .from(ledgerAccounts)
      .innerJoin(currencies, eq(currencies.code, ledgerAccounts.currency))
      .where(inCur(ledgerAccounts.currency))
      .groupBy(ledgerAccounts.currency, currencies.minorUnit)
      .orderBy(ledgerAccounts.currency);
    const drift = await this.db
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .leftJoin(ledgerEntries, eq(ledgerEntries.accountId, ledgerAccounts.id))
      .where(inCur(ledgerAccounts.currency))
      .groupBy(ledgerAccounts.id, ledgerAccounts.balanceMinor)
      .having(sql`${ledgerAccounts.balanceMinor} <> coalesce(sum(${ledgerEntries.amountMinor}), 0)`)
      .limit(100);
    const unbalanced = await this.db
      .select({ id: ledgerJournals.id })
      .from(ledgerJournals)
      .leftJoin(ledgerEntries, eq(ledgerEntries.journalId, ledgerJournals.id))
      .where(inCur(ledgerJournals.currency as unknown as typeof ledgerAccounts.currency))
      .groupBy(ledgerJournals.id)
      .having(sql`coalesce(sum(${ledgerEntries.amountMinor}), 0) <> 0`)
      .limit(100);
    const [pend] = await this.db
      .select({
        pending: sql<number>`count(*) FILTER (WHERE ${changeTransfers.status} = 'PROPOSED')::int`,
        disputed: sql<number>`count(*) FILTER (WHERE ${changeTransfers.status} IN ('DISPUTED','EXPIRED'))::int`,
      })
      .from(changeTransfers)
      .where(currencyFilter ? (currencyFilter.length ? inArray(changeTransfers.currency, currencyFilter) : sql`false`) : undefined);
    const list = totals.map((t) => ({
      currency: t.currency,
      currencyMinorUnit: t.minorUnit,
      sumOfBalancesMinor: Number(t.sum),
      passengerCreditsMinor: Number(t.credits),
      driversOwedMinor: Number(t.owed),
      driversOwingMinor: Number(t.owing),
      commissionRevenueMinor: Number(t.revenue),
      taxPayableMinor: Number(t.tax),
      // The promotions account goes negative as the company pays for discounts.
      promotionsCostMinor: -Number(t.promos),
    }));
    return {
      generatedAt: new Date().toISOString(),
      ok: list.every((c) => c.sumOfBalancesMinor === 0) && drift.length === 0 && unbalanced.length === 0,
      currencies: list,
      driftedAccountIds: drift.map((d) => d.id),
      unbalancedJournalIds: unbalanced.map((u) => u.id),
      pendingChanges: pend?.pending ?? 0,
      disputedChanges: pend?.disputed ?? 0,
    };
  }

  async countrySettings(admin: AdminPrincipal): Promise<AdminCountryWalletSettings[]> {
    const rows = await this.db
      .select({ c: countries, minorUnit: currencies.minorUnit })
      .from(countries)
      .innerJoin(currencies, eq(currencies.code, countries.defaultCurrency))
      .where(this.countryCond(admin, countries.id))
      .orderBy(countries.iso2);
    return rows.map((r) => toSettings(r.c, r.minorUnit));
  }

  /** Credits stay off until the operator has legal sign-off for that country. */
  async updateCountry(admin: AdminPrincipal, countryId: string, input: AdminCountryWalletInput): Promise<AdminCountryWalletSettings> {
    if (!this.countryVisible(admin, countryId)) throw new AppError(ErrorCode.NOT_FOUND);
    const updated = await this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(countries).where(eq(countries.id, countryId)).for('update');
      if (!before) throw new AppError(ErrorCode.NOT_FOUND);
      const [after] = await tx
        .update(countries)
        .set({ creditsEnabled: input.creditsEnabled, maxChangeCreditMinor: input.maxChangeCreditMinor, driverDebtLimitMinor: input.driverDebtLimitMinor })
        .where(eq(countries.id, countryId))
        .returning();
      await this.audit.record(
        {
          actorType: 'ADMIN',
          actorId: admin.adminId,
          action: 'finance.country_wallet_updated',
          entityType: 'COUNTRY',
          entityId: countryId,
          before: { creditsEnabled: before.creditsEnabled, maxChangeCreditMinor: before.maxChangeCreditMinor, driverDebtLimitMinor: before.driverDebtLimitMinor },
          after: input,
        },
        tx,
      );
      return after!;
    });
    const [c] = await this.db.select({ minorUnit: currencies.minorUnit }).from(currencies).where(eq(currencies.code, updated.defaultCurrency));
    return toSettings(updated, c?.minorUnit ?? 2);
  }

  /* ---------------- scope helpers ---------------- */

  private async driverCountry(admin: AdminPrincipal, driverProfileId: string) {
    const [d] = await this.db
      .select({ cityId: driverProfiles.cityId, countryId: cities.countryId })
      .from(driverProfiles)
      .innerJoin(cities, eq(cities.id, driverProfiles.cityId))
      .where(eq(driverProfiles.id, driverProfileId));
    if (!d || !this.countryVisible(admin, d.countryId) || !this.cityVisible(admin, d.cityId!)) throw new AppError(ErrorCode.NOT_FOUND);
    const country = await this.ledger.countryById(d.countryId);
    if (!country) throw new AppError(ErrorCode.NOT_FOUND);
    return country;
  }

  private countryVisible(admin: AdminPrincipal, countryId: string): boolean {
    const s = scopeOf(admin);
    return !s.countries || s.countries.includes(countryId);
  }

  private cityVisible(admin: AdminPrincipal, cityId: string): boolean {
    const s = scopeOf(admin);
    return !s.cities || s.cities.includes(cityId);
  }

  private countryCond(admin: AdminPrincipal, col: typeof cities.countryId | typeof countries.id): SQL | undefined {
    const s = scopeOf(admin);
    if (!s.countries) return undefined;
    return s.countries.length ? inArray(col, s.countries) : sql`false`;
  }

  private cityCond(admin: AdminPrincipal, col: typeof driverProfiles.cityId | typeof rides.cityId): SQL | undefined {
    const s = scopeOf(admin);
    return s.cities ? inArray(col, s.cities) : undefined;
  }
}

function toSettings(c: typeof countries.$inferSelect, minorUnit: number): AdminCountryWalletSettings {
  return {
    countryId: c.id,
    iso2: c.iso2,
    name: c.name,
    currency: c.defaultCurrency,
    currencyMinorUnit: minorUnit,
    creditsEnabled: c.creditsEnabled,
    maxChangeCreditMinor: c.maxChangeCreditMinor,
    driverDebtLimitMinor: c.driverDebtLimitMinor,
    platformCommissionBps: c.platformCommissionBps,
  };
}
