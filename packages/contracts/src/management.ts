import { z } from 'zod';
import { ADMIN_ROLES, type AdminRole } from './enums.js';

/* ======================= Staff accounts (super admins only) ======================= */

export interface AdminStaffDto {
  id: string;
  email: string;
  displayName: string;
  role: AdminRole;
  scopeCountryIds: string[];
  scopeCityIds: string[];
  status: 'ACTIVE' | 'DISABLED';
  lastLoginAt: string | null;
  createdAt: string;
}

export const AdminCreateStaffSchema = z.object({
  email: z.email().max(254),
  displayName: z.string().trim().min(2).max(80),
  role: z.enum(ADMIN_ROLES),
  scopeCountryIds: z.array(z.uuid()).max(50).default([]),
  scopeCityIds: z.array(z.uuid()).max(200).default([]),
});
export type AdminCreateStaffInput = z.infer<typeof AdminCreateStaffSchema>;

export const AdminUpdateStaffSchema = z.object({
  displayName: z.string().trim().min(2).max(80).optional(),
  role: z.enum(ADMIN_ROLES).optional(),
  scopeCountryIds: z.array(z.uuid()).max(50).optional(),
  scopeCityIds: z.array(z.uuid()).max(200).optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
});
export type AdminUpdateStaffInput = z.infer<typeof AdminUpdateStaffSchema>;

/** Shown ONCE, when an account is created or its credentials are reset. Never stored in clear. */
export interface AdminStaffCredentials {
  staff: AdminStaffDto;
  temporaryPassword: string;
  otpauthUri: string;
}

export const AdminChangePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(12).max(256),
});
export type AdminChangePasswordInput = z.infer<typeof AdminChangePasswordSchema>;

/* ======================= Countries, cities and driver rules ======================= */

export interface AdminCountrySettingsDto {
  id: string;
  iso2: string;
  name: Record<string, string>;
  currency: string;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED';
  platformCommissionBps: number;
  /** Tax on the platform commission, in basis points (1 % = 100), included in the commission. Null = none. */
  vatBps: number | null;
}

export const AdminUpdateCountrySchema = z.object({
  status: z.enum(['DRAFT', 'ACTIVE', 'PAUSED']).optional(),
  platformCommissionBps: z.number().int().min(0).max(5000).optional(),
  vatBps: z.number().int().min(0).max(5000).nullable().optional(),
});
export type AdminUpdateCountryInput = z.infer<typeof AdminUpdateCountrySchema>;

export interface AdminCitySettingsDto {
  id: string;
  countryId: string;
  name: Record<string, string>;
  timezone: string;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED';
  categories: AdminCityCategoryDto[];
}

export interface AdminCityCategoryDto {
  vehicleCategoryId: string;
  code: string;
  enabled: boolean;
  sortOrder: number;
  maxVehicleAgeYears: number | null;
}

export const AdminUpdateCitySchema = z.object({
  status: z.enum(['DRAFT', 'ACTIVE', 'PAUSED']).optional(),
  timezone: z.string().min(1).max(64).optional(),
});
export type AdminUpdateCityInput = z.infer<typeof AdminUpdateCitySchema>;

export const AdminUpdateCityCategorySchema = z.object({
  enabled: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(100).optional(),
  maxVehicleAgeYears: z.number().int().min(0).max(50).nullable().optional(),
});
export type AdminUpdateCityCategoryInput = z.infer<typeof AdminUpdateCityCategorySchema>;

export interface AdminDocumentTypeDto {
  id: string;
  countryId: string;
  code: string;
  appliesTo: 'DRIVER' | 'VEHICLE';
  name: Record<string, string>;
  required: boolean;
  requiresExpiry: boolean;
  active: boolean;
  sortOrder: number;
}

export const AdminUpdateDocumentTypeSchema = z.object({
  required: z.boolean().optional(),
  requiresExpiry: z.boolean().optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(100).optional(),
});
export type AdminUpdateDocumentTypeInput = z.infer<typeof AdminUpdateDocumentTypeSchema>;

/* ======================= App-store review sign-in ======================= */

export interface ReviewAccessDto {
  id: string;
  phoneE164: string;
  label: string;
  expiresAt: string;
  disabledAt: string | null;
  lastUsedAt: string | null;
  useCount: number;
  createdAt: string;
}

export const CreateReviewAccessSchema = z.object({
  phone: z.string().trim().min(6).max(20),
  label: z.string().trim().min(2).max(80),
  days: z.number().int().min(1).max(90).default(30),
});
export type CreateReviewAccessInput = z.infer<typeof CreateReviewAccessSchema>;

/** The fixed sign-in code is shown ONCE, when the access is created. */
export interface ReviewAccessCreated {
  access: ReviewAccessDto;
  code: string;
}

/* ======================= Account deletion from the web ======================= */

export const WebDeletionStartSchema = z.object({
  phone: z.string().trim().min(6).max(20),
  locale: z.string().max(10).optional(),
});
export type WebDeletionStartInput = z.infer<typeof WebDeletionStartSchema>;

export const WebDeletionVerifySchema = z.object({
  phone: z.string().trim().min(6).max(20),
  code: z.string().regex(/^\d{6}$/),
});
export type WebDeletionVerifyInput = z.infer<typeof WebDeletionVerifySchema>;

export interface WebDeletionVerifyResponse {
  /** Single-use, valid for 10 minutes. */
  ticket: string;
  credits: { currency: string; amountMinor: number }[];
  /** A driver who still owes or is owed money must settle it with support first. */
  hasDriverBalance: boolean;
}

export const WebDeletionConfirmSchema = z.object({
  ticket: z.string().min(20).max(200),
  forfeitCredits: z.boolean().default(false),
});
export type WebDeletionConfirmInput = z.infer<typeof WebDeletionConfirmSchema>;
