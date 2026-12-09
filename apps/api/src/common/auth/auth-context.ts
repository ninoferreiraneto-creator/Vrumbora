import {
  applyDecorators,
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { AdminRole, AppMode, UserRole } from '@vrumbora/contracts';
import type { Request } from 'express';

/** Claims of a mobile-app access token (audience `vrumbora-app`). */
export interface UserPrincipal {
  kind: 'user';
  userId: string;
  sessionId: string;
  roles: UserRole[];
  mode: AppMode;
  driverProfileId: string | null;
  countryIso2: string | null;
  tokenVersion: number;
}

/** Claims of an admin access token (audience `vrumbora-admin`). */
export interface AdminPrincipal {
  kind: 'admin';
  adminId: string;
  role: AdminRole;
  scopeCountryIds: string[];
  scopeCityIds: string[];
}

export type AuthenticatedRequest = Request & { principal?: UserPrincipal | AdminPrincipal };

export const AUTH_KIND_KEY = 'vrumbora:auth-kind';
export const REQUIRED_MODE_KEY = 'vrumbora:required-mode';
export const ADMIN_ROLES_KEY = 'vrumbora:admin-roles';

export type AuthKind = 'user' | 'admin' | 'public';

/** Route needs no authentication. Everything else requires a user token by default. */
export const Public = () => SetMetadata(AUTH_KIND_KEY, 'public' satisfies AuthKind);

/**
 * Route requires an admin token. An empty role list means any active admin;
 * SUPER_ADMIN always passes.
 */
export const AdminOnly = (...roles: AdminRole[]) =>
  applyDecorators(
    SetMetadata(AUTH_KIND_KEY, 'admin' satisfies AuthKind),
    SetMetadata(ADMIN_ROLES_KEY, roles),
  );

/** Route requires the session to be in the given mode (enforced server-side via token claim). */
export const RequireMode = (mode: AppMode) => SetMetadata(REQUIRED_MODE_KEY, mode);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): UserPrincipal => {
  const p = ctx.switchToHttp().getRequest<AuthenticatedRequest>().principal;
  if (p?.kind !== 'user') throw new Error('CurrentUser used on a route without user auth');
  return p;
});

export const CurrentAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext): AdminPrincipal => {
  const p = ctx.switchToHttp().getRequest<AuthenticatedRequest>().principal;
  if (p?.kind !== 'admin') throw new Error('CurrentAdmin used on a route without admin auth');
  return p;
});
