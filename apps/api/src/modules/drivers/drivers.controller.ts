import { Controller, Get } from '@nestjs/common';
import { AppMode } from '@vrumbora/contracts';
import { CurrentUser, RequireMode, type UserPrincipal } from '../../common/auth/auth-context.js';
import { DriversFacade, type DriverSummary } from './drivers.facade.js';

/** Driver Mode endpoints. Every route here requires a DRIVER-mode token of an approved driver. */
@RequireMode(AppMode.DRIVER)
@Controller('driver')
export class DriversController {
  constructor(private readonly drivers: DriversFacade) {}

  @Get('profile')
  async profile(@CurrentUser() user: UserPrincipal): Promise<DriverSummary | null> {
    return this.drivers.getDriverSummary(user.userId);
  }
}
