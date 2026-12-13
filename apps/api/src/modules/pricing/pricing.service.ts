import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type CreatePricingRule,
  type FareQuoteDto,
  type FareQuoteRequest,
  type FareQuoteResponse,
  type PricedCategoryDto,
  type PricingRuleDto,
  type PricingRuleInput,
  type PricingRuleStatus,
  type SimulateFareInput,
  type SimulateFareResult,
} from '@vrumbora/contracts';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { AdminPrincipal } from '../../common/auth/auth-context.js';
import { AppError } from '../../common/errors/app-error.js';
import { DB, type Database, type DbOrTx } from '../../infrastructure/database/database.module.js';
import {
  cities,
  cityPricingRules,
  cityVehicleCategories,
  countries,
  currencies,
  fareQuotes,
  vehicleCategories,
} from '../../infrastructure/database/schema/index.js';
import { haversineM, RoutingService } from '../../infrastructure/routing/routing.js';
import { AuditService, inScope, scopeOf } from '../admin/index.js';
import { ConfigFacade } from '../config/index.js';
import { computeFare, localTimeIn, type FareRule } from './fare.js';

const QUOTE_TTL_MS = 5 * 60 * 1000;
const MIN_TRIP_M = 150;
/** Longest trip a single quote may cover (road distance). */
const MAX_TRIP_M = 200_000;

export type PricingRuleRow = typeof cityPricingRules.$inferSelect;
export type FareQuoteRow = typeof fareQuotes.$inferSelect;

export const point = (p: { lat: number; lng: number }) => `SRID=4326;POINT(${p.lng} ${p.lat})`;

