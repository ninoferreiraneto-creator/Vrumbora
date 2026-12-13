import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AdminPromoSchema,
  AdminRole,
  AppMode,
  ValidatePromoSchema,
  type AdminPromoDto,
  type AdminPromoInput,
  type PromoPreviewDto,
  type ValidatePromoInput,
} from '@vrumbora/contracts';
import { z } from 'zod';
import { AdminOnly, CurrentAdmin, CurrentUser, RequireMode, type AdminPrincipal, type UserPrincipal } from '../../common/auth/auth-context.js';
import { UuidParam, ZodPipe } from '../../common/validation/zod.pipe.js';
import { PromotionsService } from './promotions.service.js';

@RequireMode(AppMode.PASSENGER)
@Controller('promos')
export class PromotionsController {
  constructor(private readonly promos: PromotionsService) {}

  /** Check a code before requesting (rate-limited: codes must not be guessable by brute force). */
  @Post('validate')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  validate(@CurrentUser() user: UserPrincipal, @Body(new ZodPipe(ValidatePromoSchema)) dto: ValidatePromoInput): Promise<PromoPreviewDto> {
    return this.promos.preview(user.userId, dto.code, dto.quoteId);
  }
}

const ActiveSchema = z.object({ active: z.boolean() });

@AdminOnly(AdminRole.OPS_MANAGER, AdminRole.FINANCE)
@Controller('admin/promos')
export class AdminPromotionsController {
  constructor(private readonly promos: PromotionsService) {}

  @Get()
  list(@CurrentAdmin() admin: AdminPrincipal): Promise<AdminPromoDto[]> {
    return this.promos.list(admin);
  }

  @Post()
  create(@CurrentAdmin() admin: AdminPrincipal, @Body(new ZodPipe(AdminPromoSchema)) dto: AdminPromoInput): Promise<AdminPromoDto> {
    return this.promos.create(admin, dto);
  }

  @Patch(':id')
  setActive(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(ActiveSchema)) dto: z.infer<typeof ActiveSchema>,
  ): Promise<AdminPromoDto> {
    return this.promos.setActive(admin, id, dto.active);
  }
}
