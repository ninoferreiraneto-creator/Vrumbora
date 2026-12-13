import { Body, Controller, Get, Header, HttpCode, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AdminAuditQuerySchema, AdminRole, DeleteAccountSchema, type AdminAuditQuery, type AdminAuditResponse } from '@vrumbora/contracts';
import { z } from 'zod';
import { AdminOnly, CurrentUser, type UserPrincipal } from '../../common/auth/auth-context.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { PrivacyService } from './privacy.service.js';

/** Either mode: the data belongs to the person, not to the mode. */
@Controller('me')
export class PrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @Get('export')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 3_600_000, limit: 5 } })
  export(@CurrentUser() user: UserPrincipal): Promise<Record<string, unknown>> {
    return this.privacy.export(user.userId);
  }

  @Post('delete')
  @HttpCode(204)
  @Throttle({ default: { ttl: 3_600_000, limit: 5 } })
  async delete(@CurrentUser() user: UserPrincipal, @Body(new ZodPipe(DeleteAccountSchema)) dto: z.infer<typeof DeleteAccountSchema>): Promise<void> {
    await this.privacy.deleteAccount(user.userId, dto.confirm, dto.forfeitCredits);
  }
}

/** The audit trail: who did what, when. Super admins only. */
@AdminOnly(AdminRole.SUPER_ADMIN)
@Controller('admin/audit')
export class AdminAuditController {
  constructor(private readonly privacy: PrivacyService) {}

  @Get()
  list(@Query(new ZodPipe(AdminAuditQuerySchema)) q: AdminAuditQuery): Promise<AdminAuditResponse> {
    return this.privacy.auditLog(q);
  }
}
