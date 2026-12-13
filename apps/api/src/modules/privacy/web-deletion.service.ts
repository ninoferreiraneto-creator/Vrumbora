import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type OtpRequestResponse,
  type WebDeletionConfirmInput,
  type WebDeletionStartInput,
  type WebDeletionVerifyInput,
  type WebDeletionVerifyResponse,
} from '@vrumbora/contracts';
import { and, eq, ne } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { randomToken, sha256Hex } from '../../common/crypto/crypto.js';
import { AppError } from '../../common/errors/app-error.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { driverProfiles, ledgerAccounts, users } from '../../infrastructure/database/schema/index.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';
import { OtpService } from '../auth/index.js';
import { PrivacyService } from './privacy.service.js';

const ticketKey = (ticket: string) => `privacy:deletion-ticket:${sha256Hex(ticket)}`;
const TICKET_TTL_SEC = 600;

/**
 * Account deletion from a web page (the app stores ask for one besides the in-app button).
 * The person proves they own the number with an SMS code, sees what they would lose, then
 * confirms. Answers never reveal whether a number has an account.
 */
@Injectable()
export class WebDeletionService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly otp: OtpService,
    private readonly privacy: PrivacyService,
  ) {}

  private async userIdByPhone(phoneE164: string): Promise<string | null> {
    const [u] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.phoneE164, phoneE164), ne(users.status, 'DELETED')))
      .limit(1);
    return u?.id ?? null;
  }

  start(input: WebDeletionStartInput): Promise<OtpRequestResponse> {
    return this.otp.request(input.phone, input.locale, { sendIf: async (e164) => (await this.userIdByPhone(e164)) !== null });
  }

  async verify(input: WebDeletionVerifyInput): Promise<WebDeletionVerifyResponse> {
    const phone = await this.otp.verify(input.phone, input.code);
    const userId = await this.userIdByPhone(phone.e164);
    if (!userId) throw new AppError(ErrorCode.OTP_INVALID);

    const ticket = randomToken();
    await this.redis.set(ticketKey(ticket), userId, 'EX', TICKET_TTL_SEC);

    const credits = await this.db
      .select({ currency: ledgerAccounts.currency, amountMinor: ledgerAccounts.balanceMinor })
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.userId, userId), eq(ledgerAccounts.ownerType, 'USER_CREDITS'), ne(ledgerAccounts.balanceMinor, 0)));
    const [driverMoney] = await this.db
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .innerJoin(driverProfiles, eq(driverProfiles.id, ledgerAccounts.driverProfileId))
      .where(and(eq(driverProfiles.userId, userId), ne(ledgerAccounts.balanceMinor, 0)))
      .limit(1);
    return { ticket, credits, hasDriverBalance: !!driverMoney };
  }

  async confirm(input: WebDeletionConfirmInput): Promise<void> {
    const userId = await this.redis.get(ticketKey(input.ticket));
    if (!userId) throw new AppError(ErrorCode.DELETION_TICKET_INVALID);
    // Same checks and the same anonymisation as the in-app button. The ticket survives a
    // refusal (credits not accepted, money owed) so the person can answer and try again.
    await this.privacy.deleteAccount(userId, 'DELETE', input.forfeitCredits);
    await this.redis.del(ticketKey(input.ticket));
  }
}
