import type {
  AuthTokensResponse,
  BootstrapResponse,
  ErrorCode,
  MeResponse,
  ModeSwitchResponse,
  OtpRequestResponse,
  ProblemDetails,
} from '@vrumbora/contracts';
import { AppMode } from '@vrumbora/contracts';
import { API_URL, APP_VERSION } from './config';
import { secureStorage } from './secure-storage';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK_ERROR',
    readonly problem?: ProblemDetails,
  ) {
    super(problem?.detail ?? code);
  }
}

type Listener = (tokens: AuthTokensResponse | null) => void;

/**
 * Thin typed client. Holds the access token in memory, refreshes it once on 401
 * (single-flight so parallel requests share one refresh), and notifies the session
 * layer when the session ends.
 */
class ApiClient {
  private accessToken: string | null = null;
  private refreshing: Promise<boolean> | null = null;
  private locale = 'en';
  private onSessionEnded: Listener = () => undefined;

  setLocale(locale: string) {
    this.locale = locale;
  }

  setAccessToken(token: string | null) {
    this.accessToken = token;
  }

  getAccessToken() {
    return this.accessToken;
  }

  onSessionEnd(listener: Listener) {
    this.onSessionEnded = listener;
  }

  private async raw<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${API_URL}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'Accept-Language': this.locale,
          'X-App-Version': APP_VERSION,
          ...(auth && this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, 'NETWORK_ERROR');
    }
    if (res.status === 204) return undefined as T;
    const json = (await res.json().catch(() => undefined)) as unknown;
    if (!res.ok) {
      const problem = json as ProblemDetails | undefined;
      throw new ApiError(res.status, problem?.code ?? 'INTERNAL_ERROR', problem);
    }
    return json as T;
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    try {
      return await this.raw<T>(method, path, body);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && (await this.tryRefresh())) {
        return this.raw<T>(method, path, body);
      }
      throw e;
    }
  }

  /** Returns true if a new access token was obtained. */
  async tryRefresh(): Promise<boolean> {
    this.refreshing ??= (async () => {
      const refreshToken = await secureStorage.getRefreshToken();
      if (!refreshToken) return false;
      try {
        const tokens = await this.raw<AuthTokensResponse>('POST', '/v1/auth/refresh', { refreshToken }, false);
        await this.storeTokens(tokens);
        return true;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          await this.clearTokens();
          this.onSessionEnded(null);
        }
        return false;
      }
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  async storeTokens(tokens: AuthTokensResponse) {
    this.accessToken = tokens.accessToken;
    await secureStorage.setRefreshToken(tokens.refreshToken);
  }

  async clearTokens() {
    this.accessToken = null;
    await secureStorage.clearRefreshToken();
  }

  // --- Endpoints -----------------------------------------------------------
  bootstrap(lat: number, lng: number) {
    return this.raw<BootstrapResponse>('GET', `/v1/config/bootstrap?lat=${lat}&lng=${lng}`, undefined, false);
  }
  requestOtp(phone: string) {
    return this.raw<OtpRequestResponse>('POST', '/v1/auth/otp/request', { phone, locale: this.locale }, false);
  }
  async verifyOtp(phone: string, code: string) {
    const deviceId = await secureStorage.getDeviceId();
    const tokens = await this.raw<AuthTokensResponse>('POST', '/v1/auth/otp/verify', { phone, code, deviceId }, false);
    await this.storeTokens(tokens);
    return tokens;
  }
  me() {
    return this.request<MeResponse>('GET', '/v1/me');
  }
  async switchMode(mode: AppMode) {
    const res = await this.request<ModeSwitchResponse>('POST', '/v1/me/mode', { mode });
    this.accessToken = res.accessToken;
    return res;
  }
  async logout() {
    await this.request<void>('POST', '/v1/auth/logout').catch(() => undefined);
    await this.clearTokens();
  }
}

export const api = new ApiClient();
export { AppMode };
