import { Body, Controller, Get, Header, HttpCode, Param, Post, Req } from '@nestjs/common';
import { AdminRole, CreateReviewAccessSchema, type CreateReviewAccessInput, type ReviewAccessCreated, type ReviewAccessDto } from '@vrumbora/contracts';
import type { Request } from 'express';
import { AdminOnly, CurrentAdmin, type AdminPrincipal } from '../../common/auth/auth-context.js';
import { UuidParam, ZodPipe } from '../../common/validation/zod.pipe.js';
import { OtpService } from './otp/otp.service.js';
import { ReviewAccessService } from './otp/review-access.service.js';

/** App-store reviewer sign-in. Super admins only. */
@AdminOnly(AdminRole.SUPER_ADMIN)
@Controller('admin/review-access')
export class ReviewAccessController {
  constructor(
    private readonly review: ReviewAccessService,
    private readonly otp: OtpService,
  ) {}

  @Get()
  list(): Promise<ReviewAccessDto[]> {
    return this.review.list();
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  async create(
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodPipe(CreateReviewAccessSchema)) dto: CreateReviewAccessInput,
    @Req() req: Request,
  ): Promise<ReviewAccessCreated> {
    // Same number rules as sign-in: valid mobile number in a country VRUMBORA serves.
    const { e164 } = await this.otp.normalizePhone(dto.phone);
    return this.review.create(admin, e164, dto, req.ip);
  }

  @Post(':id/disable')
  @HttpCode(200)
  disable(@CurrentAdmin() admin: AdminPrincipal, @Param('id', UuidParam) id: string, @Req() req: Request): Promise<ReviewAccessDto> {
    return this.review.disable(admin, id, req.ip);
  }
}
