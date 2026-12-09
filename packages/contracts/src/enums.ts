/** Roles a mobile-app user account can hold. Admin staff use AdminRole instead. */
export const UserRole = { PASSENGER: 'PASSENGER', DRIVER: 'DRIVER' } as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];
export const USER_ROLES = Object.values(UserRole) as [UserRole, ...UserRole[]];

/** The mode a mobile session is currently operating in. Encoded in the access token. */
export const AppMode = { PASSENGER: 'PASSENGER', DRIVER: 'DRIVER' } as const;
export type AppMode = (typeof AppMode)[keyof typeof AppMode];
export const APP_MODES = Object.values(AppMode) as [AppMode, ...AppMode[]];

export const UserStatus = {
  ACTIVE: 'ACTIVE',
  SUSPENDED: 'SUSPENDED',
  BANNED: 'BANNED',
  DELETED: 'DELETED',
} as const;
export type UserStatus = (typeof UserStatus)[keyof typeof UserStatus];

export const DriverStatus = {
  DRAFT: 'DRAFT',
  PENDING_REVIEW: 'PENDING_REVIEW',
  CHANGES_REQUESTED: 'CHANGES_REQUESTED',
  APPROVED: 'APPROVED',
  SUSPENDED: 'SUSPENDED',
  REJECTED: 'REJECTED',
} as const;
export type DriverStatus = (typeof DriverStatus)[keyof typeof DriverStatus];

export const AdminRole = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  OPS_MANAGER: 'OPS_MANAGER',
  KYC_REVIEWER: 'KYC_REVIEWER',
  SUPPORT_AGENT: 'SUPPORT_AGENT',
  FINANCE: 'FINANCE',
  ANALYST: 'ANALYST',
} as const;
export type AdminRole = (typeof AdminRole)[keyof typeof AdminRole];
export const ADMIN_ROLES = Object.values(AdminRole) as [AdminRole, ...AdminRole[]];

export const GeoStatus = { DRAFT: 'DRAFT', ACTIVE: 'ACTIVE', PAUSED: 'PAUSED' } as const;
export type GeoStatus = (typeof GeoStatus)[keyof typeof GeoStatus];
