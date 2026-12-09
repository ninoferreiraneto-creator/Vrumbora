import { ErrorCode } from '@vrumbora/contracts';

const DEFAULT_STATUS: Partial<Record<ErrorCode, number>> = {
  VALIDATION_FAILED: 422,
  UNAUTHENTICATED: 401,
  REFRESH_TOKEN_INVALID: 401,
  SESSION_REVOKED: 401,
  ADMIN_INVALID_CREDENTIALS: 401,
  OTP_INVALID: 401,
  OTP_EXPIRED: 401,
  FORBIDDEN: 403,
  WRONG_MODE: 403,
  DRIVER_NOT_APPROVED: 403,
  DRIVER_SUSPENDED: 403,
  ACCOUNT_SUSPENDED: 403,
  ADMIN_SCOPE_DENIED: 403,
  NOT_FOUND: 404,
  ACTIVE_RIDE_IN_PROGRESS: 409,
  RATE_LIMITED: 429,
  OTP_COOLDOWN: 429,
  OTP_TOO_MANY_ATTEMPTS: 429,
  PHONE_INVALID: 422,
  COUNTRY_NOT_SUPPORTED: 422,
};

/** Domain error carrying a stable code the clients translate. */
export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message?: string,
    readonly params?: Record<string, unknown>,
    status?: number,
  ) {
    super(message ?? code);
    this.name = 'AppError';
    this.status = status ?? DEFAULT_STATUS[code] ?? 400;
  }
}
