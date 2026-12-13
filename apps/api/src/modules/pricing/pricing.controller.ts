import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  AdminRole,
  AppMode,
  CreatePricingRuleSchema,
  FareQuoteRequestSchema,
  PricingRuleInputSchema,
  SimulateFareSchema,
  type CreatePricingRule,
  type FareQuoteRequest,
  type FareQuoteResponse,
  type PricedCategoryDto,
  type PricingRuleDto,
  type PricingRuleInput,
  type SimulateFareInput,
  type SimulateFareResult,
} from '@vrumbora/contracts';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import {
  AdminOnly,
  CurrentAdmin,
  CurrentUser,
  RequireMode,
  type AdminPrincipal,
  type UserPrincipal,
} from '../../common/auth/auth-context.js';
import { UuidParam, ZodPipe } from '../../common/validation/zod.pipe.js';
import { PricingService } from './pricing.service.js';

/** Fare quotes: the server is the only place prices are computed. */
@Controller('fares')
export class FaresController {
  constructor(private readonly pricing: PricingService) {}

  @Post('quote')
  @HttpCode(200)
  @RequireMode(AppMode.PASSENGER)
  // Each quote may call a paid routing API: keep a person from hammering it.
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  quote(
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodPipe(FareQuoteRequestSchema)) dto: FareQuoteRequest,
  ): Promise<FareQuoteResponse> {
    return this.pricing.quote(user.userId, dto);
  }
}

const READERS = [AdminRole.OPS_MANAGER, AdminRole.FINANCE, AdminRole.ANALYST] as const;

/** Versioned price lists per city and category. Changing prices = new draft → activate. */
@AdminOnly(...READERS)
@Controller('admin/pricing-rules')
export class AdminPricingController {
  constructor(private readonly pricing: PricingService) {}

  @Get()
  list(
    @CurrentAdmin() admin: AdminPrincipal,
    @Query(new ZodPipe(z.object({ cityId: z.uuid() }))) q: { cityId: string },
  ): Promise<PricingRuleDto[]> {
    return this.pricing.listRules(admin, q.cityId);
  }

  @Get('categories')
  categories(
    @CurrentAdmin() admin: AdminPrincipal,
    @Query(new ZodPipe(z.object({ cityId: z.uuid() }))) q: { cityId: string },
  ): Promise<PricedCategoryDto[]> {
    return this.pricing.listCategories(admin, q.cityId);
  }

  @Post('simulate')
  @HttpCode(200)
  simulate(@Body(new ZodPipe(SimulateFareSchema)) dto: SimulateFareInput): SimulateFareResult {
    return this.pricing.simulate(dto);
  }

  @Post()
  @AdminOnly(AdminRole.OPS_MANAGER)
  create(
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodPipe(CreatePricingRuleSchema)) dto: CreatePricingRule,
  ): Promise<PricingRuleDto> {
    return this.pricing.createDraft(admin, dto);
  }

  @Patch(':id')
  @AdminOnly(AdminRole.OPS_MANAGER)
  update(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(z.object({ rule: PricingRuleInputSchema }))) dto: { rule: PricingRuleInput },
  ): Promise<PricingRuleDto> {
    return this.pricing.updateDraft(admin, id, dto.rule);
  }

  @Delete(':id')
  @HttpCode(204)
  @AdminOnly(AdminRole.OPS_MANAGER)
  async remove(@CurrentAdmin() admin: AdminPrincipal, @Param('id', UuidParam) id: string): Promise<void> {
    await this.pricing.deleteDraft(admin, id);
  }

  @Post(':id/activate')
  @HttpCode(200)
  @AdminOnly(AdminRole.OPS_MANAGER)
  activate(@CurrentAdmin() admin: AdminPrincipal, @Param('id', UuidParam) id: string): Promise<PricingRuleDto> {
    return this.pricing.activate(admin, id);
  }
}
