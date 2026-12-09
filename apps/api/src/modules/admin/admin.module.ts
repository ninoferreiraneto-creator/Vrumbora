import { Module } from '@nestjs/common';
import { GeoConfigModule } from '../config/index.js';
import { AdminAuthService } from './admin-auth.service.js';
import { AdminController } from './admin.controller.js';
import { AuditService } from './audit.service.js';

@Module({
  imports: [GeoConfigModule],
  controllers: [AdminController],
  providers: [AdminAuthService, AuditService],
  exports: [AuditService],
})
export class AdminModule {}
