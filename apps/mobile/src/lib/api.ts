import type {
  CreateTicketInput,
  PromoPreviewDto,
  SupportTicketDto,
  ChangeTransferDto,
  DriverLedgerDto,
  ProposeChangeInput,
  WalletDto,
  WalletTransactionsResponse,
  CreateTripShareInput,
  MyIncidentDto,
  NotificationListResponse,
  RateRideInput,
  RatingDto,
  RegisterDeviceInput,
  ReportIncidentInput,
  SafetySettingsDto,
  TripShareDto,
  ActiveRideResponse,
  CreateRideInput,
  CreateTrustedContactInput,
  DriverPreferencesDto,
  DriverPreferencesInput,
  FavoriteDriverDto,
  FavoriteShareDto,
  TrustedCircleResponse,
  TrustedContactDto,
  UpdateTrustedContactInput,
  DriverAvailabilityDto,
  FareQuoteRequest,
  FareQuoteResponse,
  LatLng,
  LocationPoint,
  RideDto,
  RideOfferDto,
  RideRequestDto,
  AddVehicleDto,
  AuthTokensResponse,
  DocumentUploadTicket,
  DriverApplicationDto,
  DriverDocumentDto,
  RequestDocumentUploadDto,
  ServedCityDto,
  VehicleDto,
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
  updateProfile(patch: { firstName?: string; lastName?: string }) {
    return this.request<MeResponse>('PATCH', '/v1/me', patch);
  }

  // Driver application (KYC)
  servedCities() {
    return this.raw<ServedCityDto[]>('GET', '/v1/config/cities', undefined, false);
  }
  driverApplication() {
    return this.request<DriverApplicationDto>('GET', '/v1/driver-application');
  }
  startDriverApplication(cityId: string) {
    return this.request<DriverApplicationDto>('POST', '/v1/driver-application', { cityId });
  }
  addVehicle(dto: AddVehicleDto) {
    return this.request<VehicleDto>('POST', '/v1/driver-application/vehicles', dto);
  }
  submitDriverApplication() {
    return this.request<DriverApplicationDto>('POST', '/v1/driver-application/submit');
  }

  // Fares & rides (Passenger Mode)
  quote(body: FareQuoteRequest) {
    return this.request<FareQuoteResponse>('POST', '/v1/fares/quote', body);
  }
  requestRide(body: CreateRideInput) {
    return this.request<RideDto>('POST', '/v1/rides', body);
  }
  /** The active ride of the current mode (passenger or driver side). */
  activeRide() {
    return this.request<ActiveRideResponse>('GET', '/v1/rides/active');
  }
  ride(id: string) {
    return this.request<RideDto>('GET', `/v1/rides/${id}`);
  }
  cancelRide(id: string, reason?: string) {
    return this.request<RideDto>('POST', `/v1/rides/${id}/cancel`, reason ? { reason } : {});
  }
  skipPriority(id: string) {
    return this.request<RideDto>('POST', `/v1/rides/${id}/skip-priority`);
  }
  saveFavorite(rideId: string) {
    return this.request<FavoriteDriverDto>('POST', `/v1/rides/${rideId}/favorite`);
  }

  // Trusted network
  favorites() {
    return this.request<FavoriteDriverDto[]>('GET', '/v1/favorites');
  }
  removeFavorite(id: string) {
    return this.request<void>('DELETE', `/v1/favorites/${id}`);
  }
  shareFavorite(id: string, trustedContactId: string) {
    return this.request<void>('POST', `/v1/favorites/${id}/shares`, { trustedContactId });
  }
  favoriteShares() {
    return this.request<FavoriteShareDto[]>('GET', '/v1/favorite-shares');
  }
  respondShare(id: string, accept: boolean) {
    return this.request<void>('POST', `/v1/favorite-shares/${id}/respond`, { accept });
  }
  trustedCircle() {
    return this.request<TrustedCircleResponse>('GET', '/v1/trusted-contacts');
  }
  addTrustedContact(body: CreateTrustedContactInput) {
    return this.request<TrustedContactDto>('POST', '/v1/trusted-contacts', body);
  }
  updateTrustedContact(id: string, body: UpdateTrustedContactInput) {
    return this.request<TrustedContactDto>('PATCH', `/v1/trusted-contacts/${id}`, body);
  }
  removeTrustedContact(id: string) {
    return this.request<void>('DELETE', `/v1/trusted-contacts/${id}`);
  }
  respondInvitation(id: string, accept: boolean) {
    return this.request<void>('POST', `/v1/trusted-contacts/${id}/respond`, { accept });
  }
  driverPreferences() {
    return this.request<DriverPreferencesDto>('GET', '/v1/driver/preferences');
  }
  setDriverPreferences(body: DriverPreferencesInput) {
    return this.request<DriverPreferencesDto>('PATCH', '/v1/driver/preferences', body);
  }

  raiseOffer(id: string, amountMinor: number) {
    return this.request<RideDto>('POST', `/v1/rides/${id}/offer`, { amountMinor });
  }
  rideOffers(id: string) {
    return this.request<RideOfferDto[]>('GET', `/v1/rides/${id}/offers`);
  }
  acceptOffer(id: string, offerId: string) {
    return this.request<RideDto>('POST', `/v1/rides/${id}/offers/${offerId}/accept`);
  }
  declineOffer(id: string, offerId: string) {
    return this.request<void>('POST', `/v1/rides/${id}/offers/${offerId}/decline`);
  }

  // Driver Mode: availability, location, requests, trip
  driverAvailability() {
    return this.request<DriverAvailabilityDto>('GET', '/v1/driver/availability');
  }
  setAvailability(online: boolean, location?: LatLng) {
    return this.request<DriverAvailabilityDto>('POST', '/v1/driver/availability', { online, ...(location ? { location } : {}) });
  }
  pushLocations(points: LocationPoint[]) {
    return this.request<{ online: boolean; accepted: number }>('POST', '/v1/driver/location', { points });
  }
  rideRequests() {
    return this.request<RideRequestDto[]>('GET', '/v1/driver/ride-requests');
  }
  acceptRequest(rideId: string) {
    return this.request<RideDto>('POST', `/v1/driver/ride-requests/${rideId}/accept`);
  }
  counterRequest(rideId: string, amountMinor: number) {
    return this.request<RideRequestDto>('POST', `/v1/driver/ride-requests/${rideId}/counter`, { amountMinor });
  }
  declineRequest(rideId: string) {
    return this.request<void>('POST', `/v1/driver/ride-requests/${rideId}/decline`);
  }
  driverRideStep(rideId: string, step: 'arrived' | 'start' | 'complete', pin?: string) {
    return this.request<RideDto>('POST', `/v1/driver/rides/${rideId}/${step}`, pin ? { pin } : undefined);
  }

  // ---- Ratings, safety, sharing, inbox (Phase 8) ----
  rateRide(rideId: string, as: 'PASSENGER' | 'DRIVER', body: RateRideInput) {
    return this.request<RatingDto>('POST', as === 'DRIVER' ? `/v1/driver/rides/${rideId}/rating` : `/v1/rides/${rideId}/rating`, body);
  }
  sos(body: { rideId?: string; location?: LatLng }) {
    return this.request<MyIncidentDto>('POST', '/v1/safety/sos', body);
  }
  sosLocation(id: string, location: LatLng) {
    return this.request<void>('POST', `/v1/safety/sos/${id}/location`, { location });
  }
  markSafe(id: string) {
    return this.request<MyIncidentDto>('POST', `/v1/safety/sos/${id}/safe`);
  }
  reportIncident(body: ReportIncidentInput) {
    return this.request<MyIncidentDto>('POST', '/v1/safety/incidents', body);
  }
  myIncidents() {
    return this.request<MyIncidentDto[]>('GET', '/v1/safety/incidents');
  }
  safetySettings() {
    return this.request<SafetySettingsDto>('GET', '/v1/safety/settings');
  }
  setSafetySettings(body: SafetySettingsDto) {
    return this.request<SafetySettingsDto>('PATCH', '/v1/safety/settings', body);
  }
  shareTrip(rideId: string, body: CreateTripShareInput) {
    return this.request<TripShareDto>('POST', `/v1/rides/${rideId}/shares`, body);
  }
  revokeShare(rideId: string, shareId: string) {
    return this.request<void>('POST', `/v1/rides/${rideId}/shares/${shareId}/revoke`);
  }
  notifications(cursor?: string) {
    return this.request<NotificationListResponse>('GET', `/v1/notifications${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`);
  }
  readNotification(id: string) {
    return this.request<void>('POST', `/v1/notifications/${id}/read`);
  }
  readAllNotifications() {
    return this.request<void>('POST', '/v1/notifications/read-all');
  }
  registerDevice(body: RegisterDeviceInput) {
    return this.request<void>('POST', '/v1/notifications/devices', body);
  }
  unregisterDevice(token: string) {
    return this.request<void>('POST', '/v1/notifications/devices/remove', { token });
  }
  // ---- Wallet, credits and change (Phase 7) ----
  wallet() {
    return this.request<WalletDto>('GET', '/v1/wallet');
  }
  walletTransactions(cursor?: string) {
    return this.request<WalletTransactionsResponse>('GET', `/v1/wallet/transactions${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`);
  }
  confirmChange(id: string) {
    return this.request<ChangeTransferDto>('POST', `/v1/wallet/changes/${id}/confirm`);
  }
  disputeChange(id: string, reason?: string) {
    return this.request<ChangeTransferDto>('POST', `/v1/wallet/changes/${id}/dispute`, reason ? { reason } : {});
  }
  setRidePayment(rideId: string, applyCredits: boolean) {
    return this.request<RideDto>('POST', `/v1/rides/${rideId}/payment`, { applyCredits });
  }
  driverLedger() {
    return this.request<DriverLedgerDto>('GET', '/v1/driver/ledger');
  }
  proposeChange(rideId: string, body: ProposeChangeInput) {
    return this.request<ChangeTransferDto>('POST', `/v1/driver/rides/${rideId}/change`, body);
  }

  validatePromo(code: string, quoteId?: string) {
    return this.request<PromoPreviewDto>('POST', '/v1/promos/validate', quoteId ? { code, quoteId } : { code });
  }

  supportTickets() {
    return this.request<SupportTicketDto[]>('GET', '/v1/support/tickets');
  }
  supportTicket(id: string) {
    return this.request<SupportTicketDto>('GET', `/v1/support/tickets/${id}`);
  }
  createTicket(body: CreateTicketInput) {
    return this.request<SupportTicketDto>('POST', '/v1/support/tickets', body);
  }
  replyTicket(id: string, body: string) {
    return this.request<SupportTicketDto>('POST', `/v1/support/tickets/${id}/messages`, { body });
  }
  closeTicket(id: string) {
    return this.request<SupportTicketDto>('POST', `/v1/support/tickets/${id}/close`);
  }

  exportMyData() {
    return this.request<Record<string, unknown>>('GET', '/v1/me/export');
  }
  deleteAccount(confirm: string, forfeitCredits = false) {
    return this.request<void>('POST', '/v1/me/delete', { confirm, forfeitCredits });
  }

  driverCancelRide(rideId: string, reason?: string) {
    return this.request<void>('POST', `/v1/driver/rides/${rideId}/cancel`, reason ? { reason } : {});
  }

  /**
   * Uploads a KYC file: ask for a presigned URL, PUT the bytes straight to storage
   * (never through our API), then ask the API to verify and register it.
   */
  async uploadDocument(input: {
    documentTypeId: string;
    vehicleId: string | null;
    fileUri: string;
    contentType: RequestDocumentUploadDto['contentType'];
    expiresOn?: string;
  }): Promise<DriverDocumentDto> {
    const blob = await (await fetch(input.fileUri)).blob();
    const ticket = await this.request<DocumentUploadTicket>('POST', '/v1/driver-application/documents/upload-url', {
      documentTypeId: input.documentTypeId,
      ...(input.vehicleId ? { vehicleId: input.vehicleId } : {}),
      contentType: input.contentType,
      sizeBytes: blob.size,
    });
    let put: Response;
    try {
      put = await fetch(ticket.upload.url, { method: 'PUT', headers: ticket.upload.headers, body: blob });
    } catch {
      throw new ApiError(0, 'NETWORK_ERROR');
    }
    if (!put.ok) throw new ApiError(put.status, 'UPLOAD_NOT_FOUND');
    return this.request<DriverDocumentDto>(
      'POST',
      `/v1/driver-application/documents/${ticket.documentId}/complete`,
      input.expiresOn ? { expiresOn: input.expiresOn } : {},
    );
  }

  async logout() {
    await this.request<void>('POST', '/v1/auth/logout').catch(() => undefined);
    await this.clearTokens();
  }
}

export const api = new ApiClient();
export { AppMode };
