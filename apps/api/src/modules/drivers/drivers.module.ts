import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/index.js';
import { GeoConfigModule } from '../config/index.js';
import { AdminDriversController } from './admin-drivers.controller.js';
import { DocumentExpiryJob } from './document-expiry.job.js';
import { DriverApplicationController } from './driver-application.controller.js';
import { DriverApplicationService } from './driver-application.service.js';
import { DriversController } from './drivers.controller.js';
import { DriversFacade } from './drivers.facade.js';
import { KycReviewService } from './kyc-review.service.js';
import { KycRepository } from './kyc.repository.js';

@Module({
  imports: [GeoConfigModule, AdminModule],
  controllers: [DriversController, DriverApplicationController, AdminDriversController],
  providers: [DriversFacade, KycRepository, DriverApplicationService, KycReviewService, DocumentExpiryJob],
  exports: [DriversFacade, DocumentExpiryJob],
})
export class DriversModule {}
