import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/index.js';
import { GeoConfigModule } from '../config/index.js';
import { SettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';

@Module({
  imports: [AdminModule, GeoConfigModule],
  controllers: [SettingsController],
  providers: [SettingsService],
})
export class SettingsModule {}
