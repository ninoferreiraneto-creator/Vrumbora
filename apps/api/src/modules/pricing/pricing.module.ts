import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/index.js';
import { GeoConfigModule } from '../config/index.js';
import { AdminPricingController, FaresController } from './pricing.controller.js';
import { PricingService } from './pricing.service.js';

@Module({
  imports: [GeoConfigModule, AdminModule],
  controllers: [FaresController, AdminPricingController],
  providers: [PricingService],
  exports: [PricingService],
})
export class PricingModule {}