@Injectable()
export class PricingService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly routing: RoutingService,
    private readonly config: ConfigFacade,
    private readonly audit: AuditService,
  ) {}

  // ---- Passenger quotes ------------------------------------------------------------------

  async quote(userId: string, input: FareQuoteRequest, now = new Date()): Promise<FareQuoteResponse> {
    const served = await this.config.bootstrap(input.pickup.lat, input.pickup.lng);
    if (!served.served || !served.city || !served.country) throw new AppError(ErrorCode.LOCATION_NOT_SERVED);
    if (haversineM(input.pickup, input.dropoff) < MIN_TRIP_M) throw new AppError(ErrorCode.TRIP_TOO_SHORT);

    const city = served.city;
    const currency = served.country.defaultCurrency;
    const rules = await this.db
      .select({
        rule: cityPricingRules,
        code: vehicleCategories.code,
        name: vehicleCategories.name,
        seats: vehicleCategories.seats,
      })
      .from(cityPricingRules)
      .innerJoin(
        cityVehicleCategories,
        and(
          eq(cityVehicleCategories.cityId, cityPricingRules.cityId),
          eq(cityVehicleCategories.vehicleCategoryId, cityPricingRules.vehicleCategoryId),
        ),
      )
      .innerJoin(vehicleCategories, eq(vehicleCategories.id, cityPricingRules.vehicleCategoryId))
      .where(
        and(
          eq(cityPricingRules.cityId, city.id),
          eq(cityPricingRules.status, 'ACTIVE'),
          eq(cityPricingRules.currency, currency),
          eq(cityVehicleCategories.enabled, true),
          input.vehicleCategoryId ? eq(cityPricingRules.vehicleCategoryId, input.vehicleCategoryId) : undefined,
        ),
      )
      .orderBy(asc(cityVehicleCategories.sortOrder));
    if (rules.length === 0) throw new AppError(ErrorCode.NO_SERVICE_AVAILABLE);

    const route = await this.routing.route(input.pickup, input.dropoff);
    if (route.distanceM > MAX_TRIP_M) {
      throw new AppError(ErrorCode.TRIP_TOO_LONG, undefined, { maxKm: MAX_TRIP_M / 1000 });
    }

    const localTime = localTimeIn(city.timezone, now);
    const expiresAt = new Date(now.getTime() + QUOTE_TTL_MS);
    const rows = rules.map(({ rule }) => {
      const fare = computeFare(toFareRule(rule), route.distanceM, route.durationS, localTime);
      return {
        passengerUserId: userId,
        cityId: city.id,
        vehicleCategoryId: rule.vehicleCategoryId,
        pricingRuleId: rule.id,
        pickup: point(input.pickup),
        dropoff: point(input.dropoff),
        pickupAddress: input.pickup.address ?? null,
        dropoffAddress: input.dropoff.address ?? null,
        distanceM: route.distanceM,
        durationS: route.durationS,
        routePolyline: route.polyline,
        routeProvider: route.provider,
        currency,
        suggestedFareMinor: fare.suggestedMinor,
        minimumFloorFareMinor: fare.floorMinor,
        maximumOfferFareMinor: fare.maxMinor,
        breakdown: fare.breakdown,
        expiresAt,
      };
    });
    const inserted = await this.db.insert(fareQuotes).values(rows).returning({ id: fareQuotes.id });

    const quotes: FareQuoteDto[] = rules.map(({ rule, code, name, seats }, i) => ({
      quoteId: inserted[i]!.id,
      vehicleCategoryId: rule.vehicleCategoryId,
      categoryCode: code,
      categoryName: name,
      seats,
      suggestedMinor: rows[i]!.suggestedFareMinor,
      minimumFloorMinor: rows[i]!.minimumFloorFareMinor,
      maximumOfferMinor: rows[i]!.maximumOfferFareMinor,
      roundingIncrementMinor: rule.roundingIncrementMinor,
      breakdown: rows[i]!.breakdown,
      expiresAt: expiresAt.toISOString(),
    }));
    return {
      cityId: city.id,
      currency,
      currencyMinorUnit: served.country.currencyMinorUnit,
      distanceM: route.distanceM,
      durationS: route.durationS,
      routePolyline: route.polyline,
      quotes,
    };
  }

  async getQuote(quoteId: string, tx: DbOrTx = this.db): Promise<FareQuoteRow | null> {
    const [q] = await tx.select().from(fareQuotes).where(eq(fareQuotes.id, quoteId)).limit(1);
    return q ?? null;
  }

  async getRule(ruleId: string, tx: DbOrTx = this.db): Promise<PricingRuleRow | null> {
    const [r] = await tx.select().from(cityPricingRules).where(eq(cityPricingRules.id, ruleId)).limit(1);
    return r ?? null;
  }

  /** Expired quotes that never became a ride are useless after a day. */
  async purgeExpiredQuotes(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const res = await this.db.execute(sql`
      DELETE FROM ${fareQuotes} q
       WHERE q.expires_at < ${cutoff}::timestamptz
         AND NOT EXISTS (SELECT 1 FROM rides r WHERE r.fare_quote_id = q.id)`);
    return res.count ?? 0;
  }

  // ---- Admin: rules ----------------------------------------------------------------------

  async listRules(admin: AdminPrincipal, cityId: string): Promise<PricingRuleDto[]> {
    await this.cityInScope(admin, cityId);
    const rows = await this.ruleSelect()
      .where(eq(cityPricingRules.cityId, cityId))
      .orderBy(asc(vehicleCategories.code), desc(cityPricingRules.version));
    return rows.map(toRuleDto);
  }

  /** Categories offered in a city (a price list can be created for each of them). */
  async listCategories(admin: AdminPrincipal, cityId: string): Promise<PricedCategoryDto[]> {
    await this.cityInScope(admin, cityId);
    return this.db
      .select({
        vehicleCategoryId: cityVehicleCategories.vehicleCategoryId,
        code: vehicleCategories.code,
        name: vehicleCategories.name,
        enabled: cityVehicleCategories.enabled,
      })
      .from(cityVehicleCategories)
      .innerJoin(vehicleCategories, eq(vehicleCategories.id, cityVehicleCategories.vehicleCategoryId))
      .where(eq(cityVehicleCategories.cityId, cityId))
      .orderBy(asc(cityVehicleCategories.sortOrder));
  }

  async createDraft(admin: AdminPrincipal, input: CreatePricingRule): Promise<PricingRuleDto> {
    const city = await this.cityInScope(admin, input.cityId);
    const [offered] = await this.db
      .select({ id: cityVehicleCategories.id })
      .from(cityVehicleCategories)
      .where(and(eq(cityVehicleCategories.cityId, input.cityId), eq(cityVehicleCategories.vehicleCategoryId, input.vehicleCategoryId)))
      .limit(1);
    if (!offered) throw new AppError(ErrorCode.VEHICLE_CATEGORY_NOT_AVAILABLE);

    const id = await this.db.transaction(async (tx) => {
      // Serialize version numbers per city+category.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`pricing:${input.cityId}:${input.vehicleCategoryId}`}))`);
      const [last] = await tx
        .select({ v: sql<number>`coalesce(max(${cityPricingRules.version}), 0)` })
        .from(cityPricingRules)
        .where(and(eq(cityPricingRules.cityId, input.cityId), eq(cityPricingRules.vehicleCategoryId, input.vehicleCategoryId)));
      const [row] = await tx
        .insert(cityPricingRules)
        .values({
          ...ruleColumns(input.rule),
          cityId: input.cityId,
          vehicleCategoryId: input.vehicleCategoryId,
          version: Number(last?.v ?? 0) + 1,
          currency: city.currency,
          status: 'DRAFT',
          createdByAdminId: admin.adminId,
        })
        .returning({ id: cityPricingRules.id });
      await this.audit.record(
        { actorType: 'ADMIN', actorId: admin.adminId, action: 'pricing_rule.create', entityType: 'city_pricing_rule', entityId: row!.id, after: input },
        tx,
      );
      return row!.id;
    });
    return this.ruleDto(id);
  }

  async updateDraft(admin: AdminPrincipal, id: string, rule: PricingRuleInput): Promise<PricingRuleDto> {
    const existing = await this.ruleInScope(admin, id);
    if (existing.status !== 'DRAFT') throw new AppError(ErrorCode.PRICING_RULE_NOT_EDITABLE);
    await this.db.transaction(async (tx) => {
      const res = await tx
        .update(cityPricingRules)
        .set(ruleColumns(rule))
        .where(and(eq(cityPricingRules.id, id), eq(cityPricingRules.status, 'DRAFT')))
        .returning({ id: cityPricingRules.id });
      if (res.length === 0) throw new AppError(ErrorCode.PRICING_RULE_NOT_EDITABLE);
      await this.audit.record(
        { actorType: 'ADMIN', actorId: admin.adminId, action: 'pricing_rule.update', entityType: 'city_pricing_rule', entityId: id, before: existing, after: rule },
        tx,
      );
    });
    return this.ruleDto(id);
  }

  async deleteDraft(admin: AdminPrincipal, id: string): Promise<void> {
    const existing = await this.ruleInScope(admin, id);
    if (existing.status !== 'DRAFT') throw new AppError(ErrorCode.PRICING_RULE_NOT_EDITABLE);
    await this.db.transaction(async (tx) => {
      await tx.delete(cityPricingRules).where(and(eq(cityPricingRules.id, id), eq(cityPricingRules.status, 'DRAFT')));
      await this.audit.record(
        { actorType: 'ADMIN', actorId: admin.adminId, action: 'pricing_rule.delete', entityType: 'city_pricing_rule', entityId: id, before: existing },
        tx,
      );
    });
  }

  /** Puts a draft live and retires the rule it replaces, atomically. */
  async activate(admin: AdminPrincipal, id: string, now = new Date()): Promise<PricingRuleDto> {
    const draft = await this.ruleInScope(admin, id);
    if (draft.status !== 'DRAFT') throw new AppError(ErrorCode.PRICING_RULE_NOT_EDITABLE);
    validateRule(draft);

    await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`pricing:${draft.cityId}:${draft.vehicleCategoryId}`}))`);
      const retired = await tx
        .update(cityPricingRules)
        .set({ status: 'RETIRED', retiredAt: now })
        .where(
          and(
            eq(cityPricingRules.cityId, draft.cityId),
            eq(cityPricingRules.vehicleCategoryId, draft.vehicleCategoryId),
            eq(cityPricingRules.status, 'ACTIVE'),
          ),
        )
        .returning({ id: cityPricingRules.id, version: cityPricingRules.version });
      const res = await tx
        .update(cityPricingRules)
        .set({ status: 'ACTIVE', activatedAt: now })
        .where(and(eq(cityPricingRules.id, id), eq(cityPricingRules.status, 'DRAFT')))
        .returning({ id: cityPricingRules.id });
      if (res.length === 0) throw new AppError(ErrorCode.PRICING_RULE_NOT_EDITABLE);
      await this.audit.record(
        {
          actorType: 'ADMIN',
          actorId: admin.adminId,
          action: 'pricing_rule.activate',
          entityType: 'city_pricing_rule',
          entityId: id,
          metadata: { version: draft.version, replaced: retired[0] ?? null },
        },
        tx,
      );
    });
    return this.ruleDto(id);
  }

  simulate(input: SimulateFareInput): SimulateFareResult {
    const fare = computeFare(
      { ...input.rule, currency: input.currency },
      Math.round(input.distanceKm * 1000),
      Math.round(input.durationMin * 60),
      input.localTime,
    );
    return { suggestedMinor: fare.suggestedMinor, minimumFloorMinor: fare.floorMinor, maximumOfferMinor: fare.maxMinor, breakdown: fare.breakdown };
  }

  // ---- helpers ---------------------------------------------------------------------------

  private ruleSelect() {
    return this.db
      .select({ rule: cityPricingRules, code: vehicleCategories.code, minorUnit: currencies.minorUnit })
      .from(cityPricingRules)
      .innerJoin(vehicleCategories, eq(vehicleCategories.id, cityPricingRules.vehicleCategoryId))
      .innerJoin(currencies, eq(currencies.code, cityPricingRules.currency));
  }

  private async ruleDto(id: string): Promise<PricingRuleDto> {
    const [row] = await this.ruleSelect().where(eq(cityPricingRules.id, id)).limit(1);
    if (!row) throw new AppError(ErrorCode.NOT_FOUND);
    return toRuleDto(row);
  }

  private async cityInScope(admin: AdminPrincipal, cityId: string): Promise<{ countryId: string; currency: string }> {
    const [city] = await this.db
      .select({ countryId: cities.countryId, currency: countries.defaultCurrency })
      .from(cities)
      .innerJoin(countries, eq(countries.id, cities.countryId))
      .where(eq(cities.id, cityId))
      .limit(1);
    if (!city) throw new AppError(ErrorCode.NOT_FOUND);
    if (!inScope(scopeOf(admin), city.countryId, cityId)) throw new AppError(ErrorCode.ADMIN_SCOPE_DENIED);
    return city;
  }

  private async ruleInScope(admin: AdminPrincipal, id: string): Promise<PricingRuleRow> {
    const rule = await this.getRule(id);
    if (!rule) throw new AppError(ErrorCode.NOT_FOUND);
    await this.cityInScope(admin, rule.cityId);
    return rule;
  }
}

export function toFareRule(r: PricingRuleRow): FareRule {
  return {
    currency: r.currency,
    baseFareMinor: r.baseFareMinor,
    perKmMinor: r.perKmMinor,
    perMinuteMinor: r.perMinuteMinor,
    bookingFeeMinor: r.bookingFeeMinor,
    minimumFareMinor: r.minimumFareMinor,
    floorRatioBps: r.floorRatioBps,
    regulatoryFloorMinor: r.regulatoryFloorMinor,
    maxOfferRatioBps: r.maxOfferRatioBps,
    roundingIncrementMinor: r.roundingIncrementMinor,
    timeMultipliers: r.timeMultipliers,
  };
}

function ruleColumns(r: PricingRuleInput) {
  return {
    baseFareMinor: r.baseFareMinor,
    perKmMinor: r.perKmMinor,
    perMinuteMinor: r.perMinuteMinor,
    bookingFeeMinor: r.bookingFeeMinor,
    minimumFareMinor: r.minimumFareMinor,
    floorRatioBps: r.floorRatioBps,
    regulatoryFloorMinor: r.regulatoryFloorMinor,
    maxOfferRatioBps: r.maxOfferRatioBps,
    roundingIncrementMinor: r.roundingIncrementMinor,
    timeMultipliers: r.timeMultipliers,
    dispatchRadiiM: r.dispatchRadiiM,
    ringTimeoutSec: r.ringTimeoutSec,
    maxCandidatesPerRing: r.maxCandidatesPerRing,
    maxCounterOffersPerDriver: r.maxCounterOffersPerDriver,
    counterOfferTtlSec: r.counterOfferTtlSec,
    favoritePriorityWindowSec: r.favoritePriorityWindowSec,
    favoriteMaxPickupM: r.favoriteMaxPickupM,
    notes: r.notes ?? null,
  };
}

/**
 * Last check before a rule goes live: price a grid of realistic trips at every hour and
 * make sure the formula behaves (no overflow, bounds hold, offers can be made in steps).
 */
export function validateRule(r: PricingRuleRow): void {
  const rule = toFareRule(r);
  if (rule.roundingIncrementMinor > rule.minimumFareMinor) {
    throw new AppError(ErrorCode.PRICING_RULE_INVALID, 'Rounding step is larger than the minimum fare', { field: 'roundingIncrementMinor' });
  }
  for (const km of [0.2, 1, 5, 15, 50, 200]) {
    for (const hour of ['00:00', '06:00', '08:00', '12:00', '18:00', '22:00']) {
      const f = computeFare(rule, Math.round(km * 1000), Math.round(km * 120), hour);
      if (!(f.floorMinor <= f.suggestedMinor && f.suggestedMinor <= f.maxMinor) || !Number.isSafeInteger(f.maxMinor)) {
        throw new AppError(ErrorCode.PRICING_RULE_INVALID, 'Fare bounds do not hold', { km, hour });
      }
    }
  }
}

function toRuleDto(row: { rule: PricingRuleRow; code: string; minorUnit: number }): PricingRuleDto {
  const r = row.rule;
  return {
    id: r.id,
    cityId: r.cityId,
    vehicleCategoryId: r.vehicleCategoryId,
    categoryCode: row.code,
    version: r.version,
    currency: r.currency,
    currencyMinorUnit: row.minorUnit,
    status: r.status as PricingRuleStatus,
    baseFareMinor: r.baseFareMinor,
    perKmMinor: r.perKmMinor,
    perMinuteMinor: r.perMinuteMinor,
    bookingFeeMinor: r.bookingFeeMinor,
    minimumFareMinor: r.minimumFareMinor,
    floorRatioBps: r.floorRatioBps,
    regulatoryFloorMinor: r.regulatoryFloorMinor,
    maxOfferRatioBps: r.maxOfferRatioBps,
    roundingIncrementMinor: r.roundingIncrementMinor,
    timeMultipliers: r.timeMultipliers,
    dispatchRadiiM: r.dispatchRadiiM,
    ringTimeoutSec: r.ringTimeoutSec,
    maxCandidatesPerRing: r.maxCandidatesPerRing,
    maxCounterOffersPerDriver: r.maxCounterOffersPerDriver,
    counterOfferTtlSec: r.counterOfferTtlSec,
    favoritePriorityWindowSec: r.favoritePriorityWindowSec,
    favoriteMaxPickupM: r.favoriteMaxPickupM,
    ...(r.notes ? { notes: r.notes } : {}),
    createdAt: r.createdAt.toISOString(),
    activatedAt: r.activatedAt?.toISOString() ?? null,
    retiredAt: r.retiredAt?.toISOString() ?? null,
  };
}
