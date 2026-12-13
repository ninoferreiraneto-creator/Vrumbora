import { Body, Controller, Get, Header, HttpCode, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AdminAuditQuerySchema,
  AdminRole,
  DeleteAccountSchema,
  WebDeletionConfirmSchema,
  WebDeletionStartSchema,
  WebDeletionVerifySchema,
  type AdminAuditQuery,
  type AdminAuditResponse,
  type OtpRequestResponse,
  type WebDeletionConfirmInput,
  type WebDeletionStartInput,
  type WebDeletionVerifyInput,
  type WebDeletionVerifyResponse,
} from '@vrumbora/contracts';
import { z } from 'zod';
import { AdminOnly, CurrentUser, Public, type UserPrincipal } from '../../common/auth/auth-context.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { PrivacyService } from './privacy.service.js';
import { WebDeletionService } from './web-deletion.service.js';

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

/** Account deletion from the web page linked in the app stores. No app sign-in needed: an SMS code proves the number. */
@Public()
@Controller('privacy/deletion')
export class WebDeletionController {
  constructor(private readonly deletion: WebDeletionService) {}

  @Post('start')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  start(@Body(new ZodPipe(WebDeletionStartSchema)) dto: WebDeletionStartInput): Promise<OtpRequestResponse> {
    return this.deletion.start(dto);
  }

  @Post('verify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  verify(@Body(new ZodPipe(WebDeletionVerifySchema)) dto: WebDeletionVerifyInput): Promise<WebDeletionVerifyResponse> {
    return this.deletion.verify(dto);
  }

  @Post('confirm')
  @HttpCode(204)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async confirm(@Body(new ZodPipe(WebDeletionConfirmSchema)) dto: WebDeletionConfirmInput): Promise<void> {
    await this.deletion.confirm(dto);
  }
}
