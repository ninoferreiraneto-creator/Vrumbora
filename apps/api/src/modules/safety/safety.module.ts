import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/index.js';
import { FavoritesModule } from '../favorites/index.js';
import { LocationModule } from '../location/index.js';
import { NotificationsModule } from '../notifications/index.js';
import { AdminSafetyService } from './admin-safety.service.js';
import { RideAccess } from './ride-access.js';
import {
  AdminSafetyController,
  PublicTripsController,
  SafetyController,
  TripSharesController,
} from './safety.controller.js';
import { SafetyService } from './safety.service.js';
import { TripSharesService } from './trip-shares.service.js';

@Module({
  imports: [AdminModule, FavoritesModule, LocationModule, NotificationsModule],
  controllers: [SafetyController, TripSharesController, PublicTripsController, AdminSafetyController],
  providers: [SafetyService, TripSharesService, AdminSafetyService, RideAccess],
})
export class SafetyModule {}
