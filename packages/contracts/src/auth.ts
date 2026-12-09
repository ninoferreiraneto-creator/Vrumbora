import { z } from 'zod';
import { APP_MODES, AppMode, DriverStatus, UserRole, UserStatus } from './enums.js';

/** Phone numbers are accepted in international format; the server normalizes to E.164. */
export const PhoneSchema = z
  .string()
  .trim()
  .min(6)
  .max(20)
  .regex(/^\+?[0-9 ()-]+$/, 'Invalid phone number format');

export const OtpRequestSchema = z.object({
  phone: PhoneSchema,
  locale: z.string().min(2).max(16).optional(),
});
export type OtpRequestDto = z.infer<typeof OtpRequestSchema>;

export const OtpRequestResponseSchema = z.object({
  phoneE164: z.string(),
  expiresInSec: z.number().int(),
  resendAfterSec: z.number().int(),
});
export type OtpRequestResponse = z.infer<typeof OtpRequestResponseSchema>;

export const DeviceIdSchema = z.string().min(8).max(128);

export const OtpVerifySchema = z.object({
  phone: PhoneSchema,
  code: z.string().regex(/^\d{6}$/, 'Code must have 6 digits'),
  deviceId: DeviceIdSchema,
});
export type OtpVerifyDto = z.infer<typeof OtpVerifySchema>;

export const RefreshSchema = z.object({
  refreshToken: z.string().min(20).max(512),
});
export type RefreshDto = z.infer<typeof RefreshSchema>;

export const SwitchModeSchema = z.object({ mode: z.enum(APP_MODES) });
export type SwitchModeDto = z.infer<typeof SwitchModeSchema>;

export interface MeResponse {
  id: string;
  phoneE164: string;
  firstName: string | null;
  lastName: string | null;
  preferredLocale: string | null;
  status: UserStatus;
  roles: UserRole[];
  activeMode: AppMode;
  /** Modes the server would currently allow this user to switch to. UX hint only. */
  availableModes: AppMode[];
  driver: { id: string; status: DriverStatus } | null;
  homeCountryIso2: string | null;
}

export interface AuthTokensResponse {
  accessToken: string;
  /** Access token lifetime in seconds. */
  expiresIn: number;
  refreshToken: string;
  user: MeResponse;
}

export const UpdateProfileSchema = z.object({
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().min(1).max(80).optional(),
  preferredLocale: z.string().min(2).max(16).optional(),
});
export type UpdateProfileDto = z.infer<typeof UpdateProfileSchema>;

/** Mode switch keeps the session's refresh token; only a new access token is issued. */
export interface ModeSwitchResponse {
  accessToken: string;
  expiresIn: number;
  user: MeResponse;
}
