/**
 * Stable machine-readable error codes. Clients translate these via @vrumbora/i18n
 * (key `errors.<CODE>`); the human `detail` text from the server is a fallback only.
 */
export const ErrorCode = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',

  PHONE_INVALID: 'PHONE_INVALID',
  COUNTRY_NOT_SUPPORTED: 'COUNTRY_NOT_SUPPORTED',
  OTP_COOLDOWN: 'OTP_COOLDOWN',
  OTP_INVALID: 'OTP_INVALID',
  OTP_EXPIRED: 'OTP_EXPIRED',
  OTP_TOO_MANY_ATTEMPTS: 'OTP_TOO_MANY_ATTEMPTS',
  REFRESH_TOKEN_INVALID: 'REFRESH_TOKEN_INVALID',
  SESSION_REVOKED: 'SESSION_REVOKED',
  ACCOUNT_SUSPENDED: 'ACCOUNT_SUSPENDED',

  WRONG_MODE: 'WRONG_MODE',
  DRIVER_NOT_APPROVED: 'DRIVER_NOT_APPROVED',
  DRIVER_SUSPENDED: 'DRIVER_SUSPENDED',
  ACTIVE_RIDE_IN_PROGRESS: 'ACTIVE_RIDE_IN_PROGRESS',

  ADMIN_INVALID_CREDENTIALS: 'ADMIN_INVALID_CREDENTIALS',
  ADMIN_SCOPE_DENIED: 'ADMIN_SCOPE_DENIED',

  LOCATION_NOT_SERVED: 'LOCATION_NOT_SERVED',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** RFC 7807 problem details as returned by every API error. */
export interface ProblemDetails {
  type: string;
  code: ErrorCode;
  status: number;
  title: string;
  detail?: string;
  params?: Record<string, unknown>;
  /** Field-level validation issues (VALIDATION_FAILED only). */
  issues?: { path: string; message: string }[];
  traceId?: string;
}
