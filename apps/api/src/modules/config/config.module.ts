import { Module } from '@nestjs/common';
import { ConfigController } from './config.controller.js';
import { ConfigFacade } from './config.facade.js';

@Module({
  controllers: [ConfigController],
  providers: [ConfigFacade],
  exports: [ConfigFacade],
})
export class GeoConfigModule {}
