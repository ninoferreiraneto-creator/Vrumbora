import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { hash as hashPassword, verify as verifyPassword } from '@node-rs/argon2';
import {
  ErrorCode,
  type AdminLoginDto,
  type AdminLoginResponse,
  type AdminMeResponse,
  type AdminRole,
} from '@vrumbora/contracts';
import { eq, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { ADMIN_AUDIENCE, JwtService } from '../../common/auth/jwt.service.js';
import { decrypt, randomToken } from '../../common/crypto/crypto.js';
import { verifyTotp } from '../../common/crypto/totp.js';
import { AppError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../env/env.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { adminUsers } from '../../infrastructure/database/schema/index.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';
import { AuditService } from './audit.service.js';

const MAX_FAILURES = 10;
const LOCKOUT_WINDOW_SEC = 15 * 60;

@Injectable()
export class AdminAuthService implements OnModuleInit {
  private readonly encKey: Buffer;
  /**
   * Hash of a random string. Verifying against it when the email is unknown keeps the
   * response time similar, so attackers can't discover which admin emails exist.
   */
  private dummyHash = '';

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {
    this.encKey = Buffer.from(env.DATA_ENCRYPTION_KEY_B64, 'base64');
  }

  async onModuleInit(): Promise<void> {
    this.dummyHash = await hashPassword(randomToken());
  }

  async login(dto: AdminLoginDto, ip: string | undefined): Promise<AdminLoginResponse> {
    const email = dto.email.toLowerCase();
    const failKey = `admin:login:failures:${email}`;
    if (Number((await this.redis.get(failKey)) ?? 0) >= MAX_FAILURES) {
      throw new AppError(ErrorCode.RATE_LIMITED);
    }

    const [admin] = await this.db
      .select()
      .from(adminUsers)
      .where(sql`lower(${adminUsers.email}) = ${email}`)
      .limit(1);

    const passwordOk = await verifyPassword(admin?.passwordHash ?? this.dummyHash, dto.password).catch(
      () => false,
    );
    const totpOk =
      !!admin && passwordOk && verifyTotp(decrypt(admin.totpSecretEnc, this.encKey), dto.totp);
    // Each TOTP code is accepted once, even within its 30 s validity window.
    const fresh =
      totpOk &&
      (await this.redis.set(`admin:totp:used:${admin.id}:${dto.totp}`, '1', 'EX', 120, 'NX')) === 'OK';

    if (!admin || admin.status !== 'ACTIVE' || !passwordOk || !totpOk || !fresh) {
      const n = await this.redis.incr(failKey);
      if (n === 1) await this.redis.expire(failKey, LOCKOUT_WINDOW_SEC);
      await this.audit.record({
        actorType: 'ADMIN',
        actorId: admin?.id ?? null,
        action: 'admin.login_failed',
        metadata: { email, reason: !admin ? 'unknown_email' : !passwordOk ? 'password' : 'totp' },
        ip: ip ?? null,
      });
      throw new AppError(ErrorCode.ADMIN_INVALID_CREDENTIALS);
    }

    await this.redis.del(failKey);
    await this.db.update(adminUsers).set({ lastLoginAt: new Date() }).where(eq(adminUsers.id, admin.id));
    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.id,
      action: 'admin.login',
      ip: ip ?? null,
    });

    const me = toAdminMe(admin);
    const accessToken = await this.jwt.sign(
      { role: me.role, sc: me.scopeCountryIds, sci: me.scopeCityIds, tv: admin.tokenVersion },
      { subject: admin.id, audience: ADMIN_AUDIENCE, ttlSec: this.env.ADMIN_TOKEN_TTL_SEC },
    );
    return { accessToken, expiresIn: this.env.ADMIN_TOKEN_TTL_SEC, admin: me };
  }

  async me(adminId: string): Promise<AdminMeResponse> {
    const [admin] = await this.db.select().from(adminUsers).where(eq(adminUsers.id, adminId)).limit(1);
    if (!admin || admin.status !== 'ACTIVE') throw new AppError(ErrorCode.UNAUTHENTICATED);
    return toAdminMe(admin);
  }
}

function toAdminMe(a: typeof adminUsers.$inferSelect): AdminMeResponse {
  return {
    id: a.id,
    email: a.email,
    displayName: a.displayName,
    role: a.role as AdminRole,
    scopeCountryIds: a.scopeCountryIds,
    scopeCityIds: a.scopeCityIds,
  };
}
