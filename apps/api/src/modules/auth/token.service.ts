import { Inject, Injectable } from '@nestjs/common';
import type { AppMode, UserRole } from '@vrumbora/contracts';
import type { JWTPayload } from 'jose';
import type { UserPrincipal } from '../../common/auth/auth-context.js';
import { APP_AUDIENCE, JwtService } from '../../common/auth/jwt.service.js';
import { ENV, type Env } from '../../env/env.js';

interface AccessClaims extends JWTPayload {
  sid: string;
  roles: UserRole[];
  mode: AppMode;
  dpid?: string;
  ctry?: string;
  tv: number;
}

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  get accessTtlSec(): number {
    return this.env.ACCESS_TOKEN_TTL_SEC;
  }

  issueAccessToken(p: Omit<UserPrincipal, 'kind'>): Promise<string> {
    const claims: AccessClaims = {
      sid: p.sessionId,
      roles: p.roles,
      mode: p.mode,
      tv: p.tokenVersion,
      ...(p.driverProfileId ? { dpid: p.driverProfileId } : {}),
      ...(p.countryIso2 ? { ctry: p.countryIso2 } : {}),
    };
    return this.jwt.sign({ ...claims }, {
      subject: p.userId,
      audience: APP_AUDIENCE,
      ttlSec: this.env.ACCESS_TOKEN_TTL_SEC,
    });
  }

  async verifyAccessToken(token: string): Promise<UserPrincipal> {
    const c = await this.jwt.verify<AccessClaims & { sub: string }>(token, APP_AUDIENCE);
    return {
      kind: 'user',
      userId: c.sub,
      sessionId: c.sid,
      roles: c.roles,
      mode: c.mode,
      driverProfileId: c.dpid ?? null,
      countryIso2: c.ctry ?? null,
      tokenVersion: c.tv,
    };
  }
}
