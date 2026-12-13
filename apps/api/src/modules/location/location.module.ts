import { Module } from '@nestjs/common';
import { DriverLocationStore } from './driver-location.store.js';

/** Live driver positions (Redis). Ride-aware rules live in modules/rides. */
@Module({ providers: [DriverLocationStore], exports: [DriverLocationStore] })
export class LocationModule {}
