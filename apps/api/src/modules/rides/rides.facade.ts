import { Injectable } from '@nestjs/common';
import type { AppMode } from '@vrumbora/contracts';

/**
 * Public API of the rides module. The rides tables arrive in Phase 4; until then no
 * user can have an active ride. Mode switching already calls this so the rule
 * "no switching mid-ride" is wired in from day one.
 */
@Injectable()
export class RidesFacade {
  async hasActiveRide(_userId: string, _asMode: AppMode): Promise<boolean> {
    return false;
  }
}
