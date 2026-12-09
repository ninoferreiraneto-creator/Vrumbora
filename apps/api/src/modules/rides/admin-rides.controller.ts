import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import {
  AdminCancelRideSchema,
  AdminRidesQuerySchema,
  AdminRole,
  type AdminCancelRideInput,
  type AdminRideDetail,
  type AdminRideListResponse,
  type AdminRidesQuery,
} from '@vrumbora/contracts';
import type { Request } from 'express';
import { AdminOnly, CurrentAdmin, type AdminPrincipal } from '../../common/auth/auth-context.js';
import { UuidParam, ZodPipe } from '../../common/validation/zod.pipe.js';
import { AdminRidesService } from './admin-rides.service.js';

@AdminOnly(AdminRole.OPS_MANAGER, AdminRole.SUPPORT_AGENT, AdminRole.ANALYST)
@Controller('admin/rides')
export class AdminRidesController {
  constructor(private readonly service: AdminRidesService) {}

  @Get()
  list(
    @CurrentAdmin() admin: AdminPrincipal,
    @Query(new ZodPipe(AdminRidesQuerySchema)) q: AdminRidesQuery,
  ): Promise<AdminRideListResponse> {
    return this.service.list(admin, q);
  }

  @Get(':id')
  detail(@CurrentAdmin() admin: AdminPrincipal, @Param('id', UuidParam) id: string): Promise<AdminRideDetail> {
    return this.service.detail(admin, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @AdminOnly(AdminRole.OPS_MANAGER, AdminRole.SUPPORT_AGENT)
  cancel(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(AdminCancelRideSchema)) dto: AdminCancelRideInput,
    @Req() req: Request,
  ): Promise<AdminRideDetail> {
    return this.service.cancel(admin, id, dto.reason, req.ip);
  }
}
