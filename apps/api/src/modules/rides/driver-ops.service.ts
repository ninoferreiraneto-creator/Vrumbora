import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  AppMode,
  ErrorCode,
  type DriverAvailabilityDto,
  type DriverAvailabilityInput,
  type LocationBatchInput,
} from '@vrumbora/contracts';
import { eq } from 'drizzle-orm';
import { AppError } from '../../common/errors/app-error.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { rides } from '../../infrastructure/database/schema/index.js';
import { ConfigFacade } from '../config/index.js';
import { DriversFacade } from '../drivers/index.js';
import { LedgerFacade } from '../ledger/index.js';
import { DriverLocationStore, type DriverLiveState } from '../location/index.js';
import { RidesRepository } from './rides.repository.js';
import { RidesService } from './rides.service.js';

/** Fixes older than this are history, not a position (e.g. a batch sent after a tunnel). */
const MAX_FIX_AGE_MS = 10 * 60 * 1000;
/** Phone clocks drift; a fix "from the future" beyond this is rejected. */
const MAX_FIX_SKEW_MS = 30 * 1000;
/** GPS fixes worse than this are too vague to dispatch or bill with. */
const MAX_ACCURACY_M = 100;

export interface LocationAck {
  online: boolean;
  accepted: number;
}

/** Driver goes online/offline and reports positions (REST, so it also works from a background task). */
@Injectable()
export class DriverOpsService implements OnModuleInit {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly drivers: DriversFacade,
    private readonly config: ConfigFacade,
    private readonly store: DriverLocationStore,
    private readonly repo: RidesRepository,
    private readonly ridesService: RidesService,
    private readonly events: DomainEventBus,
    private readonly ledger: LedgerFacade,
  ) {}

  onModuleInit(): void {
    // Leaving Driver Mode or losing approval takes the driver off the map immediately.
    this.events.subscribe('user.mode_changed', async ({ userId, mode }) => {
      if (mode !== AppMode.PASSENGER) return;
      const id = await this.repo.driverProfileIdOfUser(userId);
      if (id) await this.store.remove(id);
    });
    this.events.subscribe('driver.status_changed', async ({ driverProfileId, status }) => {
      if (status !== 'APPROVED') await this.store.remove(driverProfileId);
    });
  }

  async availability(driverProfileId: string): Promise<DriverAvailabilityDto> {
    return toDto(await this.store.get(driverProfileId));
  }

  async setAvailability(userId: string, driverProfileId: string, input: DriverAvailabilityInput, now = new Date()): Promise<DriverAvailabilityDto> {
    const activeRideId = await this.repo.activeRideIdForDriver(driverProfileId);
    if (!input.online) {
      // Going offline mid-ride would leave a passenger waiting: cancel or finish the ride first.
      if (activeRideId) throw new AppError(ErrorCode.ACTIVE_RIDE_IN_PROGRESS);
      await this.store.remove(driverProfileId);
      return toDto(null);
    }

    if (!input.location) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'location is required to go online', {
        issues: [{ path: 'location', message: 'Required to go online' }],
      });
    }
    const profile = await this.drivers.getDispatchProfile(userId);
    if (!profile || profile.driverProfileId !== driverProfileId) throw new AppError(ErrorCode.DRIVER_NOT_APPROVED);
    if (!profile.vehicle) throw new AppError(ErrorCode.NO_ACTIVE_VEHICLE);
    if (profile.categoryIds.length === 0) throw new AppError(ErrorCode.VEHICLE_NOT_ELIGIBLE);
    const served = await this.config.bootstrap(input.location.lat, input.location.lng);
    if (served.city?.id !== profile.cityId) throw new AppError(ErrorCode.LOCATION_NOT_SERVED);
    // Commission owed on cash rides above the country's limit: settle with the company first.
    if (!activeRideId && (await this.ledger.driverOverDebtLimit(driverProfileId, profile.cityId))) {
      throw new AppError(ErrorCode.DRIVER_DEBT_LIMIT);
    }

    const state: DriverLiveState = {
      driverProfileId,
      userId,
      cityId: profile.cityId,
      vehicleId: profile.vehicle.id,
      categoryIds: profile.categoryIds,
      status: activeRideId ? 'ON_RIDE' : 'AVAILABLE',
      rideId: activeRideId,
      lat: input.location.lat,
      lng: input.location.lng,
      heading: null,
      at: now.toISOString(),
    };
    await this.store.put(state);
    return toDto(state);
  }

  async pushLocations(userId: string, driverProfileId: string, input: LocationBatchInput, now = new Date()): Promise<LocationAck> {
    const fixes = input.points
      .filter((p) => (p.accuracy ?? 0) <= MAX_ACCURACY_M)
      .map((p) => ({ ...p, t: Date.parse(p.at) }))
      .filter((p) => p.t <= now.getTime() + MAX_FIX_SKEW_MS && p.t >= now.getTime() - MAX_FIX_AGE_MS)
      .sort((a, b) => a.t - b.t);

    let state = await this.store.get(driverProfileId);
    if (!state) {
      // The phone went quiet long enough for the state to expire, but a ride is still on:
      // put the driver back on the map as ON_RIDE so tracking resumes.
      const rideId = await this.repo.activeRideIdForDriver(driverProfileId);
      const last = fixes.at(-1);
      if (!rideId || !last) return { online: false, accepted: 0 };
      const profile = await this.drivers.getDispatchProfile(userId);
      if (!profile?.vehicle) return { online: false, accepted: 0 };
      state = {
        driverProfileId,
        userId,
        cityId: profile.cityId,
        vehicleId: profile.vehicle.id,
        categoryIds: profile.categoryIds,
        status: 'ON_RIDE',
        rideId,
        lat: last.lat,
        lng: last.lng,
        heading: last.heading ?? null,
        at: last.at,
      };
      await this.store.put(state);
    }

    const since = Date.parse(state.at);
    const fresh = fixes.filter((p) => p.t > since);
    const last = fresh.at(-1);
    if (!last) return { online: true, accepted: 0 };
    const updated = await this.store.updatePosition(driverProfileId, {
      lat: last.lat,
      lng: last.lng,
      heading: last.heading ?? null,
      at: new Date(last.t).toISOString(),
    });
    if (!updated) return { online: false, accepted: 0 };

    if (updated.rideId) {
      const [ride] = await this.db
        .select({ status: rides.status, passengerUserId: rides.passengerUserId, driverProfileId: rides.driverProfileId })
        .from(rides)
        .where(eq(rides.id, updated.rideId))
        .limit(1);
      if (ride && ride.driverProfileId === driverProfileId) {
        if (ride.status === 'IN_PROGRESS') await this.ridesService.appendTrace(updated.rideId, fresh);
        if (ride.status === 'DRIVER_ASSIGNED' || ride.status === 'DRIVER_ARRIVED' || ride.status === 'IN_PROGRESS') {
          this.events.publish('ride.driver_location', {
            rideId: updated.rideId,
            passengerUserId: ride.passengerUserId,
            lat: last.lat,
            lng: last.lng,
            heading: last.heading ?? null,
            at: updated.at,
          });
        }
      }
    }
    return { online: true, accepted: fresh.length };
  }
}

function toDto(s: DriverLiveState | null): DriverAvailabilityDto {
  return {
    online: !!s,
    cityId: s?.cityId ?? null,
    vehicleCategoryIds: s?.categoryIds ?? [],
    onRideId: s?.rideId ?? null,
  };
}
