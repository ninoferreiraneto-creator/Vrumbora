import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import {
  AdminDriverListQuerySchema,
  AdminRole,
  DriverDecisionSchema,
  ReviewItemSchema,
  SuspendDriverSchema,
  type AdminDriverDetail,
  type AdminDriverListQuery,
  type AdminDriverListResponse,
  type DriverDecisionDto,
  type ReviewItemDto,
  type SuspendDriverDto,
} from '@vrumbora/contracts';
import type { Request } from 'express';
import { AdminOnly, CurrentAdmin, type AdminPrincipal } from '../../common/auth/auth-context.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { UuidParam } from './driver-application.controller.js';
import { KycReviewService } from './kyc-review.service.js';

const REVIEWERS = [AdminRole.KYC_REVIEWER, AdminRole.OPS_MANAGER] as const;

/** KYC review console. Every route is limited to the admin's country/city scope. */
@AdminOnly(...REVIEWERS)
@Controller('admin/drivers')
export class AdminDriversController {
  constructor(private readonly review: KycReviewService) {}

  @Get()
  list(
    @CurrentAdmin() admin: AdminPrincipal,
    @Query(new ZodPipe(AdminDriverListQuerySchema)) q: AdminDriverListQuery,
  ): Promise<AdminDriverListResponse> {
    return this.review.list(admin, q);
  }

  @Get(':id')
  detail(@CurrentAdmin() admin: AdminPrincipal, @Param('id', UuidParam) id: string): Promise<AdminDriverDetail> {
    return this.review.detail(admin, id);
  }

  @Get(':id/documents/:docId/view-url')
  viewUrl(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Param('docId', UuidParam) docId: string,
    @Req() req: Request,
  ): Promise<{ url: string; expiresAt: string }> {
    return this.review.documentViewUrl(admin, id, docId, req.ip);
  }

  @Post(':id/documents/:docId/review')
  @HttpCode(200)
  reviewDocument(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Param('docId', UuidParam) docId: string,
    @Body(new ZodPipe(ReviewItemSchema)) dto: ReviewItemDto,
  ): Promise<AdminDriverDetail> {
    return this.review.reviewDocument(admin, id, docId, dto);
  }

  @Post(':id/vehicles/:vehicleId/review')
  @HttpCode(200)
  reviewVehicle(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Param('vehicleId', UuidParam) vehicleId: string,
    @Body(new ZodPipe(ReviewItemSchema)) dto: ReviewItemDto,
  ): Promise<AdminDriverDetail> {
    return this.review.reviewVehicle(admin, id, vehicleId, dto);
  }

  @Post(':id/decision')
  @HttpCode(200)
  decide(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(DriverDecisionSchema)) dto: DriverDecisionDto,
  ): Promise<AdminDriverDetail> {
    return this.review.decide(admin, id, dto);
  }

  /** Suspending and reinstating working drivers is an operations decision. */
  @AdminOnly(AdminRole.OPS_MANAGER)
  @Post(':id/suspend')
  @HttpCode(200)
  suspend(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(SuspendDriverSchema)) dto: SuspendDriverDto,
  ): Promise<AdminDriverDetail> {
    return this.review.suspend(admin, id, dto.reason);
  }

  @AdminOnly(AdminRole.OPS_MANAGER)
  @Post(':id/reinstate')
  @HttpCode(200)
  reinstate(@CurrentAdmin() admin: AdminPrincipal, @Param('id', UuidParam) id: string): Promise<AdminDriverDetail> {
    return this.review.reinstate(admin, id);
  }
}
