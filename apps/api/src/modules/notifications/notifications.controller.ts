import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  NotificationsQuerySchema,
  RegisterDeviceSchema,
  UnregisterDeviceSchema,
  type NotificationListResponse,
  type NotificationsQuery,
  type RegisterDeviceInput,
  type UnregisterDeviceInput,
} from '@vrumbora/contracts';
import { CurrentUser, type UserPrincipal } from '../../common/auth/auth-context.js';
import { UuidParam, ZodPipe } from '../../common/validation/zod.pipe.js';
import { NotificationsService } from './notifications.service.js';

/** Inbox and push registration: the same in Passenger and Driver mode. */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Get()
  list(
    @CurrentUser() user: UserPrincipal,
    @Query(new ZodPipe(NotificationsQuerySchema)) q: NotificationsQuery,
  ): Promise<NotificationListResponse> {
    return this.service.list(user.userId, q);
  }

  @Post('read-all')
  @HttpCode(204)
  readAll(@CurrentUser() user: UserPrincipal): Promise<void> {
    return this.service.markAllRead(user.userId);
  }

  @Post(':id/read')
  @HttpCode(204)
  read(@CurrentUser() user: UserPrincipal, @Param('id', UuidParam) id: string): Promise<void> {
    return this.service.markRead(user.userId, id);
  }

  @Post('devices')
  @HttpCode(204)
  register(
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodPipe(RegisterDeviceSchema)) dto: RegisterDeviceInput,
    @Headers('accept-language') lang: string | undefined,
  ): Promise<void> {
    return this.service.registerDevice(user.userId, dto, lang?.split(',')[0]?.trim().slice(0, 10) || null);
  }

  @Post('devices/remove')
  @HttpCode(204)
  unregister(@CurrentUser() user: UserPrincipal, @Body(new ZodPipe(UnregisterDeviceSchema)) dto: UnregisterDeviceInput): Promise<void> {
    return this.service.unregisterDevice(user.userId, dto.token);
  }
}
