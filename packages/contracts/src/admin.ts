import { z } from 'zod';
import { AdminRole } from './enums.js';

export const AdminLoginSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(12).max(256),
  totp: z.string().regex(/^\d{6}$/, 'TOTP code must have 6 digits'),
});
export type AdminLoginDto = z.infer<typeof AdminLoginSchema>;

export interface AdminMeResponse {
  id: string;
  email: string;
  displayName: string;
  role: AdminRole;
  scopeCountryIds: string[];
  scopeCityIds: string[];
}

export interface AdminLoginResponse {
  accessToken: string;
  expiresIn: number;
  admin: AdminMeResponse;
}
