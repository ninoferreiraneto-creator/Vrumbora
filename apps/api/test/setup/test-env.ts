import { inject } from 'vitest';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { loadEnv, type Env } from '../../src/env/env.js';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://vrumbora:vrumbora_dev@localhost:5432/vrumbora_test';
export const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15';

/** Fresh, random secrets per test run: nothing secret is committed for tests either. */
export function buildTestEnv(overrides: Record<string, string> = {}): Env {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');
  return loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DATABASE_URL,
    REDIS_URL: TEST_REDIS_URL,
    JWT_PRIVATE_KEY_B64: b64(privateKey.export({ type: 'pkcs8', format: 'pem' })),
    JWT_PUBLIC_KEY_B64: b64(publicKey.export({ type: 'spki', format: 'pem' })),
    OTP_HMAC_SECRET: randomBytes(32).toString('base64url'),
    DATA_ENCRYPTION_KEY_B64: randomBytes(32).toString('base64'),
    OTP_DEFAULT_PROVIDER: 'capture',
    S3_ENDPOINT: inject('s3Endpoint'),
    S3_REGION: 'us-east-1',
    S3_BUCKET_KYC: 'vrumbora-kyc-test',
    S3_ACCESS_KEY_ID: 'S3RVER',
    S3_SECRET_ACCESS_KEY: 'S3RVER',
    S3_FORCE_PATH_STYLE: 'true',
    S3_SSE: 'none',
    KYC_MAX_UPLOAD_BYTES: String(2 * 1024 * 1024),
    ...overrides,
  });
}
