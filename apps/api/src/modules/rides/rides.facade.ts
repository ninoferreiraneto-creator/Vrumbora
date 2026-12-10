import { Injectable } from '@nestjs/common';
import { AppMode } from '@vrumbora/contracts';
import { RidesRepository } from './rides.repository.js';

/** Public API of the rides module. Mode switching uses it to forbid switching mid-ride. */
@Injectable()
export class RidesFacade {
  constructor(private readonly repo: RidesRepository) {}

  async hasActiveRide(userId: string, asMode: AppMode): Promise<boolean> {
    if (asMode === AppMode.PASSENGER) return (await this.repo.activeRideIdForPassenger(userId)) !== null;
    const driverProfileId = await this.repo.driverProfileIdOfUser(userId);
    return driverProfileId !== null && (await this.repo.activeRideIdForDriver(driverProfileId)) !== null;
  }
}
