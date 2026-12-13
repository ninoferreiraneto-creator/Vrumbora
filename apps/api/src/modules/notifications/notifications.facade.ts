import { Injectable } from '@nestjs/common';
import { NotificationsService, type NotifyInput } from './notifications.service.js';

/** Public API of the notifications module. */
@Injectable()
export class NotificationsFacade {
  constructor(private readonly service: NotificationsService) {}

  notify(input: NotifyInput): Promise<void> {
    return this.service.notify(input);
  }

  sms(phoneE164: string, text: string): Promise<boolean> {
    return this.service.sms(phoneE164, text);
  }
}
