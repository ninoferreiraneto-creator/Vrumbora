import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type CreateReviewAccessInput, type ReviewAccessCreated, type ReviewAccessDto } from '@vrumbora/contracts';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { randomInt } from 'node:crypto';
import type { AdminPrincipal } from '../../../common/auth/auth-context.js';
import { hmacSha256Hex, safeEqual } from '../../../common/crypto/crypto.js';
import { AppError } from '../../../common/errors/app-error.js';
import { ENV, type Env } from '../../../env/env.js';
import { DB, type Database } from '../../../infrastructure/database/database.module.js';
import { reviewAccess, users } from '../../../infrastructure/database/schema/index.js';
import { REDIS } from '../../../infrastructure/redis/redis.module.js';
import { AuditService } from '../../admin/index.js';

type Row = typeof reviewAccess.$inferSelect;

const failKey = (phone: string) => `otp:review:fail:${phone}`;
const LOCK_WINDOW_SEC = 15 * 60;

/**
 * Sign-in for app-store reviewers (Apple and Google need to open the app to approve it).
 * A super admin creates an access for a phone number the company controls; the server makes
 * a random 6-digit code, shows it once and keeps only its HMAC. While the access is active,
 * that number gets no SMS and signs in with the code. It expires (at most 90 days), can be
 * switched off at any time, and every use is in the audit log.
 */
@Injectable()
export class ReviewAccessService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    private readonly audit: AuditService,
  ) {}

  private hash(phone: string, code: string): string {
    return hmacSha256Hex(this.env.OTP_HMAC_SECRET, `review:${phone}:${code}`);
  }

  async active(phoneE164: string, now = new Date()): Promise<Row | null> {
    const [row] = await this.db
      .select()
      .from(reviewAccess)
      .where(and(eq(reviewAccess.phoneE164, phoneE164), isNull(reviewAccess.disabledAt), gt(reviewAccess.expiresAt, now)))
      .limit(1);
    return row ?? null;
  }

  /** Checks the reviewer's fixed code. Wrong codes count, and lock the number for 15 minutes. */
  async verify(access: Row, code: string): Promise<void> {
    const fails = Number((await this.redis.get(failKey(access.phoneE164))) ?? 0);
    if (fails >= this.env.OTP_MAX_ATTEMPTS) throw new AppError(ErrorCode.OTP_TOO_MANY_ATTEMPTS);
    if (!safeEqual(access.codeHash, this.hash(access.phoneE164, code))) {
      const n = await this.redis.incr(failKey(access.phoneE164));
      if (n === 1) await this.redis.expire(failKey(access.phoneE164), LOCK_WINDOW_SEC);
      throw new AppError(n >= this.env.OTP_MAX_ATTEMPTS ? ErrorCode.OTP_TOO_MANY_ATTEMPTS : ErrorCode.OTP_INVALID);
    }
    await this.redis.del(failKey(access.phoneE164));
    await this.db.transaction(async (tx) => {
      await tx
        .update(reviewAccess)
        .set({ lastUsedAt: new Date(), useCount: sql`${reviewAccess.useCount} + 1` })
        .where(eq(reviewAccess.id, access.id));
      await this.audit.record(
        { actorType: 'SYSTEM', action: 'auth.review_access_used', entityType: 'REVIEW_ACCESS', entityId: access.id, metadata: { phoneE164: access.phoneE164 } },
        tx,
      );
    });
  }

  async list(): Promise<ReviewAccessDto[]> {
    const rows = await this.db.select().from(reviewAccess).orderBy(desc(reviewAccess.createdAt)).limit(100);
    return rows.map(toDto);
  }

  async create(admin: AdminPrincipal, phoneE164: string, input: CreateReviewAccessInput, ip?: string): Promise<ReviewAccessCreated> {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const now = new Date();
    const row = await this.db.transaction(async (tx) => {
      // Serialises creations for the same number.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${'review:' + phoneE164}))`);
      const [current] = await tx
        .select()
        .from(reviewAccess)
        .where(and(eq(reviewAccess.phoneE164, phoneE164), isNull(reviewAccess.disabledAt)));
      if (current && current.expiresAt > now) throw new AppError(ErrorCode.REVIEW_ACCESS_EXISTS);
      if (current) await tx.update(reviewAccess).set({ disabledAt: now }).where(eq(reviewAccess.id, current.id));

      // Never a real customer's number: that would let a reviewer into their account.
      const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.phoneE164, phoneE164)).limit(1);
      const [earlier] = await tx.select({ id: reviewAccess.id }).from(reviewAccess).where(eq(reviewAccess.phoneE164, phoneE164)).limit(1);
      if (user && !earlier) throw new AppError(ErrorCode.PHONE_IN_USE);

      const [created] = await tx
        .insert(reviewAccess)
        .values({
          phoneE164,
          label: input.label,
          codeHash: this.hash(phoneE164, code),
          expiresAt: new Date(now.getTime() + input.days * 86_400_000),
          createdByAdminId: admin.adminId,
        })
        .returning();
      await this.audit.record(
        {
          actorType: 'ADMIN',
          actorId: admin.adminId,
          action: 'auth.review_access_created',
          entityType: 'REVIEW_ACCESS',
          entityId: created!.id,
          after: { phoneE164, label: input.label, expiresAt: created!.expiresAt.toISOString() },
          ip: ip ?? null,
        },
        tx,
      );
      return created!;
    });
    return { access: toDto(row), code };
  }

  async disable(admin: AdminPrincipal, id: string, ip?: string): Promise<ReviewAccessDto> {
    const row = await this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(reviewAccess).where(eq(reviewAccess.id, id)).for('update');
      if (!before) throw new AppError(ErrorCode.NOT_FOUND);
      if (before.disabledAt) return before;
      const [after] = await tx.update(reviewAccess).set({ disabledAt: new Date() }).where(eq(reviewAccess.id, id)).returning();
      await this.audit.record(
        { actorType: 'ADMIN', actorId: admin.adminId, action: 'auth.review_access_disabled', entityType: 'REVIEW_ACCESS', entityId: id, ip: ip ?? null },
        tx,
      );
      return after!;
    });
    return toDto(row);
  }
}

function toDto(r: Row): ReviewAccessDto {
  return {
    id: r.id,
    phoneE164: r.phoneE164,
    label: r.label,
    expiresAt: r.expiresAt.toISOString(),
    disabledAt: r.disabledAt?.toISOString() ?? null,
    lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
    useCount: r.useCount,
    createdAt: r.createdAt.toISOString(),
  };
}
