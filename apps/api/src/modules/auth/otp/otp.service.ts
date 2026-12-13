import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type OtpRequestResponse } from '@vrumbora/contracts';
import type { Redis } from 'ioredis';
import { parsePhoneNumberWithError, type PhoneNumber } from 'libphonenumber-js/max';
import { randomInt } from 'node:crypto';
import { hmacSha256Hex, safeEqual } from '../../../common/crypto/crypto.js';
import { AppError } from '../../../common/errors/app-error.js';
import { ENV, type Env } from '../../../env/env.js';
import { REDIS } from '../../../infrastructure/redis/redis.module.js';
import { ConfigFacade, type CountryConfig } from '../../config/index.js';
import { OTP_PROVIDERS, type OtpProvider } from './otp-provider.js';
import { ReviewAccessService } from './review-access.service.js';

export interface NormalizedPhone {
  e164: string;
  country: CountryConfig;
}

const keys = {
  code: (p: string) => `otp:code:${p}`,
  cooldown: (p: string) => `otp:cooldown:${p}`,
  sends: (p: string) => `otp:sends:${p}`,
};

@Injectable()
export class OtpService {
  private readonly providers: Map<string, OtpProvider>;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(OTP_PROVIDERS) providers: OtpProvider[],
    private readonly config: ConfigFacade,
    private readonly review: ReviewAccessService,
  ) {
    this.providers = new Map(providers.map((p) => [p.key, p]));
  }

  /** Validates the number with libphonenumber and checks VRUMBORA operates in its country. */
  async normalizePhone(raw: string): Promise<NormalizedPhone> {
    let parsed: PhoneNumber;
    try {
      const withPlus = raw.trim().startsWith('+') ? raw.trim() : `+${raw.trim()}`;
      parsed = parsePhoneNumberWithError(withPlus);
    } catch {
      throw new AppError(ErrorCode.PHONE_INVALID);
    }
    if (!parsed.isValid() || !parsed.country) throw new AppError(ErrorCode.PHONE_INVALID);
    const type = parsed.getType();
    if (type && !['MOBILE', 'FIXED_LINE_OR_MOBILE'].includes(type)) {
      throw new AppError(ErrorCode.PHONE_INVALID);
    }
    const country = await this.config.getCountryByIso2(parsed.country);
    if (!country || country.status !== 'ACTIVE') {
      throw new AppError(ErrorCode.COUNTRY_NOT_SUPPORTED, undefined, { country: parsed.country });
    }
    return { e164: parsed.number, country };
  }

  private hash(phone: string, code: string): string {
    return hmacSha256Hex(this.env.OTP_HMAC_SECRET, `${phone}:${code}`);
  }

  /**
   * @param opts.sendIf When given and it answers false, the cooldown and hourly cap still
   *   apply and the response is the same, but no code is made or sent. Used where the
   *   answer must not reveal whether an account exists (deletion from the web).
   */
  async request(rawPhone: string, locale?: string, opts: { sendIf?: (e164: string) => Promise<boolean> } = {}): Promise<OtpRequestResponse> {
    const { e164, country } = await this.normalizePhone(rawPhone);
    const cooldown = this.env.OTP_RESEND_COOLDOWN_SEC;

    // App-store reviewer number: no SMS, the reviewer already has the fixed code.
    if (await this.review.active(e164)) {
      return { phoneE164: e164, expiresInSec: this.env.OTP_TTL_SEC, resendAfterSec: cooldown };
    }

    // Cooldown first (cheap, atomic): one send per phone per cooldown window.
    const acquired = await this.redis.set(keys.cooldown(e164), '1', 'EX', cooldown, 'NX');
    if (!acquired) {
      const ttl = await this.redis.ttl(keys.cooldown(e164));
      throw new AppError(ErrorCode.OTP_COOLDOWN, undefined, { seconds: Math.max(ttl, 1) });
    }
    // Hourly cap protects against SMS pumping fraud.
    const sends = await this.redis.incr(keys.sends(e164));
    if (sends === 1) await this.redis.expire(keys.sends(e164), 3600);
    if (sends > this.env.OTP_MAX_SENDS_PER_HOUR) throw new AppError(ErrorCode.RATE_LIMITED);

    const response = { phoneE164: e164, expiresInSec: this.env.OTP_TTL_SEC, resendAfterSec: cooldown };
    if (opts.sendIf && !(await opts.sendIf(e164))) return response;

    const providerKey = country.otpProviderKey ?? this.env.OTP_DEFAULT_PROVIDER;
    const provider = this.providers.get(providerKey);
    if (!provider) throw new Error(`OTP provider "${providerKey}" is not registered`);

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.redis
      .multi()
      .del(keys.code(e164))
      .hset(keys.code(e164), { h: this.hash(e164, code), attempts: '0' })
      .expire(keys.code(e164), this.env.OTP_TTL_SEC)
      .exec();

    await provider.send({
      phoneE164: e164,
      code,
      locale: locale ?? country.defaultLocale,
      ttlSec: this.env.OTP_TTL_SEC,
    });
    return response;
  }

  /** Consumes the code on success. Wrong codes count toward OTP_MAX_ATTEMPTS. */
  async verify(rawPhone: string, code: string): Promise<NormalizedPhone> {
    const phone = await this.normalizePhone(rawPhone);
    const access = await this.review.active(phone.e164);
    if (access) {
      await this.review.verify(access, code);
      return phone;
    }
    const key = keys.code(phone.e164);
    const stored = await this.redis.hgetall(key);
    if (!stored.h) throw new AppError(ErrorCode.OTP_EXPIRED);

    if (Number(stored.attempts ?? 0) >= this.env.OTP_MAX_ATTEMPTS) {
      await this.redis.del(key);
      throw new AppError(ErrorCode.OTP_TOO_MANY_ATTEMPTS);
    }
    if (!safeEqual(stored.h, this.hash(phone.e164, code))) {
      const attempts = await this.redis.hincrby(key, 'attempts', 1);
      if (attempts >= this.env.OTP_MAX_ATTEMPTS) {
        await this.redis.del(key);
        throw new AppError(ErrorCode.OTP_TOO_MANY_ATTEMPTS);
      }
      throw new AppError(ErrorCode.OTP_INVALID);
    }
    // DEL returns 0 if a concurrent request consumed it first: single use guaranteed.
    if ((await this.redis.del(key)) === 0) throw new AppError(ErrorCode.OTP_EXPIRED);
    return phone;
  }
}
