import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AdminLoginSchema,
  AdminRole,
  type AdminLoginDto,
  type AdminLoginResponse,
  type AdminMeResponse,
} from '@vrumbora/contracts';
import type { Request } from 'express';
import {
  AdminOnly,
  CurrentAdmin,
  Public,
  type AdminPrincipal,
} from '../../common/auth/auth-context.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { ConfigFacade } from '../config/index.js';
import { AdminAuthService } from './admin-auth.service.js';

/**
 * SUPER_ADMIN sees everything. Other admins see only their assigned countries; an empty
 * country scope means nothing (deny by default). An empty city scope means every city
 * within the assigned countries.
 */
function scopeOf(admin: AdminPrincipal) {
  if (admin.role === AdminRole.SUPER_ADMIN) return { countries: null, cities: null };
  return {
    countries: admin.scopeCountryIds,
    cities: admin.scopeCityIds.length === 0 ? null : admin.scopeCityIds,
  };
}

@Controller('admin')
export class AdminController {
  constructor(
    private readonly auth: AdminAuthService,
    private readonly config: ConfigFacade,
  ) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('auth/login')
  @HttpCode(200)
  login(
    @Body(new ZodPipe(AdminLoginSchema)) dto: AdminLoginDto,
    @Req() req: Request,
  ): Promise<AdminLoginResponse> {
    return this.auth.login(dto, req.ip);
  }

  @AdminOnly()
  @Get('me')
  me(@CurrentAdmin() admin: AdminPrincipal): Promise<AdminMeResponse> {
    return this.auth.me(admin.adminId);
  }

  @AdminOnly()
  @Get('countries')
  countries(@CurrentAdmin() admin: AdminPrincipal) {
    return this.config.listCountries(scopeOf(admin).countries);
  }

  @AdminOnly()
  @Get('cities')
  cities(@CurrentAdmin() admin: AdminPrincipal) {
    const scope = scopeOf(admin);
    return this.config.listCities(scope.countries, scope.cities);
  }
}
