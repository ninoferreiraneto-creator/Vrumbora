import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/index.js';
import { GeoConfigModule } from '../config/index.js';
import { DriversModule } from '../drivers/index.js';
import { FavoritesModule } from '../favorites/index.js';
import { LedgerModule } from '../ledger/index.js';
import { LocationModule } from '../location/index.js';
import { PricingModule } from '../pricing/index.js';
import { PromotionsModule } from '../promotions/index.js';
import { AdminRidesController } from './admin-rides.controller.js';
import { AdminRidesService } from './admin-rides.service.js';
import { DispatchService } from './dispatch.service.js';
import { DriverOpsService } from './driver-ops.service.js';
import { NegotiationService } from './negotiation.service.js';
import { RatingsService } from './ratings.service.js';
import { DriverRidesController, RidesController } from './rides.controller.js';
import { RidesFacade } from './rides.facade.js';
import { RidesRepository } from './rides.repository.js';
import { RidesService } from './rides.service.js';

@Module({
  imports: [GeoConfigModule, AdminModule, DriversModule, FavoritesModule, LedgerModule, LocationModule, PricingModule, PromotionsModule],
  controllers: [RidesController, DriverRidesController, AdminRidesController],
  providers: [RidesFacade, RidesRepository, RidesService, DispatchService, DriverOpsService, NegotiationService, AdminRidesService, RatingsService],
  exports: [RidesFacade, DispatchService],
})
export class RidesModule {}
