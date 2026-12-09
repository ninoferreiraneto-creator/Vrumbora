import { Body, Controller, Get, HttpCode, Patch, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  OtpRequestSchema,
  OtpVerifySchema,
  RefreshSchema,
  SwitchModeSchema,
  UpdateProfileSchema,
  type AuthTokensResponse,
  type MeResponse,
  type ModeSwitchResponse,
  type OtpRequestDto,
  type OtpRequestResponse,
  type OtpVerifyDto,
  type RefreshDto,
  type SwitchModeDto,
  type UpdateProfileDto,
} from '@vrumbora/contracts';
import type { Request } from 'express';
import { CurrentUser, Public, type UserPrincipal } from '../../common/auth/auth-context.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { AuthService } from './auth.service.js';
import { OtpService } from './otp/otp.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly otp: OtpService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('otp/request')
  @HttpCode(200)
  requestOtp(@Body(new ZodPipe(OtpRequestSchema)) dto: OtpRequestDto): Promise<OtpRequestResponse> {
    return this.otp.request(dto.phone, dto.locale);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('otp/verify')
  @HttpCode(200)
  verifyOtp(
    @Body(new ZodPipe(OtpVerifySchema)) dto: OtpVerifyDto,
    @Req() req: Request,
  ): Promise<AuthTokensResponse> {
    return this.auth.verifyOtp(dto, { ip: req.ip, userAgent: req.headers['user-agent'] });
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  refresh(@Body(new ZodPipe(RefreshSchema)) dto: RefreshDto): Promise<AuthTokensResponse> {
    return this.auth.refresh(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentUser() user: UserPrincipal): Promise<void> {
    await this.auth.logout(user);
  }
}

@Controller('me')
export class MeController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  me(@CurrentUser() user: UserPrincipal): Promise<MeResponse> {
    return this.auth.me(user);
  }

  @Patch()
  update(
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodPipe(UpdateProfileSchema)) dto: UpdateProfileDto,
  ): Promise<MeResponse> {
    return this.auth.updateProfile(user, dto);
  }

  @Post('mode')
  @HttpCode(200)
  switchMode(
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodPipe(SwitchModeSchema)) dto: SwitchModeDto,
  ): Promise<ModeSwitchResponse> {
    return this.auth.switchMode(user, dto.mode);
  }
}
