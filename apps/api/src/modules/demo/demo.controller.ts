import { Controller, Get, Inject } from '@nestjs/common';
import { AdminRole, ErrorCode, type DemoOtpCodeDto } from '@vrumbora/contracts';
import type { Redis } from 'ioredis';
import { AdminOnly, CurrentAdmin, type AdminPrincipal } from '../../common/auth/auth-context.js';
import { DEMO_OTP_INDEX, DEMO_OTP_KEEP, demoOtpKey } from '../../common/demo/demo-otp-inbox.js';
import { AppError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../env/env.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';
import { AuditService } from '../admin/index.js';

/** Demo environments only: the sign-in codes that would have gone by SMS. */
@AdminOnly(AdminRole.SUPER_ADMIN)
@Controller('admin/demo')
export class DemoController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly audit: AuditService,
  ) {}

  @Get('otp-codes')
  async codes(@CurrentAdmin() admin: AdminPrincipal): Promise<DemoOtpCodeDto[]> {
    if (!this.env.DEMO_MODE || this.env.NODE_ENV === 'production') throw new AppError(ErrorCode.NOT_FOUND);
    const phones = await this.redis.zrevrange(DEMO_OTP_INDEX, 0, DEMO_OTP_KEEP - 1);
    const out: DemoOtpCodeDto[] = [];
    for (const phone of phones) {
      const h = await this.redis.hgetall(demoOtpKey(phone));
      if (!h.code) continue; // expired or already used up
      out.push({ phoneE164: phone, code: h.code, sentAt: new Date(Number(h.sentAt)).toISOString(), expiresAt: new Date(Number(h.expiresAt)).toISOString() });
    }
    await this.audit.record({ actorType: 'ADMIN', actorId: admin.adminId, action: 'demo.otp_codes_viewed', metadata: { count: out.length } });
    return out;
  }
}
