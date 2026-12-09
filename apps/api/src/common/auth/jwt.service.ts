import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { importPKCS8, importSPKI, jwtVerify, SignJWT, type JWTPayload, type CryptoKey } from 'jose';
import { ENV, type Env } from '../../env/env.js';

export const APP_AUDIENCE = 'vrumbora-app';
export const ADMIN_AUDIENCE = 'vrumbora-admin';
const ALG = 'ES256';

/** Signs and verifies ES256 JWTs. Keys come from the secret manager via env. */
@Injectable()
export class JwtService implements OnModuleInit {
  private privateKey!: CryptoKey;
  private publicKey!: CryptoKey;

  constructor(@Inject(ENV) private readonly env: Env) {}

  async onModuleInit(): Promise<void> {
    this.privateKey = await importPKCS8(this.env.JWT_PRIVATE_KEY_B64, ALG);
    this.publicKey = await importSPKI(this.env.JWT_PUBLIC_KEY_B64, ALG);
  }

  sign(
    payload: JWTPayload,
    opts: { subject: string; audience: string; ttlSec: number },
  ): Promise<string> {
    return new SignJWT(payload)
      .setProtectedHeader({ alg: ALG, typ: 'JWT' })
      .setIssuer(this.env.JWT_ISSUER)
      .setAudience(opts.audience)
      .setSubject(opts.subject)
      .setIssuedAt()
      .setExpirationTime(`${opts.ttlSec}s`)
      .sign(this.privateKey);
  }

  async verify<T extends JWTPayload>(token: string, audience: string): Promise<T> {
    const { payload } = await jwtVerify(token, this.publicKey, {
      issuer: this.env.JWT_ISSUER,
      audience,
      algorithms: [ALG],
      clockTolerance: 5,
    });
    return payload as T;
  }
}
