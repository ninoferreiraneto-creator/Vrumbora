import { Injectable } from '@nestjs/common';
import {
  AppMode,
  ErrorCode,
  UserRole,
  UserStatus,
  type AuthTokensResponse,
  type MeResponse,
  type ModeSwitchResponse,
  type OtpVerifyDto,
  type UpdateProfileDto,
} from '@vrumbora/contracts';
import type { UserPrincipal } from '../../common/auth/auth-context.js';
import { AppError } from '../../common/errors/app-error.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { DriversFacade, type DriverSummary } from '../drivers/index.js';
import { RidesFacade } from '../rides/index.js';
import { OtpService } from './otp/otp.service.js';
import { SessionService, type ClientMeta, type SessionRecord } from './session.service.js';
import { TokenService } from './token.service.js';
import { UsersRepository, type UserRecord } from './users.repository.js';

interface UserContext {
  user: UserRecord;
  roles: UserRole[];
  driver: DriverSummary | null;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly otp: OtpService,
    private readonly users: UsersRepository,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService,
    private readonly drivers: DriversFacade,
    private readonly rides: RidesFacade,
    private readonly events: DomainEventBus,
  ) {}

  async verifyOtp(dto: OtpVerifyDto, meta: ClientMeta): Promise<AuthTokensResponse> {
    const phone = await this.otp.verify(dto.phone, dto.code);
    const { user } = await this.users.findOrCreateByPhone({
      phoneE164: phone.e164,
      countryId: phone.country.id,
      locale: phone.country.defaultLocale,
    });
    this.assertActive(user);
    const { session, refreshToken } = await this.sessions.create(user.id, dto.deviceId, meta);
    // Every login starts in Passenger Mode; Driver Mode is an explicit, re-checked switch.
    return this.buildTokens(session, refreshToken);
  }

  async refresh(refreshToken: string): Promise<AuthTokensResponse> {
    const { session, refreshToken: next } = await this.sessions.rotate(refreshToken);
    return this.buildTokens(session, next);
  }

  async logout(principal: UserPrincipal): Promise<void> {
    await this.sessions.revoke(principal.sessionId, principal.userId, 'LOGOUT');
  }

  async me(principal: UserPrincipal): Promise<MeResponse> {
    const ctx = await this.loadContext(principal.userId);
    return this.toMe(ctx, principal.mode);
  }

  async updateProfile(principal: UserPrincipal, dto: UpdateProfileDto): Promise<MeResponse> {
    await this.users.updateProfile(principal.userId, dto);
    return this.me(principal);
  }

  /**
   * The only way into Driver Mode. Eligibility is re-read from the database (not cache)
   * and the new mode is persisted on the session, then embedded in a new access token.
   */
  async switchMode(principal: UserPrincipal, mode: AppMode): Promise<ModeSwitchResponse> {
    if (await this.rides.hasActiveRide(principal.userId, principal.mode)) {
      throw new AppError(ErrorCode.ACTIVE_RIDE_IN_PROGRESS);
    }
    const ctx = await this.loadContext(principal.userId, { fresh: true });
    this.assertActive(ctx.user);
    if (mode === AppMode.DRIVER) this.assertDriverEligible(ctx);

    await this.sessions.setMode(principal.sessionId, mode);
    await this.users.setLastActiveMode(principal.userId, mode);
    this.events.publish('user.mode_changed', {
      userId: principal.userId,
      sessionId: principal.sessionId,
      mode,
    });
    const accessToken = await this.issueFor(ctx, principal.sessionId, mode);
    return {
      accessToken,
      expiresIn: this.tokens.accessTtlSec,
      user: this.toMe(ctx, mode),
    };
  }

  private async buildTokens(session: SessionRecord, refreshToken: string): Promise<AuthTokensResponse> {
    const ctx = await this.loadContext(session.userId);
    this.assertActive(ctx.user);
    let mode = session.activeMode;
    if (mode === AppMode.DRIVER && !this.isDriverEligible(ctx)) {
      // Approval was revoked since the last token: silently fall back to Passenger Mode.
      mode = AppMode.PASSENGER;
      await this.sessions.setMode(session.id, mode);
    }
    const accessToken = await this.issueFor(ctx, session.id, mode);
    return {
      accessToken,
      expiresIn: this.tokens.accessTtlSec,
      refreshToken,
      user: this.toMe(ctx, mode),
    };
  }

  private issueFor(ctx: UserContext, sessionId: string, mode: AppMode): Promise<string> {
    return this.tokens.issueAccessToken({
      userId: ctx.user.id,
      sessionId,
      roles: ctx.roles,
      mode,
      driverProfileId: mode === AppMode.DRIVER ? (ctx.driver?.driverProfileId ?? null) : null,
      countryIso2: ctx.user.homeCountryIso2,
      tokenVersion: ctx.user.tokenVersion,
    });
  }

  private async loadContext(userId: string, opts: { fresh?: boolean } = {}): Promise<UserContext> {
    const user = await this.users.findById(userId);
    if (!user) throw new AppError(ErrorCode.UNAUTHENTICATED);
    const [roles, driver] = await Promise.all([
      this.users.getActiveRoles(userId),
      opts.fresh ? this.drivers.getDriverSummaryFresh(userId) : this.drivers.getDriverSummary(userId),
    ]);
    return { user, roles, driver };
  }

  private isDriverEligible(ctx: UserContext): boolean {
    return ctx.roles.includes(UserRole.DRIVER) && this.drivers.isApproved(ctx.driver);
  }

  private assertDriverEligible(ctx: UserContext): void {
    if (ctx.driver?.status === 'SUSPENDED') throw new AppError(ErrorCode.DRIVER_SUSPENDED);
    if (!this.isDriverEligible(ctx)) throw new AppError(ErrorCode.DRIVER_NOT_APPROVED);
  }

  private assertActive(user: UserRecord): void {
    if (user.status !== UserStatus.ACTIVE) throw new AppError(ErrorCode.ACCOUNT_SUSPENDED);
  }

  private toMe(ctx: UserContext, activeMode: AppMode): MeResponse {
    return {
      id: ctx.user.id,
      phoneE164: ctx.user.phoneE164,
      firstName: ctx.user.firstName,
      lastName: ctx.user.lastName,
      preferredLocale: ctx.user.preferredLocale,
      status: ctx.user.status,
      roles: ctx.roles,
      activeMode,
      availableModes: this.isDriverEligible(ctx)
        ? [AppMode.PASSENGER, AppMode.DRIVER]
        : [AppMode.PASSENGER],
      driver: ctx.driver ? { id: ctx.driver.driverProfileId, status: ctx.driver.status } : null,
      homeCountryIso2: ctx.user.homeCountryIso2,
    };
  }
}
