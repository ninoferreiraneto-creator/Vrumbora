import { Injectable } from '@nestjs/common';
import type { DbOrTx } from '../../infrastructure/database/database.module.js';
import { PromotionsService } from './promotions.service.js';

/** Public API of the promotions module for rides. */
@Injectable()
export class PromotionsFacade {
  constructor(private readonly promos: PromotionsService) {}

  reserve(tx: DbOrTx, input: { userId: string; rideId: string; countryId: string; code: string; offerMinor: number }, now?: Date) {
    return this.promos.reserve(tx, input, now);
  }

  applyForRide(tx: DbOrTx, rideId: string, fareMinor: number, now?: Date): Promise<number> {
    return this.promos.applyForRide(tx, rideId, fareMinor, now);
  }

  forRide(rideId: string) {
    return this.promos.forRide(rideId);
  }
}
