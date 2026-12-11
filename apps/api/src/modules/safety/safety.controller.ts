import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AdminIncidentActionSchema,
  AdminIncidentsQuerySchema,
  AdminRole,
  AppMode,
  CreateTripShareSchema,
  ReportIncidentSchema,
  SosLocationSchema,
  SosSchema,
  UpdateSafetySettingsSchema,
  type AdminIncidentActionInput,
  type AdminIncidentDetail,
  type AdminIncidentListResponse,
  type AdminIncidentsQuery,
  type CreateTripShareInput,
  type MyIncidentDto,
  type PublicTripDto,
  type ReportIncidentInput,
  type SafetySettingsDto,
  type SosInput,
  type SosLocationInput,
  type TripShareDto,
  type UpdateSafetySettingsInput,
} from '@vrumbora/contracts';
import type { Request } from 'express';
import {
  AdminOnly,
  CurrentAdmin,
  CurrentUser,
  Public,
  RequireMode,
  type AdminPrincipal,
  type UserPrincipal,
} from '../../common/auth/auth-context.js';
import { UuidParam, ZodPipe } from '../../common/validation/zod.pipe.js';
import { AdminSafetyService } from './admin-safety.service.js';
import { SafetyService } from './safety.service.js';
import { TripSharesService } from './trip-shares.service.js';

/** Passengers and drivers alike. */
@Controller('safety')
export class SafetyController {
  constructor(private readonly safety: SafetyService) {}

  /** Never rate-limited below what a frightened person might press. */
  @Post('sos')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  sos(@CurrentUser() user: UserPrincipal, @Body(new ZodPipe(SosSchema)) dto: SosInput): Promise<MyIncidentDto> {
    return this.safety.sos(user, dto);
  }

  @Post('sos/:id/location')
  @HttpCode(204)
  location(
    @CurrentUser() user: UserPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(SosLocationSchema)) dto: SosLocationInput,
  ): Promise<void> {
    return this.safety.updateLocation(user.userId, id, dto.location);
  }

  @Post('sos/:id/safe')
  @HttpCode(200)
  safe(@CurrentUser() user: UserPrincipal, @Param('id', UuidParam) id: string): Promise<MyIncidentDto> {
    return this.safety.markSafe(user.userId, id);
  }

  @Post('incidents')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  report(@CurrentUser() user: UserPrincipal, @Body(new ZodPipe(ReportIncidentSchema)) dto: ReportIncidentInput): Promise<MyIncidentDto> {
    return this.safety.report(user, dto);
  }

  @Get('incidents')
  mine(@CurrentUser() user: UserPrincipal): Promise<MyIncidentDto[]> {
    return this.safety.mine(user.userId);
  }

  @Get('settings')
  settings(@CurrentUser() user: UserPrincipal): Promise<SafetySettingsDto> {
    return this.safety.settings(user.userId);
  }

  @Patch('settings')
  setSettings(
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodPipe(UpdateSafetySettingsSchema)) dto: UpdateSafetySettingsInput,
  ): Promise<SafetySettingsDto> {
    return this.safety.setSettings(user.userId, dto);
  }
}

/** Passenger shares a live link to the ride. */
@RequireMode(AppMode.PASSENGER)
@Controller('rides/:rideId/shares')
export class TripSharesController {
  constructor(private readonly shares: TripSharesService) {}

  @Post()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  create(
    @CurrentUser() user: UserPrincipal,
    @Param('rideId', UuidParam) rideId: string,
    @Body(new ZodPipe(CreateTripShareSchema)) dto: CreateTripShareInput,
  ): Promise<TripShareDto> {
    return this.shares.create(user, rideId, dto);
  }

  @Get()
  list(@CurrentUser() user: UserPrincipal, @Param('rideId', UuidParam) rideId: string): Promise<TripShareDto[]> {
    return this.shares.list(user, rideId);
  }

  @Post(':id/revoke')
  @HttpCode(204)
  revoke(
    @CurrentUser() user: UserPrincipal,
    @Param('rideId', UuidParam) rideId: string,
    @Param('id', UuidParam) id: string,
  ): Promise<void> {
    return this.shares.revoke(user, rideId, id);
  }
}

/** The page behind a shared link. No login; polled every few seconds by the web page. */
@Public()
@Controller('public/trips')
export class PublicTripsController {
  constructor(private readonly shares: TripSharesService) {}

  @Get(':token')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  view(@Param('token') token: string): Promise<PublicTripDto> {
    return this.shares.publicView(token);
  }
}

@AdminOnly(AdminRole.OPS_MANAGER, AdminRole.SUPPORT_AGENT)
@Controller('admin/safety/incidents')
export class AdminSafetyController {
  constructor(private readonly service: AdminSafetyService) {}

  @Get()
  list(
    @CurrentAdmin() admin: AdminPrincipal,
    @Query(new ZodPipe(AdminIncidentsQuerySchema)) q: AdminIncidentsQuery,
  ): Promise<AdminIncidentListResponse> {
    return this.service.list(admin, q);
  }

  @Get(':id')
  detail(@CurrentAdmin() admin: AdminPrincipal, @Param('id', UuidParam) id: string): Promise<AdminIncidentDetail> {
    return this.service.detail(admin, id);
  }

  @Post(':id/actions')
  @HttpCode(200)
  act(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(AdminIncidentActionSchema)) dto: AdminIncidentActionInput,
    @Req() req: Request,
  ): Promise<AdminIncidentDetail> {
    return this.service.act(admin, id, dto, req.ip);
  }
}
