import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type DriverPreferencesDto,
  type DriverPreferencesInput,
  type FavoriteDriverDto,
  type FavoriteShareDto,
  type FavoriteSource,
} from '@vrumbora/contracts';
import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AppError } from '../../common/errors/app-error.js';
import { isUniqueViolation } from '../../common/errors/pg-errors.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import {
  driverProfiles,
  favoriteDrivers,
  favoriteShares,
  trustedContacts,
  users,
  vehicles,
} from '../../infrastructure/database/schema/index.js';
import { DriversFacade } from '../drivers/index.js';
import { DriverLocationStore } from '../location/index.js';

const driverUser = alias(users, 'driver_user');
const sharer = alias(users, 'sharer');
const sharedFrom = alias(favoriteDrivers, 'shared_from');

const displayName = (first: string | null, last: string | null) => [first, last].filter(Boolean).join(' ') || '—';

/**
 * Trusted drivers (architecture §3.4.3, Innovation 1).
 *
 * - A passenger saves a driver only after a completed ride with them (checked by the rides
 *   module, which owns rides) and only if the driver accepts trusted passengers.
 * - A passenger can recommend a trusted driver to someone in their circle who accepted the
 *   link, if the driver allows being recommended. The recipient decides.
 * - Nobody ever sees a driver's phone number or position through this module: "online" is
 *   the only live signal, and it says nothing about where.
 */
