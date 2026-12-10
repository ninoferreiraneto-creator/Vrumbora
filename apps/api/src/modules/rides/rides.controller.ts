import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  AppMode,
  CancelRideSchema,
  CreateRideSchema,
  DriverAvailabilitySchema,
  LocationBatchSchema,
  type ActiveRideResponse,
  type CancelRideInput,
  type CreateRideInput,
  type DriverAvailabilityDto,
  type DriverAvailabilityInput,
  type LocationBatchInput,
  type RideDto,
  type RideRequestDto,
} from '@vrumbora/contracts';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, RequireMode, type UserPrincipal } from '../../common/auth/auth-context.js';
import { UuidParam, ZodPipe } from '../../common/validation/zod.pipe.js';
import { DriverOpsService, type LocationAck } from './driver-ops.service.js';
import { RidesService } from './rides.service.js';

/** Passenger side, plus reads shared by both sides of a ride. */
@Controller('rides')
export class RidesController {
  constructor(private readonly rides: RidesService) {}

  @Post()
  @RequireMode(AppMode.PASSENGER)
  request(@CurrentUser() user: UserPrincipal, @Body(new ZodPipe(CreateRideSchema)) dto: CreateRideInput): Promise<RideDto> {
    return this.rides.request(user.userId, dto);
  }

  /** The single source of truth after an app restart or reconnect (sockets are best effort). */
  @Get('active')
  active(@CurrentUser() user: UserPrincipal): Promise<ActiveRideResponse> {
    return this.rides.active(user);
  }

  @Get(':id')
  get(@CurrentUser() user: UserPrincipal, @Param('id', UuidParam) id: string): Promise<RideDto> {
    return this.rides.get(user, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequireMode(AppMode.PASSENGER)
  cancel(
    @CurrentUser() user: UserPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(CancelRideSchema)) dto: CancelRideInput,
  ): Promise<RideDto> {
    return this.rides.cancelByPassenger(user.userId, id, dto.reason);
  }
}

/** Driver Mode only (approved drivers: enforced by the guard). */
@RequireMode(AppMode.DRIVER)
@Controller('driver')
export class DriverRidesController {
  constructor(
    private readonly rides: RidesService,
    private readonly ops: DriverOpsService,
  ) {}

  @Get('availability')
  availability(@CurrentUser() user: UserPrincipal): Promise<DriverAvailabilityDto> {
    return this.ops.availability(driverId(user));
  }

  @Post('availability')
  @HttpCode(200)
  setAvailability(
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodPipe(DriverAvailabilitySchema)) dto: DriverAvailabilityInput,
  ): Promise<DriverAvailabilityDto> {
    return this.ops.setAvailability(user.userId, driverId(user), dto);
  }

  /** Batched GPS fixes, every few seconds while online (works from a background task). */
  @Post('location')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 120 } })
  location(
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodPipe(LocationBatchSchema)) dto: LocationBatchInput,
  ): Promise<LocationAck> {
    return this.ops.pushLocations(user.userId, driverId(user), dto);
  }

  @Get('ride-requests')
  requests(@CurrentUser() user: UserPrincipal): Promise<RideRequestDto[]> {
    return this.rides.listRequests(driverId(user));
  }

  @Post('ride-requests/:id/accept')
  @HttpCode(200)
  accept(@CurrentUser() user: UserPrincipal, @Param('id', UuidParam) id: string): Promise<RideDto> {
    return this.rides.accept(driverId(user), id);
  }

  @Post('ride-requests/:id/decline')
  @HttpCode(204)
  async decline(@CurrentUser() user: UserPrincipal, @Param('id', UuidParam) id: string): Promise<void> {
    await this.rides.decline(driverId(user), id);
  }

  @Post('rides/:id/arrived')
  @HttpCode(200)
  arrived(@CurrentUser() user: UserPrincipal, @Param('id', UuidParam) id: string): Promise<RideDto> {
    return this.rides.arrived(driverId(user), id);
  }

  @Post('rides/:id/start')
  @HttpCode(200)
  start(@CurrentUser() user: UserPrincipal, @Param('id', UuidParam) id: string): Promise<RideDto> {
    return this.rides.start(driverId(user), id);
  }

  @Post('rides/:id/complete')
  @HttpCode(200)
  complete(@CurrentUser() user: UserPrincipal, @Param('id', UuidParam) id: string): Promise<RideDto> {
    return this.rides.complete(driverId(user), id);
  }

  @Post('rides/:id/cancel')
  @HttpCode(204)
  async cancel(
    @CurrentUser() user: UserPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(CancelRideSchema)) dto: CancelRideInput,
  ): Promise<void> {
    await this.rides.cancelByDriver(driverId(user), id, dto.reason);
  }
}

function driverId(user: UserPrincipal): string {
  // The guard already checked Driver Mode + approval; the claim is always set then.
  if (!user.driverProfileId) throw new Error('Driver route without a driver profile claim');
  return user.driverProfileId;
}
