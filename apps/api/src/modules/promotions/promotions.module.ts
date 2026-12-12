import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/index.js';
import { AdminPromotionsController, PromotionsController } from './promotions.controller.js';
import { PromotionsFacade } from './promotions.facade.js';
import { PromotionsService } from './promotions.service.js';

@Module({
  imports: [AdminModule],
  controllers: [PromotionsController, AdminPromotionsController],
  providers: [PromotionsService, PromotionsFacade],
  exports: [PromotionsFacade],
})
export class PromotionsModule {}
