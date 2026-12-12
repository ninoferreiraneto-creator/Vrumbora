import { Module } from '@nestjs/common';
import { ENV } from '../../env/env.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsFacade } from './notifications.facade.js';
import { NotificationsService } from './notifications.service.js';
import { PUSH_SENDER, pushSenderFor, SMS_SENDER, smsSenderFor } from './senders.js';

@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationsFacade,
    { provide: PUSH_SENDER, inject: [ENV], useFactory: pushSenderFor },
    { provide: SMS_SENDER, inject: [ENV], useFactory: smsSenderFor },
  ],
  exports: [NotificationsFacade],
})
export class NotificationsModule {}
