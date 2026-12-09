import { Module } from '@nestjs/common';
import { RidesFacade } from './rides.facade.js';

@Module({
  providers: [RidesFacade],
  exports: [RidesFacade],
})
export class RidesModule {}
