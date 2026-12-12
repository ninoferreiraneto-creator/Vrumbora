import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  ErrorCode,
  type AdminPromoDto,
  type AdminPromoInput,
  type PromoPreviewDto,
} from '@vrumbora/contracts';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { AdminPrincipal } from '../../common/auth/auth-context.js';
import { AppError } from '../../common/errors/app-error.js';
import { isUniqueViolation } from '../../common/errors/pg-errors.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { DB, type Database, type DbOrTx } from '../../infrastructure/database/database.module.js';
import {
  cities,
  countries,
  currencies,
  fareQuotes,
  promoCodes,
  promoRedemptions,
  rides,
  users,
} from '../../infrastructure/database/schema/index.js';
import { AuditService, scopeOf } from '../admin/index.js';
import { promoDiscount } from './promo-math.js';

type PromoRow = typeof promoCodes.$inferSelect;

/**
 * Platform-funded promotion codes. A code is reserved when the ride is requested (so a
 * limited promotion cannot be over-used), applied when the ride completes, and released
 * if the ride never happens.
 */
@Injectable()
export class PromotionsService implements OnModuleInit {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly events: DomainEventBus,
    private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    this.events.subscribe('ride.status_changed', async ({ rideId, status }) => {
      if (status === 'CANCELLED' || status === 'NO_DRIVERS_FOUND') await this.release(rideId);
    });
  }

  /* ---------------- passenger ---------------- */

  async preview(userId: string, code: string, quoteId?: string, now = new Date()): Promise<PromoPreviewDto> {
    let countryId: string | null = null;
    let fare: number | null = null;
    if (quoteId) {
      const [q] = await this.db
        .select({ countryId: cities.countryId, fare: fareQuotes.suggestedFareMinor, userId: fareQuotes.passengerUserId })
        .from(fareQuotes)
        .innerJoin(cities, eq(cities.id, fareQuotes.cityId))
        .where(eq(fareQuotes.id, quoteId));
      if (!q || q.userId !== userId) throw new AppError(ErrorCode.NOT_FOUND);
      countryId = q.countryId;
      fare = q.fare;
    } else {
      const [u] = await this.db.select({ c: users.homeCountryId }).from(users).where(eq(users.id, userId));
      countryId = u?.c ?? null;
    }
    if (!countryId) throw new AppError(ErrorCode.PROMO_INVALID);
    const [row] = await this.db
      .select({ p: promoCodes, currency: countries.defaultCurrency, minorUnit: currencies.minorUnit })
      .from(promoCodes)
      .innerJoin(countries, eq(countries.id, promoCodes.countryId))
      .innerJoin(currencies, eq(currencies.code, countries.defaultCurrency))
      .where(and(eq(promoCodes.countryId, countryId), eq(promoCodes.code, code)));
    if (!row) throw new AppError(ErrorCode.PROMO_INVALID);
    await this.assertUsable(this.db, row.p, userId, now);
    if (fare !== null && row.p.minFareMinor !== null && fare < row.p.minFareMinor) {
      throw new AppError(ErrorCode.PROMO_NOT_ELIGIBLE, undefined, { minFare: row.p.minFareMinor });
    }
    return {
      code: row.p.code,
      description: row.p.description,
      kind: row.p.kind as 'PERCENT' | 'FIXED',
      value: row.p.value,
      maxDiscountMinor: row.p.maxDiscountMinor,
      minFareMinor: row.p.minFareMinor,
      currency: row.currency,
      currencyMinorUnit: row.minorUnit,
      endsAt: row.p.endsAt.toISOString(),
      estimatedDiscountMinor: fare === null ? null : promoDiscount(fare, toTerms(row.p)),
    };
  }

  /** Inside the ride-creation transaction: holds one use of the code for this ride. */
  async reserve(tx: DbOrTx, input: { userId: string; rideId: string; countryId: string; code: string; offerMinor: number }, now = new Date()): Promise<void> {
    const [p] = await tx
      .select()
      .from(promoCodes)
      .where(and(eq(promoCodes.countryId, input.countryId), eq(promoCodes.code, input.code)))
      .for('update');
    if (!p) throw new AppError(ErrorCode.PROMO_INVALID);
    await this.assertUsable(tx, p, input.userId, now);
    if (p.minFareMinor !== null && input.offerMinor < p.minFareMinor) throw new AppError(ErrorCode.PROMO_NOT_ELIGIBLE, undefined, { minFare: p.minFareMinor });
    await tx.insert(promoRedemptions).values({ promoCodeId: p.id, userId: input.userId, rideId: input.rideId, createdAt: now });
    await tx.update(promoCodes).set({ redemptionCount: sql`${promoCodes.redemptionCount} + 1` }).where(eq(promoCodes.id, p.id));
  }

  /** Inside the completion transaction: the discount on the agreed fare (0 if none or no longer eligible). */
  async applyForRide(tx: DbOrTx, rideId: string, fareMinor: number, now = new Date()): Promise<number> {
    const [r] = await tx
      .select({ r: promoRedemptions, p: promoCodes })
      .from(promoRedemptions)
      .innerJoin(promoCodes, eq(promoCodes.id, promoRedemptions.promoCodeId))
      .where(and(eq(promoRedemptions.rideId, rideId), eq(promoRedemptions.status, 'RESERVED')))
      .for('update', { of: promoRedemptions });
    if (!r) return 0;
    const discount = promoDiscount(fareMinor, toTerms(r.p));
    if (discount === 0) {
      await this.releaseRow(tx, r.r.id, r.p.id, now);
      return 0;
    }
    await tx.update(promoRedemptions).set({ status: 'APPLIED', discountMinor: discount, resolvedAt: now }).where(eq(promoRedemptions.id, r.r.id));
    return discount;
  }

  async release(rideId: string, now = new Date()): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [r] = await tx
        .select()
        .from(promoRedemptions)
        .where(and(eq(promoRedemptions.rideId, rideId), eq(promoRedemptions.status, 'RESERVED')))
        .for('update');
      if (r) await this.releaseRow(tx, r.id, r.promoCodeId, now);
    });
  }

  async forRide(rideId: string): Promise<{ code: string; discountMinor: number | null; status: 'RESERVED' | 'APPLIED' | 'RELEASED' } | null> {
    const [r] = await this.db
      .select({ code: promoCodes.code, discountMinor: promoRedemptions.discountMinor, status: promoRedemptions.status })
      .from(promoRedemptions)
      .innerJoin(promoCodes, eq(promoCodes.id, promoRedemptions.promoCodeId))
      .where(eq(promoRedemptions.rideId, rideId));
    return r ? { ...r, status: r.status as 'RESERVED' | 'APPLIED' | 'RELEASED' } : null;
  }

  private async releaseRow(tx: DbOrTx, redemptionId: string, promoId: string, now: Date) {
    await tx.update(promoRedemptions).set({ status: 'RELEASED', resolvedAt: now }).where(eq(promoRedemptions.id, redemptionId));
    await tx.update(promoCodes).set({ redemptionCount: sql`${promoCodes.redemptionCount} - 1` }).where(eq(promoCodes.id, promoId));
  }

  private async assertUsable(tx: DbOrTx, p: PromoRow, userId: string, now: Date) {
    if (!p.active) throw new AppError(ErrorCode.PROMO_INVALID);
    if (now < p.startsAt || now >= p.endsAt) throw new AppError(ErrorCode.PROMO_EXPIRED);
    if (p.maxRedemptions !== null && p.redemptionCount >= p.maxRedemptions) throw new AppError(ErrorCode.PROMO_EXHAUSTED);
    const [used] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(promoRedemptions)
      .where(and(eq(promoRedemptions.promoCodeId, p.id), eq(promoRedemptions.userId, userId), inArray(promoRedemptions.status, ['RESERVED', 'APPLIED'])));
    if ((used?.n ?? 0) >= p.perUserLimit) throw new AppError(ErrorCode.PROMO_ALREADY_USED);
    if (p.firstRideOnly) {
      const [done] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(rides)
        .where(and(eq(rides.passengerUserId, userId), eq(rides.status, 'COMPLETED')));
      if ((done?.n ?? 0) > 0) throw new AppError(ErrorCode.PROMO_NOT_ELIGIBLE);
    }
  }

  /* ---------------- admin ---------------- */

  async list(admin: AdminPrincipal): Promise<AdminPromoDto[]> {
    const rows = await this.db
      .select({
        p: promoCodes,
        iso2: countries.iso2,
        currency: countries.defaultCurrency,
        minorUnit: currencies.minorUnit,
        applied: sql<number>`(SELECT count(*)::int FROM promo_redemptions r WHERE r.promo_code_id = ${promoCodes.id} AND r.status = 'APPLIED')`,
        total: sql<string>`(SELECT coalesce(sum(r.discount_minor), 0) FROM promo_redemptions r WHERE r.promo_code_id = ${promoCodes.id} AND r.status = 'APPLIED')`,
      })
      .from(promoCodes)
      .innerJoin(countries, eq(countries.id, promoCodes.countryId))
      .innerJoin(currencies, eq(currencies.code, countries.defaultCurrency))
      .where(this.scope(admin))
      .orderBy(desc(promoCodes.createdAt))
      .limit(200);
    return rows.map((r) => toAdminDto(r.p, r.iso2, r.currency, r.minorUnit, r.applied, Number(r.total)));
  }

  async create(admin: AdminPrincipal, input: AdminPromoInput): Promise<AdminPromoDto> {
    if (!this.visible(admin, input.countryId)) throw new AppError(ErrorCode.NOT_FOUND);
    try {
      const id = await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(promoCodes)
          .values({
            countryId: input.countryId,
            code: input.code,
            description: input.description ?? null,
            kind: input.kind,
            value: input.value,
            maxDiscountMinor: input.maxDiscountMinor,
            minFareMinor: input.minFareMinor,
            startsAt: new Date(input.startsAt),
            endsAt: new Date(input.endsAt),
            maxRedemptions: input.maxRedemptions,
            perUserLimit: input.perUserLimit,
            firstRideOnly: input.firstRideOnly,
            createdByAdminId: admin.adminId,
          })
          .returning({ id: promoCodes.id });
        await this.audit.record({ actorType: 'ADMIN', actorId: admin.adminId, action: 'promo.created', entityType: 'PROMO_CODE', entityId: row!.id, after: input }, tx);
        return row!.id;
      });
      return this.one(admin, id);
    } catch (e) {
      if (isUniqueViolation(e, 'promo_codes_country_code_uq')) throw new AppError(ErrorCode.PROMO_CODE_TAKEN);
      throw e;
    }
  }

  async setActive(admin: AdminPrincipal, id: string, active: boolean): Promise<AdminPromoDto> {
    const [p] = await this.db.select().from(promoCodes).where(eq(promoCodes.id, id));
    if (!p || !this.visible(admin, p.countryId)) throw new AppError(ErrorCode.NOT_FOUND);
    await this.db.transaction(async (tx) => {
      await tx.update(promoCodes).set({ active }).where(eq(promoCodes.id, id));
      await this.audit.record({ actorType: 'ADMIN', actorId: admin.adminId, action: active ? 'promo.activated' : 'promo.paused', entityType: 'PROMO_CODE', entityId: id }, tx);
    });
    return this.one(admin, id);
  }

  private async one(admin: AdminPrincipal, id: string): Promise<AdminPromoDto> {
    const found = (await this.list(admin)).find((p) => p.id === id);
    if (!found) throw new AppError(ErrorCode.NOT_FOUND);
    return found;
  }

  private scope(admin: AdminPrincipal): SQL | undefined {
    const s = scopeOf(admin);
    if (!s.countries) return undefined;
    return s.countries.length ? inArray(promoCodes.countryId, s.countries) : sql`false`;
  }

  private visible(admin: AdminPrincipal, countryId: string): boolean {
    const s = scopeOf(admin);
    return !s.countries || s.countries.includes(countryId);
  }
}

function toTerms(p: PromoRow) {
  return { kind: p.kind as 'PERCENT' | 'FIXED', value: p.value, maxDiscountMinor: p.maxDiscountMinor, minFareMinor: p.minFareMinor };
}

function toAdminDto(p: PromoRow, iso2: string, currency: string, minorUnit: number, applied: number, total: number): AdminPromoDto {
  return {
    id: p.id,
    countryId: p.countryId,
    countryIso2: iso2,
    currency,
    currencyMinorUnit: minorUnit,
    code: p.code,
    description: p.description,
    kind: p.kind as 'PERCENT' | 'FIXED',
    value: p.value,
    maxDiscountMinor: p.maxDiscountMinor,
    minFareMinor: p.minFareMinor,
    startsAt: p.startsAt.toISOString(),
    endsAt: p.endsAt.toISOString(),
    maxRedemptions: p.maxRedemptions,
    perUserLimit: p.perUserLimit,
    firstRideOnly: p.firstRideOnly,
    active: p.active,
    redemptionCount: p.redemptionCount,
    appliedCount: applied,
    totalDiscountMinor: total,
  };
}
