import type { AppMode, DriverStatus } from './enums.js';
import type { NotificationDto } from './safety.js';
import type { ChangeTransferDto } from './wallet.js';
import type { OfferStatus, RideOfferDto, RideRequestDto, RideStatus } from './rides.js';

/** Envelope for every server → client WebSocket event. Clients dedupe by `id`. */
export interface RealtimeEnvelope<T extends keyof ServerEvents = keyof ServerEvents> {
  id: string;
  type: T;
  occurredAt: string;
  version: 1;
  data: ServerEvents[T];
}

/** Server → client events. Important state is always re-fetchable over REST. */
export interface ServerEvents {
  'session.mode_changed': { mode: AppMode };
  'driver.approval_updated': { status: DriverStatus; reason?: string | null };
  'driver.document_reviewed': { documentId: string; status: 'APPROVED' | 'REJECTED'; reason?: string | null };
  'session.revoked': { reason: string };

  /** Driver Mode: a ride you can accept. */
  'ride.request.new': RideRequestDto;
  /** Driver Mode: remove this request from the screen. */
  'ride.request.withdrawn': { rideId: string; reason: 'TAKEN' | 'CANCELLED' | 'EXPIRED' | 'DECLINED' };
  /** Driver Mode: the passenger raised their offer on a request you have on screen. */
  'ride.request.updated': { rideId: string; offerMinor: number };
  /** Passenger: a driver proposed a price. */
  'ride.offer.countered': RideOfferDto;
  /** Both sides: a counter-offer was accepted, declined, withdrawn, expired or superseded. */
  'ride.offer.closed': { rideId: string; offerId: string; status: OfferStatus };
  /** Passenger: the trusted drivers' head start ended; everyone nearby sees the request now. */
  'ride.phase_changed': { rideId: string; phase: 'PUBLIC_DISPATCH' };
  /** Someone in your circle recommended a trusted driver. */
  'favorite.share_received': { shareId: string; fromName: string };
  /** Someone asked you to join their trusted circle. */
  'trusted_contact.invited': { invitationId: string; ownerName: string };
  /** A new item in your inbox (also sent as a push notification). */
  'notification.new': NotificationDto;
  /** Both sides: change-as-credits was proposed, confirmed, disputed or decided. */
  'wallet.change.updated': ChangeTransferDto;
  /** The safety team saw your SOS and is handling it. */
  'safety.sos.acknowledged': { incidentId: string };
  /** Both sides: the ride changed; refetch GET /v1/rides/:id for the full picture. */
  'ride.status_changed': { rideId: string; status: RideStatus; at: string };
  /** Passenger: live position of the assigned driver. */
  'ride.driver_location': { rideId: string; lat: number; lng: number; heading: number | null; at: string };
}

export const REALTIME_NAMESPACE = '/realtime';
