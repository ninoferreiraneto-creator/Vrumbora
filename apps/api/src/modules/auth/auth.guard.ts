import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  AdminRole,
  AppMode,
  ErrorCode,
  UserStatus,
} from '@vrumbora/contracts';
import type { Redis } from 'ioredis';
import {
  ADMIN_ROLES_KEY,
  AUTH_KIND_KEY,
  REQUIRED_MODE_KEY,
  type AdminPrincipal,
  type AuthenticatedRequest,
  type AuthKind,
  type UserPrincipal,
} from '../../common/auth/auth-context.js';
import { ADMIN_AUDIENCE, JwtService } from '../../common/auth/jwt.service.js';
import { AppError } from '../../common/errors/app-error.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';
import { DriversFacade } from '../drivers/index.js';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';

/** Redis key set when an admin account is disabled, making its tokens fail at once. */
export const adminRevokedKey = (adminId: string) => `admin:revoked:${adminId}`;

/**
 * Global guard: every route requires a valid *user* token unless marked @Public()
 * or @AdminOnly(). Layers, in order:
 *   1. signature / issuer / audience / expiry
 *   2. session not revoked, token version current, account active
 *   3. @RequireMode: token mode must match
 *   4. Driver Mode: driver still APPROVED (cached ≤60 s, invalidated on change)
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly jwt: JwtService,
    private readonly sessions: SessionService,
    private readonly drivers: DriversFacade,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true; // WebSocket auth is done at handshake.
    const targets = [ctx.getHandler(), ctx.getClass()];
    const kind = this.reflector.getAllAndOverride<AuthKind>(AUTH_KIND_KEY, targets) ?? 'user';
    if (kind === 'public') return true;

    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = extractBearer(req.headers.authorization);
    if (!token) throw new AppError(ErrorCode.UNAUTHENTICATED);

    if (kind === 'admin') {
      req.principal = await this.authenticateAdmin(
        token,
        this.reflector.getAllAndOverride<AdminRole[]>(ADMIN_ROLES_KEY, targets) ?? [],
      );
      return true;
    }

    const principal = await this.authenticateUser(token);
    const requiredMode = this.reflector.getAllAndOverride<AppMode>(REQUIRED_MODE_KEY, targets);
    if (requiredMode && principal.mode !== requiredMode) {
      throw new AppError(ErrorCode.WRONG_MODE, undefined, { requiredMode });
    }
    if (principal.mode === AppMode.DRIVER && requiredMode === AppMode.DRIVER) {
      const driver = await this.drivers.getDriverSummary(principal.userId);
      if (driver?.status === 'SUSPENDED') throw new AppError(ErrorCode.DRIVER_SUSPENDED);
      if (!this.drivers.isApproved(driver)) throw new AppError(ErrorCode.DRIVER_NOT_APPROVED);
    }
    req.principal = principal;
    return true;
  }

  /** Shared with the WebSocket gateway. */
  async authenticateUser(token: string): Promise<UserPrincipal> {
    let principal: UserPrincipal;
    try {
      principal = await this.tokens.verifyAccessToken(token);
    } catch {
      throw new AppError(ErrorCode.UNAUTHENTICATED);
    }
    if (await this.sessions.isRevoked(principal.sessionId)) {
      throw new AppError(ErrorCode.SESSION_REVOKED);
    }
    const state = await this.sessions.getUserAuthState(principal.userId);
    if (!state || state.tokenVersion !== principal.tokenVersion) {
      throw new AppError(ErrorCode.SESSION_REVOKED);
    }
    if (state.status !== UserStatus.ACTIVE) throw new AppError(ErrorCode.ACCOUNT_SUSPENDED);
    return principal;
  }

  private async authenticateAdmin(token: string, roles: AdminRole[]): Promise<AdminPrincipal> {
    let claims: { sub: string; role: AdminRole; sc: string[]; sci: string[] };
    try {
      claims = await this.jwt.verify(token, ADMIN_AUDIENCE);
    } catch {
      throw new AppError(ErrorCode.UNAUTHENTICATED);
    }
    if (await this.redis.exists(adminRevokedKey(claims.sub))) {
      throw new AppError(ErrorCode.SESSION_REVOKED);
    }
    if (roles.length && claims.role !== AdminRole.SUPER_ADMIN && !roles.includes(claims.role)) {
      throw new AppError(ErrorCode.FORBIDDEN);
    }
    return {
      kind: 'admin',
      adminId: claims.sub,
      role: claims.role,
      scopeCountryIds: claims.sc ?? [],
      scopeCityIds: claims.sci ?? [],
    };
  }
}

export function extractBearer(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, value] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && value ? value : null;
}
