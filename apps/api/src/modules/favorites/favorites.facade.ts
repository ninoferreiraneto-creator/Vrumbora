import { Injectable } from '@nestjs/common';
import type { FavoriteDriverDto } from '@vrumbora/contracts';
import { FavoritesService } from './favorites.service.js';
import { TrustedContactsService, type CircleRecipient } from './trusted-contacts.service.js';

/** Public API of the favorites module for dispatch and rides. */
@Injectable()
export class FavoritesFacade {
  constructor(
    private readonly favorites: FavoritesService,
    private readonly contacts: TrustedContactsService,
  ) {}

  /** Approved trusted drivers who accept a head start on this passenger's requests. */
  priorityDriverIds(passengerUserId: string): Promise<string[]> {
    return this.favorites.priorityDriverIds(passengerUserId);
  }

  trustedAmong(passengerUserId: string, driverProfileIds: string[]): Promise<Set<string>> {
    return this.favorites.trustedAmong(passengerUserId, driverProfileIds);
  }

  /** The caller (rides) has checked that they completed a ride together. */
  addFromRide(passengerUserId: string, driverProfileId: string, rideId: string): Promise<FavoriteDriverDto> {
    return this.favorites.addFromRide(passengerUserId, driverProfileId, rideId);
  }

  /** The trusted circle to alert on SOS (safety module). */
  sosRecipients(ownerUserId: string): Promise<CircleRecipient[]> {
    return this.contacts.sosRecipients(ownerUserId);
  }

  tripShareRecipients(ownerUserId: string, contactIds: string[]): Promise<CircleRecipient[]> {
    return this.contacts.tripShareRecipients(ownerUserId, contactIds);
  }
}
