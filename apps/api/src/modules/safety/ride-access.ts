import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type RideStatus } from '@vrumbora/contracts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { UserPrincipal } from '../../common/auth/auth-context.js';
import { AppError } from '../../common/errors/app-error.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { driverProfiles, rides, users, vehicles } from '../../infrastructure/database/schema/index.js';
import { DriverLocationStore } from '../location/index.js';

const ACTIVE: RideStatus[] = ['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS'];
const passenger = alias(users, 'snap_passenger');
const driver = alias(users, 'snap_driver');

/** What safety features need to know about one ride (read-only). */
export interface RideSnapshot {
  id: string;
  status: RideStatus;
  cityId: string;
  passengerUserId: string;
  passengerFirstName: string | null;
  passengerPhone: string;
  driverProfileId: string | null;
  driverUserId: string | null;
  driverFirstName: string | null;
  driverPhone: string | null;
  vehicle: { make: string; model: string; color: string; plateNumber: string } | null;
  pickup: { lat: number; lng: number; address: string | null };
  dropoff: { lat: number; lng: number; address: string | null };
  startedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  driverLocation: { lat: number; lng: number; at: string } | null;
}

@Injectable()
export class RideAccess {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly store: DriverLocationStore,
  ) {}

  async snapshot(rideId: string): Promise<RideSnapshot | null> {
    const [r] = await this.db
      .select({
        ride: rides,
        pickupLat: sql<number>`ST_Y(${rides.pickup}::geometry)`,
        pickupLng: sql<number>`ST_X(${rides.pickup}::geometry)`,
        dropoffLat: sql<number>`ST_Y(${rides.dropoff}::geometry)`,
        dropoffLng: sql<number>`ST_X(${rides.dropoff}::geometry)`,
        passengerFirstName: passenger.firstName,
        passengerPhone: passenger.phoneE164,
        driverUserId: driverProfiles.userId,
        driverFirstName: driver.firstName,
        driverPhone: driver.phoneE164,
        make: vehicles.make,
        model: vehicles.model,
        color: vehicles.color,
        plate: vehicles.plateNumber,
      })
      .from(rides)
      .innerJoin(passenger, eq(passenger.id, rides.passengerUserId))
      .leftJoin(driverProfiles, eq(driverProfiles.id, rides.driverProfileId))
      .leftJoin(driver, eq(driver.id, driverProfiles.userId))
      .leftJoin(vehicles, eq(vehicles.id, rides.vehicleId))
      .where(eq(rides.id, rideId))
      .limit(1);
    if (!r) return null;
    const live = r.ride.driverProfileId ? await this.store.get(r.ride.driverProfileId) : null;
    const status = r.ride.status as RideStatus;
    return {
      id: r.ride.id,
      status,
      cityId: r.ride.cityId,
      passengerUserId: r.ride.passengerUserId,
      passengerFirstName: r.passengerFirstName,
      passengerPhone: r.passengerPhone,
      driverProfileId: r.ride.driverProfileId,
      driverUserId: r.driverUserId,
      driverFirstName: r.driverFirstName,
      driverPhone: r.driverPhone,
      vehicle: r.make && r.model && r.color && r.plate ? { make: r.make, model: r.model, color: r.color, plateNumber: r.plate } : null,
      pickup: { lat: Number(r.pickupLat), lng: Number(r.pickupLng), address: r.ride.pickupAddress },
      dropoff: { lat: Number(r.dropoffLat), lng: Number(r.dropoffLng), address: r.ride.dropoffAddress },
      startedAt: r.ride.startedAt,
      completedAt: r.ride.completedAt,
      cancelledAt: r.ride.cancelledAt,
      // Only while this driver is on this ride: never after it ends.
      driverLocation:
        live && live.rideId === r.ride.id && ACTIVE.includes(status) ? { lat: live.lat, lng: live.lng, at: live.at } : null,
    };
  }

  /** The caller's ride: the one named (must be theirs, in their current mode) or their active one. */
  async rideFor(user: UserPrincipal, rideId: string | undefined): Promise<RideSnapshot | null> {
    const asDriver = user.mode === 'DRIVER' && user.driverProfileId;
    if (!rideId) {
      const [r] = await this.db
        .select({ id: rides.id })
        .from(rides)
        .where(
          and(
            asDriver ? eq(rides.driverProfileId, user.driverProfileId!) : eq(rides.passengerUserId, user.userId),
            inArray(rides.status, asDriver ? ACTIVE.slice(1) : ACTIVE),
          ),
        )
        .limit(1);
      if (!r) return null;
      rideId = r.id;
    }
    const snap = await this.snapshot(rideId);
    const mine = snap && (asDriver ? snap.driverProfileId === user.driverProfileId : snap.passengerUserId === user.userId);
    if (!mine) throw new AppError(ErrorCode.NOT_FOUND);
    return snap;
  }

  isActive(s: RideSnapshot): boolean {
    return ACTIVE.includes(s.status);
  }
}
