import { Inject, Injectable } from '@nestjs/common';
import { AppMode, ErrorCode } from '@vrumbora/contracts';
import { and, eq, isNull } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { randomToken, sha256Hex } from '../../common/crypto/crypto.js';
import { AppError } from '../../common/errors/app-error.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { ENV, type Env } from '../../env/env.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { authSessions, refreshTokens, users } from '../../infrastructure/database/schema/index.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';

export interface SessionRecord {
  id: string;
  userId: string;
  activeMode: AppMode;
}

export interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

const revokedKey = (sid: string) => `session:revoked:${sid}`;
const tokenVersionKey = (uid: string) => `user:tv:${uid}`;

@Injectable()
export class SessionService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    private readonly events: DomainEventBus,
  ) {}

  private refreshExpiry(): Date {
    return new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  }

  /** New login on a device. Any older session on the same device is revoked. */
  async create(
    userId: string,
    deviceId: string,
    meta: ClientMeta,
  ): Promise<{ session: SessionRecord; refreshToken: string }> {
    const previous = await this.db
      .select({ id: authSessions.id })
      .from(authSessions)
      .where(
        and(
          eq(authSessions.userId, userId),
          eq(authSessions.deviceId, deviceId),
          isNull(authSessions.revokedAt),
        ),
      );
    for (const p of previous) await this.revoke(p.id, userId, 'REPLACED_BY_NEW_LOGIN');

    const refreshToken = randomToken();
    const expiresAt = this.refreshExpiry();
    const session = await this.db.transaction(async (tx) => {
      const [s] = await tx
        .insert(authSessions)
        .values({
          userId,
          deviceId,
          activeMode: AppMode.PASSENGER,
          ip: meta.ip ?? null,
          userAgent: meta.userAgent?.slice(0, 512) ?? null,
          expiresAt,
        })
        .returning({ id: authSessions.id, userId: authSessions.userId, activeMode: authSessions.activeMode });
      await tx.insert(refreshTokens).values({
        sessionId: s!.id,
        tokenHash: sha256Hex(refreshToken),
        expiresAt,
      });
      return s!;
    });
    return { session: session as SessionRecord, refreshToken };
  }

  /**
   * Rotates a refresh token. A token that was already used is treated as stolen:
   * the whole session is revoked (OAuth 2.0 refresh-token reuse detection).
   */
  async rotate(refreshToken: string): Promise<{ session: SessionRecord; refreshToken: string }> {
    const hash = sha256Hex(refreshToken);
    const [row] = await this.db
      .select({
        tokenId: refreshTokens.id,
        usedAt: refreshTokens.usedAt,
        tokenExpiresAt: refreshTokens.expiresAt,
        sessionId: authSessions.id,
        userId: authSessions.userId,
        activeMode: authSessions.activeMode,
        revokedAt: authSessions.revokedAt,
      })
      .from(refreshTokens)
      .innerJoin(authSessions, eq(authSessions.id, refreshTokens.sessionId))
      .where(eq(refreshTokens.tokenHash, hash))
      .limit(1);

    if (!row) throw new AppError(ErrorCode.REFRESH_TOKEN_INVALID);
    if (row.revokedAt) throw new AppError(ErrorCode.SESSION_REVOKED);
    if (row.usedAt) {
      await this.revoke(row.sessionId, row.userId, 'REFRESH_TOKEN_REUSE');
      throw new AppError(ErrorCode.SESSION_REVOKED);
    }
    if (row.tokenExpiresAt.getTime() < Date.now()) throw new AppError(ErrorCode.REFRESH_TOKEN_INVALID);

    const next = randomToken();
    const expiresAt = this.refreshExpiry();
    const rotated = await this.db.transaction(async (tx) => {
      // Conditional update: if two refreshes race, only one marks the token used.
      const claimed = await tx
        .update(refreshTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(refreshTokens.id, row.tokenId), isNull(refreshTokens.usedAt)))
        .returning({ id: refreshTokens.id });
      if (claimed.length === 0) return false;
      await tx.insert(refreshTokens).values({
        sessionId: row.sessionId,
        tokenHash: sha256Hex(next),
        expiresAt,
      });
      await tx
        .update(authSessions)
        .set({ lastUsedAt: new Date(), expiresAt })
        .where(eq(authSessions.id, row.sessionId));
      return true;
    });
    if (!rotated) {
      await this.revoke(row.sessionId, row.userId, 'REFRESH_TOKEN_REUSE');
      throw new AppError(ErrorCode.SESSION_REVOKED);
    }
    return {
      session: { id: row.sessionId, userId: row.userId, activeMode: row.activeMode as AppMode },
      refreshToken: next,
    };
  }

  async setMode(sessionId: string, mode: AppMode): Promise<void> {
    await this.db.update(authSessions).set({ activeMode: mode }).where(eq(authSessions.id, sessionId));
  }

  async revoke(sessionId: string, userId: string, reason: string): Promise<void> {
    await this.db
      .update(authSessions)
      .set({ revokedAt: new Date(), revokeReason: reason })
      .where(and(eq(authSessions.id, sessionId), isNull(authSessions.revokedAt)));
    // Access tokens are stateless; this marker makes revocation immediate for them too.
    await this.redis.set(revokedKey(sessionId), reason, 'EX', this.env.ACCESS_TOKEN_TTL_SEC + 60);
    this.events.publish('user.session_revoked', { userId, sessionId, reason });
  }

  async isRevoked(sessionId: string): Promise<boolean> {
    return (await this.redis.exists(revokedKey(sessionId))) === 1;
  }

  /** Current token version + status, cached briefly (bumping it logs the user out everywhere). */
  async getUserAuthState(userId: string): Promise<{ tokenVersion: number; status: string } | null> {
    const cached = await this.redis.get(tokenVersionKey(userId));
    if (cached) return JSON.parse(cached) as { tokenVersion: number; status: string };
    const [row] = await this.db
      .select({ tokenVersion: users.tokenVersion, status: users.status })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!row) return null;
    await this.redis.set(tokenVersionKey(userId), JSON.stringify(row), 'EX', 60);
    return row;
  }

  async invalidateUserAuthState(userId: string): Promise<void> {
    await this.redis.del(tokenVersionKey(userId));
  }
}
