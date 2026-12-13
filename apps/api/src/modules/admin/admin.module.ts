import { Module } from '@nestjs/common';
import { GeoConfigModule } from '../config/index.js';
import { AdminAuthService } from './admin-auth.service.js';
import { AdminTokenState } from './admin-token-state.js';
import { AdminController } from './admin.controller.js';
import { AuditService } from './audit.service.js';
import { AdminSelfController, StaffController } from './staff.controller.js';
import { StaffService } from './staff.service.js';

@Module({
  imports: [GeoConfigModule],
  controllers: [AdminController, StaffController, AdminSelfController],
  providers: [AdminAuthService, AuditService, AdminTokenState, StaffService],
  exports: [AuditService, AdminTokenState],
})
export class AdminModule {}
