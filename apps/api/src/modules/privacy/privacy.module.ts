import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/index.js';
import { AuthModule } from '../auth/index.js';
import { LedgerModule } from '../ledger/index.js';
import { LocationModule } from '../location/index.js';
import { AdminAuditController, PrivacyController, WebDeletionController } from './privacy.controller.js';
import { PrivacyService } from './privacy.service.js';
import { WebDeletionService } from './web-deletion.service.js';

@Module({
  imports: [AdminModule, AuthModule, LedgerModule, LocationModule],
  controllers: [PrivacyController, AdminAuditController, WebDeletionController],
  providers: [PrivacyService, WebDeletionService],
})
export class PrivacyModule {}
