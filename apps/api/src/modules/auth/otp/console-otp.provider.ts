import { Logger } from '@nestjs/common';
import { translate } from '@vrumbora/i18n';
import type { OtpProvider } from './otp-provider.js';

/**
 * Development-only provider: writes the SMS text to the API log.
 * Constructing it in production throws, and env validation refuses it too.
 */
export class ConsoleOtpProvider implements OtpProvider {
  readonly key = 'console';
  private readonly logger = new Logger('ConsoleOtp');

  constructor(nodeEnv: string) {
    if (nodeEnv === 'production') {
      throw new Error('ConsoleOtpProvider must never be used in production');
    }
  }

  async send(input: { phoneE164: string; code: string; locale: string; ttlSec: number }): Promise<void> {
    const body = translate(input.locale, 'auth.otpSmsBody', {
      code: input.code,
      minutes: Math.round(input.ttlSec / 60),
    });
    this.logger.warn(`[DEV ONLY] SMS to ${input.phoneE164}: ${body}`);
  }
}
