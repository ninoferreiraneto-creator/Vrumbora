import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import type { ChangeTransferDto, NotificationDto } from '@vrumbora/contracts';
import type { AppMode, DriverStatus, OfferStatus, RideOfferDto, RideRequestDto, RideStatus } from '@vrumbora/contracts';

/**
 * In-process domain events. Modules publish facts ("mode changed") without knowing
 * who reacts, which keeps module dependencies one-directional.
 * Events that must survive a crash will go through an outbox table (Phase 4+).
 */
export interface DomainEvents {
  'user.mode_changed': { userId: string; sessionId: string; mode: AppMode };
  'user.session_revoked': { userId: string; sessionId: string; reason: string };
  'driver.status_changed': {
    userId: string;
    driverProfileId: string;
    status: DriverStatus;
    /** Note shown to the driver (changes requested, rejection, suspension). */
    reason?: string | null;
  };
  'driver.document_reviewed': {
    userId: string;
    documentId: string;
    status: 'APPROVED' | 'REJECTED';
    reason?: string | null;
  };
  /** A nearby driver is offered a ride. */
  'ride.request.offered': { driverProfileId: string; request: RideRequestDto };
  'ride.request.withdrawn': {
    rideId: string;
    driverProfileIds: string[];
    reason: 'TAKEN' | 'CANCELLED' | 'EXPIRED' | 'DECLINED';
  };
  /** The passenger raised their offer: drivers with the request on screen see the new price. */
  'ride.request.updated': { rideId: string; offerMinor: number; driverProfileIds: string[] };
  /** A driver proposed a price to the passenger. */
  'ride.offer.countered': { passengerUserId: string; offer: RideOfferDto };
  /** A counter-offer stopped being open; tell whoever still shows it. */
  'ride.offer.closed': { rideId: string; offerId: string; status: OfferStatus; userIds: string[]; driverProfileIds: string[] };
  /** The trusted drivers' head start ended without a taker. */
  'ride.phase_changed': { rideId: string; passengerUserId: string; phase: 'PUBLIC_DISPATCH' };
  'favorite.share_received': { userId: string; shareId: string; fromName: string };
  'trusted_contact.invited': { userId: string; invitationId: string; ownerName: string };
  /** Too many wrong safety PINs: the trip is locked and the safety team must look. */
  'ride.pin_locked': { rideId: string; passengerUserId: string; driverProfileId: string };
  /** Something for a user's inbox was created (the gateway forwards it as notification.new). */
  'notification.created': { userId: string; notification: NotificationDto };
  /** A driver sent change as credits: the passenger must confirm. */
  'wallet.change.proposed': { passengerUserId: string; change: ChangeTransferDto; amountText: string };
  /** Change was confirmed, disputed or decided by an operator. */
  'wallet.change.resolved': { userIds: string[]; driverUserId: string | null; change: ChangeTransferDto };
  /** The support team answered a help request. */
  'support.replied': { userId: string; ticketId: string; subject: string };
  /** Ops acknowledged an SOS. */
  'safety.sos.acknowledged': { userId: string; incidentId: string };
  /** Passenger and driver (when assigned) must refresh the ride. */
  'ride.status_changed': { rideId: string; status: RideStatus; at: string; userIds: string[] };
  'ride.driver_location': {
    rideId: string;
    passengerUserId: string;
    lat: number;
    lng: number;
    heading: number | null;
    at: string;
  };
}

@Injectable()
export class DomainEventBus {
  private readonly emitter = new EventEmitter();
  private readonly logger = new Logger('DomainEvents');

  publish<K extends keyof DomainEvents>(name: K, payload: DomainEvents[K]): void {
    for (const listener of this.emitter.listeners(name)) {
      // Listener failures must never break the publisher's request.
      Promise.resolve()
        .then(() => (listener as (p: DomainEvents[K]) => unknown)(payload))
        .catch((err: unknown) => this.logger.error(`Listener for ${name} failed`, err as Error));
    }
  }

  subscribe<K extends keyof DomainEvents>(
    name: K,
    listener: (payload: DomainEvents[K]) => void | Promise<void>,
  ): void {
    this.emitter.on(name, listener);
  }
}
