import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type AdminRideDetail,
  type AdminRideListResponse,
  type OfferKind,
  type OfferStatus,
  type AdminRidesQuery,
  type RideStatus,
} from '@vrumbora/contracts';
import { and, asc, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { AdminPrincipal } from '../../common/auth/auth-context.js';
import { AppError } from '../../common/errors/app-error.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import {
  cities,
  cityPricingRules,
  rideOffers,
  currencies,
  driverProfiles,
  rideDispatchAttempts,
  rides,
  rideStatusHistory,
  users,
  vehicleCategories,
} from '../../infrastructure/database/schema/index.js';
import { AuditService, inScope, scopeOf } from '../admin/index.js';
import { DriverLocationStore } from '../location/index.js';
import { RidesRepository, toRideDto } from './rides.repository.js';
import { RidesService } from './rides.service.js';

const passengerUser = alias(users, 'passenger_user');
const driverUser = alias(users, 'driver_user');
const fullName = (first: string | null, last: string | null) => [first, last].filter(Boolean).join(' ') || null;

const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Operations view of rides, limited to the admin's countries/cities. */
@Injectable()
export class AdminRidesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly repo: RidesRepository,
    private readonly rides: RidesService,
    private readonly store: DriverLocationStore,
    private readonly audit: AuditService,
  ) {}

  /** Newest first, keyset-paginated. */
  async list(admin: AdminPrincipal, q: AdminRidesQuery): Promise<AdminRideListResponse> {
    const scope = scopeOf(admin);
    const conditions: (SQL | undefined)[] = [
      q.status ? eq(rides.status, q.status) : undefined,
      q.cityId ? eq(rides.cityId, q.cityId) : undefined,
      scope.countries ? inArray(cities.countryId, scope.countries) : undefined,
      scope.cities ? inArray(rides.cityId, scope.cities) : undefined,
    ];
    if (q.cursor) {
      const c = decodeCursor(q.cursor);
      const t = sql`${c.t}::timestamptz`;
      conditions.push(or(sql`${rides.requestedAt} < ${t}`, and(sql`${rides.requestedAt} = ${t}`, sql`${rides.id} < ${c.id}::uuid`)));
    }
    const rows = await this.db
      .select({
        id: rides.id,
        status: rides.status,
        cityId: rides.cityId,
        categoryCode: vehicleCategories.code,
        pFirst: passengerUser.firstName,
        pLast: passengerUser.lastName,
        dFirst: driverUser.firstName,
        dLast: driverUser.lastName,
        currency: rides.currency,
        minorUnit: currencies.minorUnit,
        offerMinor: rides.passengerOfferMinor,
        agreedFareMinor: rides.agreedFareMinor,
        distanceM: rides.distanceM,
        requestedAt: rides.requestedAt,
        cursorKey: sql<string>`${rides.requestedAt}::text`,
      })
      .from(rides)
      .innerJoin(cities, eq(cities.id, rides.cityId))
      .innerJoin(vehicleCategories, eq(vehicleCategories.id, rides.vehicleCategoryId))
      .innerJoin(currencies, eq(currencies.code, rides.currency))
      .innerJoin(passengerUser, eq(passengerUser.id, rides.passengerUserId))
      .leftJoin(driverProfiles, eq(driverProfiles.id, rides.driverProfileId))
      .leftJoin(driverUser, eq(driverUser.id, driverProfiles.userId))
      .where(and(...conditions.filter(Boolean)))
      .orderBy(desc(rides.requestedAt), desc(rides.id))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((r) => ({
        id: r.id,
        status: r.status as RideStatus,
        cityId: r.cityId,
        categoryCode: r.categoryCode,
        passengerName: fullName(r.pFirst, r.pLast),
        driverName: fullName(r.dFirst, r.dLast),
        currency: r.currency,
        currencyMinorUnit: r.minorUnit,
        offerMinor: r.offerMinor,
        agreedFareMinor: r.agreedFareMinor,
        distanceM: r.distanceM,
        requestedAt: r.requestedAt.toISOString(),
      })),
      nextCursor:
        rows.length > q.limit && last
          ? Buffer.from(JSON.stringify({ t: last.cursorKey, id: last.id })).toString('base64url')
          : null,
    };
  }

  async detail(admin: AdminPrincipal, rideId: string): Promise<AdminRideDetail> {
    const view = await this.scopedView(admin, rideId);
    const r = view.ride;
    const [history, attempts, [rule], offers] = await Promise.all([
      this.db
        .select()
        .from(rideStatusHistory)
        .where(eq(rideStatusHistory.rideId, rideId))
        .orderBy(asc(rideStatusHistory.createdAt), asc(rideStatusHistory.id)),
      this.db
        .select({ a: rideDispatchAttempts, first: users.firstName, last: users.lastName })
        .from(rideDispatchAttempts)
        .innerJoin(driverProfiles, eq(driverProfiles.id, rideDispatchAttempts.driverProfileId))
        .innerJoin(users, eq(users.id, driverProfiles.userId))
        .where(eq(rideDispatchAttempts.rideId, rideId))
        .orderBy(asc(rideDispatchAttempts.notifiedAt)),
      this.db.select({ version: cityPricingRules.version }).from(cityPricingRules).where(eq(cityPricingRules.id, r.pricingRuleId)),
      this.db
        .select({ o: rideOffers, first: users.firstName, last: users.lastName })
        .from(rideOffers)
        .leftJoin(driverProfiles, eq(driverProfiles.id, rideOffers.driverProfileId))
        .leftJoin(users, eq(users.id, driverProfiles.userId))
        .where(eq(rideOffers.rideId, rideId))
        .orderBy(asc(rideOffers.createdAt), asc(rideOffers.id)),
    ]);
    const state = r.driverProfileId ? await this.store.get(r.driverProfileId) : null;
    return {
      ride: toRideDto(view, 'PASSENGER', state),
      passengerUserId: r.passengerUserId,
      passengerName: view.passengerFirstName,
      driverProfileId: r.driverProfileId,
      pricingRuleId: r.pricingRuleId,
      pricingRuleVersion: rule?.version ?? 0,
      history: history.map((h) => ({
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        actorType: h.actorType,
        createdAt: h.createdAt.toISOString(),
        metadata: h.metadata,
      })),
      offers: offers.map(({ o, first, last }) => ({
        kind: o.kind as OfferKind,
        amountMinor: o.amountMinor,
        status: o.status as OfferStatus,
        driverName: o.driverProfileId ? fullName(first, last) : null,
        createdAt: o.createdAt.toISOString(),
        closedAt: o.closedAt?.toISOString() ?? null,
      })),
      attempts: attempts.map(({ a, first, last }) => ({
        driverProfileId: a.driverProfileId,
        driverName: fullName(first, last),
        phase: a.phase,
        ring: a.ring,
        radiusM: a.radiusM,
        distanceM: a.distanceM,
        notifiedAt: a.notifiedAt.toISOString(),
        response: a.response,
        respondedAt: a.respondedAt?.toISOString() ?? null,
      })),
    };
  }

  async cancel(admin: AdminPrincipal, rideId: string, reason: string, ip: string | undefined): Promise<AdminRideDetail> {
    await this.scopedView(admin, rideId);
    await this.rides.cancelByAdmin(admin.adminId, rideId, reason);
    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.adminId,
      action: 'ride.cancel',
      entityType: 'ride',
      entityId: rideId,
      metadata: { reason },
      ip: ip ?? null,
    });
    return this.detail(admin, rideId);
  }

  private async scopedView(admin: AdminPrincipal, rideId: string) {
    const view = await this.repo.findView(rideId);
    if (!view) throw new AppError(ErrorCode.NOT_FOUND);
    const [city] = await this.db.select({ countryId: cities.countryId }).from(cities).where(eq(cities.id, view.ride.cityId));
    // Out-of-scope rides look like missing ones (no information leak).
    if (!city || !inScope(scopeOf(admin), city.countryId, view.ride.cityId)) throw new AppError(ErrorCode.NOT_FOUND);
    return view;
  }
}

function decodeCursor(raw: string): { t: string; id: string } {
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { t: string; id: string };
    if (typeof c.t !== 'string' || typeof c.id !== 'string' || !TIMESTAMP_RE.test(c.t) || !UUID_RE.test(c.id)) throw new Error();
    return c;
  } catch {
    throw new AppError(ErrorCode.VALIDATION_FAILED, 'Invalid cursor');
  }
}
