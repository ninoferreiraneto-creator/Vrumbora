import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AdminChangePasswordSchema,
  AdminCreateStaffSchema,
  AdminRole,
  AdminUpdateStaffSchema,
  type AdminChangePasswordInput,
  type AdminCreateStaffInput,
  type AdminStaffCredentials,
  type AdminStaffDto,
  type AdminUpdateStaffInput,
} from '@vrumbora/contracts';
import type { Request } from 'express';
import { AdminOnly, CurrentAdmin, type AdminPrincipal } from '../../common/auth/auth-context.js';
import { UuidParam, ZodPipe } from '../../common/validation/zod.pipe.js';
import { StaffService } from './staff.service.js';

@AdminOnly(AdminRole.SUPER_ADMIN)
@Controller('admin/staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  list(): Promise<AdminStaffDto[]> {
    return this.staff.list();
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  create(
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodPipe(AdminCreateStaffSchema)) dto: AdminCreateStaffInput,
    @Req() req: Request,
  ): Promise<AdminStaffCredentials> {
    return this.staff.create(admin, dto, req.ip);
  }

  @Patch(':id')
  update(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(AdminUpdateStaffSchema)) dto: AdminUpdateStaffInput,
    @Req() req: Request,
  ): Promise<AdminStaffDto> {
    return this.staff.update(admin, id, dto, req.ip);
  }

  @Post(':id/reset-credentials')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  reset(@CurrentAdmin() admin: AdminPrincipal, @Param('id', UuidParam) id: string, @Req() req: Request): Promise<AdminStaffCredentials> {
    return this.staff.resetCredentials(admin, id, req.ip);
  }
}

/** Every admin can change their own password. */
@AdminOnly()
@Controller('admin/me')
export class AdminSelfController {
  constructor(private readonly staff: StaffService) {}

  @Post('password')
  @HttpCode(204)
  @Throttle({ default: { limit: 5, ttl: 15 * 60_000 } })
  async changePassword(
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodPipe(AdminChangePasswordSchema)) dto: AdminChangePasswordInput,
    @Req() req: Request,
  ): Promise<void> {
    await this.staff.changeOwnPassword(admin, dto, req.ip);
  }
}