@Injectable()
export class FavoritesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly drivers: DriversFacade,
    private readonly store: DriverLocationStore,
    private readonly events: DomainEventBus,
  ) {}

  // ---- Passenger -------------------------------------------------------------------------

  async list(passengerUserId: string): Promise<FavoriteDriverDto[]> {
    const rows = await this.db
      .select({
        f: favoriteDrivers,
        firstName: driverUser.firstName,
        status: driverProfiles.status,
        acceptsFavorites: driverProfiles.acceptsFavorites,
        make: vehicles.make,
        model: vehicles.model,
        color: vehicles.color,
        sharerFirst: sharer.firstName,
        sharerLast: sharer.lastName,
      })
      .from(favoriteDrivers)
      .innerJoin(driverProfiles, eq(driverProfiles.id, favoriteDrivers.driverProfileId))
      .innerJoin(driverUser, eq(driverUser.id, driverProfiles.userId))
      .leftJoin(vehicles, eq(vehicles.id, driverProfiles.activeVehicleId))
      .leftJoin(sharedFrom, eq(sharedFrom.id, favoriteDrivers.sharedFromFavoriteId))
      .leftJoin(sharer, eq(sharer.id, sharedFrom.passengerUserId))
      .where(and(eq(favoriteDrivers.passengerUserId, passengerUserId), eq(favoriteDrivers.isActive, true)))
      .orderBy(desc(favoriteDrivers.createdAt));
    const states = await Promise.all(rows.map((r) => this.store.get(r.f.driverProfileId)));
    return rows.map((r, i) => ({
      id: r.f.id,
      firstName: r.firstName,
      vehicle: r.make && r.model && r.color ? { make: r.make, model: r.model, color: r.color } : null,
      nickname: r.f.nickname,
      source: r.f.source as FavoriteSource,
      sharedByName: r.f.source === 'SHARED_BY_CONTACT' ? displayName(r.sharerFirst, r.sharerLast) : null,
      online: states[i]?.status === 'AVAILABLE' && r.status === 'APPROVED',
      paused: !r.acceptsFavorites || r.status !== 'APPROVED',
      createdAt: r.f.createdAt.toISOString(),
    }));
  }

  /** Called by the rides module once it has checked the completed ride between them. */
  async addFromRide(passengerUserId: string, driverProfileId: string, rideId: string): Promise<FavoriteDriverDto> {
    const prefs = await this.drivers.favoritePreferences(driverProfileId);
    if (!prefs?.acceptsFavorites) throw new AppError(ErrorCode.FAVORITE_NOT_ALLOWED);
    const [row] = await this.db
      .insert(favoriteDrivers)
      .values({ passengerUserId, driverProfileId, sourceRideId: rideId, source: 'OWN_RIDE' })
      .onConflictDoUpdate({
        target: [favoriteDrivers.passengerUserId, favoriteDrivers.driverProfileId],
        set: { isActive: true, source: 'OWN_RIDE', sourceRideId: rideId, sharedFromFavoriteId: null },
      })
      .returning({ id: favoriteDrivers.id });
    return this.one(passengerUserId, row!.id);
  }

  async rename(passengerUserId: string, id: string, nickname: string | null): Promise<FavoriteDriverDto> {
    const res = await this.db
      .update(favoriteDrivers)
      .set({ nickname })
      .where(and(eq(favoriteDrivers.id, id), eq(favoriteDrivers.passengerUserId, passengerUserId), eq(favoriteDrivers.isActive, true)))
      .returning({ id: favoriteDrivers.id });
    if (res.length === 0) throw new AppError(ErrorCode.NOT_FOUND);
    return this.one(passengerUserId, id);
  }

  /** Kept as inactive history (shares point at it); the driver loses the head start at once. */
  async remove(passengerUserId: string, id: string): Promise<void> {
    const res = await this.db
      .update(favoriteDrivers)
      .set({ isActive: false })
      .where(and(eq(favoriteDrivers.id, id), eq(favoriteDrivers.passengerUserId, passengerUserId), eq(favoriteDrivers.isActive, true)))
      .returning({ id: favoriteDrivers.id });
    if (res.length === 0) throw new AppError(ErrorCode.NOT_FOUND);
    await this.db
      .update(favoriteShares)
      .set({ status: 'REVOKED', respondedAt: new Date() })
      .where(and(eq(favoriteShares.favoriteDriverId, id), eq(favoriteShares.status, 'PENDING')));
  }

  // ---- Sharing with the circle -----------------------------------------------------------

  async share(passengerUserId: string, favoriteId: string, trustedContactId: string): Promise<void> {
    const [fav] = await this.db
      .select({ id: favoriteDrivers.id, driverProfileId: favoriteDrivers.driverProfileId })
      .from(favoriteDrivers)
      .where(and(eq(favoriteDrivers.id, favoriteId), eq(favoriteDrivers.passengerUserId, passengerUserId), eq(favoriteDrivers.isActive, true)))
      .limit(1);
    if (!fav) throw new AppError(ErrorCode.NOT_FOUND);
    const [contact] = await this.db
      .select()
      .from(trustedContacts)
      .where(and(eq(trustedContacts.id, trustedContactId), eq(trustedContacts.ownerUserId, passengerUserId)))
      .limit(1);
    if (!contact) throw new AppError(ErrorCode.NOT_FOUND);
    const prefs = await this.drivers.favoritePreferences(fav.driverProfileId);
    if (
      contact.status !== 'ACCEPTED' ||
      !contact.contactUserId ||
      !contact.canReceiveFavoriteShares ||
      !prefs?.acceptsFavorites ||
      !prefs.acceptsSharedFavorites
    ) {
      throw new AppError(ErrorCode.SHARE_NOT_ALLOWED);
    }
    // Pointless if they already trust this driver; and a driver is never recommended to themselves.
    const [already] = await this.db
      .select({ id: favoriteDrivers.id })
      .from(favoriteDrivers)
      .where(
        and(
          eq(favoriteDrivers.passengerUserId, contact.contactUserId),
          eq(favoriteDrivers.driverProfileId, fav.driverProfileId),
          eq(favoriteDrivers.isActive, true),
        ),
      )
      .limit(1);
    const [ownProfile] = await this.db
      .select({ id: driverProfiles.id })
      .from(driverProfiles)
      .where(and(eq(driverProfiles.id, fav.driverProfileId), eq(driverProfiles.userId, contact.contactUserId)))
      .limit(1);
    if (already || ownProfile) throw new AppError(ErrorCode.SHARE_NOT_ALLOWED);

    let shareId: string;
    try {
      const [row] = await this.db
        .insert(favoriteShares)
        .values({ favoriteDriverId: fav.id, fromUserId: passengerUserId, toUserId: contact.contactUserId })
        .returning({ id: favoriteShares.id });
      shareId = row!.id;
    } catch (e) {
      if (isUniqueViolation(e, 'favorite_shares_one_pending')) return; // already waiting for an answer
      throw e;
    }
    const [me] = await this.db.select({ first: users.firstName, last: users.lastName }).from(users).where(eq(users.id, passengerUserId));
    this.events.publish('favorite.share_received', {
      userId: contact.contactUserId,
      shareId,
      fromName: displayName(me?.first ?? null, me?.last ?? null),
    });
  }

  async incomingShares(userId: string): Promise<FavoriteShareDto[]> {
    const rows = await this.db
      .select({
        s: favoriteShares,
        fromFirst: sharer.firstName,
        fromLast: sharer.lastName,
        driverFirst: driverUser.firstName,
        make: vehicles.make,
        model: vehicles.model,
        color: vehicles.color,
      })
      .from(favoriteShares)
      .innerJoin(favoriteDrivers, eq(favoriteDrivers.id, favoriteShares.favoriteDriverId))
      .innerJoin(sharer, eq(sharer.id, favoriteShares.fromUserId))
      .innerJoin(driverProfiles, eq(driverProfiles.id, favoriteDrivers.driverProfileId))
      .innerJoin(driverUser, eq(driverUser.id, driverProfiles.userId))
      .leftJoin(vehicles, eq(vehicles.id, driverProfiles.activeVehicleId))
      .where(and(eq(favoriteShares.toUserId, userId), eq(favoriteShares.status, 'PENDING')))
      .orderBy(desc(favoriteShares.createdAt));
    return rows.map((r) => ({
      id: r.s.id,
      fromName: displayName(r.fromFirst, r.fromLast),
      driver: { firstName: r.driverFirst, vehicle: r.make && r.model && r.color ? { make: r.make, model: r.model, color: r.color } : null },
      createdAt: r.s.createdAt.toISOString(),
    }));
  }

  async respondShare(userId: string, shareId: string, accept: boolean): Promise<void> {
    const now = new Date();
    await this.db.transaction(async (tx) => {
      const [share] = await tx
        .update(favoriteShares)
        .set({ status: accept ? 'ACCEPTED' : 'DECLINED', respondedAt: now })
        .where(and(eq(favoriteShares.id, shareId), eq(favoriteShares.toUserId, userId), eq(favoriteShares.status, 'PENDING')))
        .returning({ favoriteDriverId: favoriteShares.favoriteDriverId });
      if (!share) throw new AppError(ErrorCode.NOT_FOUND);
      if (!accept) return;
      const [fav] = await tx
        .select({ driverProfileId: favoriteDrivers.driverProfileId, isActive: favoriteDrivers.isActive })
        .from(favoriteDrivers)
        .where(eq(favoriteDrivers.id, share.favoriteDriverId));
      const prefs = fav ? await this.drivers.favoritePreferences(fav.driverProfileId) : null;
      if (!fav?.isActive || !prefs?.acceptsFavorites || !prefs.acceptsSharedFavorites) throw new AppError(ErrorCode.SHARE_NOT_ALLOWED);
      // An own-ride favourite is stronger than a recommendation: keep it as it is.
      await tx
        .insert(favoriteDrivers)
        .values({
          passengerUserId: userId,
          driverProfileId: fav.driverProfileId,
          source: 'SHARED_BY_CONTACT',
          sharedFromFavoriteId: share.favoriteDriverId,
        })
        .onConflictDoUpdate({
          target: [favoriteDrivers.passengerUserId, favoriteDrivers.driverProfileId],
          set: { isActive: true, source: 'SHARED_BY_CONTACT', sharedFromFavoriteId: share.favoriteDriverId, sourceRideId: null },
          setWhere: eq(favoriteDrivers.isActive, false),
        });
    });
  }

  // ---- Driver ----------------------------------------------------------------------------

  async preferences(driverProfileId: string): Promise<DriverPreferencesDto> {
    const prefs = await this.drivers.favoritePreferences(driverProfileId);
    if (!prefs) throw new AppError(ErrorCode.NOT_FOUND);
    const [{ n } = { n: 0 }] = await this.db
      .select({ n: count() })
      .from(favoriteDrivers)
      .where(and(eq(favoriteDrivers.driverProfileId, driverProfileId), eq(favoriteDrivers.isActive, true)));
    return { ...prefs, favoritedBy: n };
  }

  async setPreferences(driverProfileId: string, input: DriverPreferencesInput): Promise<DriverPreferencesDto> {
    await this.drivers.setFavoritePreferences(driverProfileId, input);
    return this.preferences(driverProfileId);
  }

  // ---- For other modules -----------------------------------------------------------------

  /** Trusted drivers who may get a head start on this passenger's requests. */
  async priorityDriverIds(passengerUserId: string): Promise<string[]> {
    const rows = await this.db
      .select({ id: favoriteDrivers.driverProfileId })
      .from(favoriteDrivers)
      .innerJoin(driverProfiles, eq(driverProfiles.id, favoriteDrivers.driverProfileId))
      .where(
        and(
          eq(favoriteDrivers.passengerUserId, passengerUserId),
          eq(favoriteDrivers.isActive, true),
          eq(driverProfiles.status, 'APPROVED'),
          eq(driverProfiles.acceptsFavorites, true),
        ),
      );
    return rows.map((r) => r.id);
  }

  /** Which of these drivers the passenger trusts. */
  async trustedAmong(passengerUserId: string, driverProfileIds: string[]): Promise<Set<string>> {
    if (driverProfileIds.length === 0) return new Set();
    const rows = await this.db
      .select({ id: favoriteDrivers.driverProfileId })
      .from(favoriteDrivers)
      .where(
        and(
          eq(favoriteDrivers.passengerUserId, passengerUserId),
          eq(favoriteDrivers.isActive, true),
          inArray(favoriteDrivers.driverProfileId, driverProfileIds),
        ),
      );
    return new Set(rows.map((r) => r.id));
  }

  private async one(passengerUserId: string, id: string): Promise<FavoriteDriverDto> {
    const found = (await this.list(passengerUserId)).find((f) => f.id === id);
    if (!found) throw new AppError(ErrorCode.NOT_FOUND);
    return found;
  }
}
