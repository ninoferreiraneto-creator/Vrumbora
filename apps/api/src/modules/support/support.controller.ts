import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AdminRole,
  AdminTicketActionSchema,
  AdminTicketsQuerySchema,
  CreateTicketSchema,
  TicketReplySchema,
  type AdminTicketActionInput,
  type AdminTicketDetail,
  type AdminTicketListResponse,
  type AdminTicketsQuery,
  type CreateTicketInput,
  type SupportTicketDto,
  type TicketReplyInput,
} from '@vrumbora/contracts';
import { AdminOnly, CurrentAdmin, CurrentUser, type AdminPrincipal, type UserPrincipal } from '../../common/auth/auth-context.js';
import { UuidParam, ZodPipe } from '../../common/validation/zod.pipe.js';
import { SupportService } from './support.service.js';

/** Passengers and drivers alike (the ticket remembers which mode it came from). */
@Controller('support/tickets')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  list(@CurrentUser() user: UserPrincipal): Promise<SupportTicketDto[]> {
    return this.support.list(user.userId);
  }

  @Post()
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  create(@CurrentUser() user: UserPrincipal, @Body(new ZodPipe(CreateTicketSchema)) dto: CreateTicketInput): Promise<SupportTicketDto> {
    return this.support.create(user.userId, user.mode, user.driverProfileId, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: UserPrincipal, @Param('id', UuidParam) id: string): Promise<SupportTicketDto> {
    return this.support.mine(user.userId, id);
  }

  @Post(':id/messages')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  reply(@CurrentUser() user: UserPrincipal, @Param('id', UuidParam) id: string, @Body(new ZodPipe(TicketReplySchema)) dto: TicketReplyInput): Promise<SupportTicketDto> {
    return this.support.reply(user.userId, id, dto.body);
  }

  @Post(':id/close')
  @HttpCode(200)
  close(@CurrentUser() user: UserPrincipal, @Param('id', UuidParam) id: string): Promise<SupportTicketDto> {
    return this.support.close(user.userId, id);
  }
}

@AdminOnly(AdminRole.SUPPORT_AGENT, AdminRole.OPS_MANAGER)
@Controller('admin/support/tickets')
export class AdminSupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  list(@CurrentAdmin() admin: AdminPrincipal, @Query(new ZodPipe(AdminTicketsQuerySchema)) q: AdminTicketsQuery): Promise<AdminTicketListResponse> {
    return this.support.adminList(admin, q);
  }

  @Get(':id')
  detail(@CurrentAdmin() admin: AdminPrincipal, @Param('id', UuidParam) id: string): Promise<AdminTicketDetail> {
    return this.support.adminDetail(admin, id);
  }

  @Post(':id/actions')
  @HttpCode(200)
  act(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', UuidParam) id: string,
    @Body(new ZodPipe(AdminTicketActionSchema)) dto: AdminTicketActionInput,
  ): Promise<AdminTicketDetail> {
    return this.support.adminAct(admin, id, dto);
  }
}
