import type { Redis } from 'ioredis';
import { DEMO_OTP_INDEX, DEMO_OTP_KEEP, demoOtpKey } from '../../../common/demo/demo-otp-inbox.js';
import type { OtpProvider } from './otp-provider.js';

/**
 * Demo/staging provider: keeps the code (for its normal lifetime) where a super admin
 * can read it in the admin console, so a demo works without an SMS contract.
 * Constructing it in production throws, and env validation refuses it too.
 */
export class DemoInboxOtpProvider implements OtpProvider {
  readonly key = 'demo-inbox';

  constructor(
    nodeEnv: string,
    private readonly redis: Redis,
  ) {
    if (nodeEnv === 'production') throw new Error('DemoInboxOtpProvider must never be used in production');
  }

  async send(input: { phoneE164: string; code: string; locale: string; ttlSec: number }): Promise<void> {
    const now = Date.now();
    await this.redis
      .multi()
      .hset(demoOtpKey(input.phoneE164), { code: input.code, sentAt: String(now), expiresAt: String(now + input.ttlSec * 1000) })
      .expire(demoOtpKey(input.phoneE164), input.ttlSec)
      .zadd(DEMO_OTP_INDEX, now, input.phoneE164)
      .zremrangebyrank(DEMO_OTP_INDEX, 0, -DEMO_OTP_KEEP - 1)
      .exec();
  }
}
