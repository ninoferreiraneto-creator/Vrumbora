import { Module } from '@nestjs/common';
import { DriversController } from './drivers.controller.js';
import { DriversFacade } from './drivers.facade.js';

@Module({
  controllers: [DriversController],
  providers: [DriversFacade],
  exports: [DriversFacade],
})
export class DriversModule {}
