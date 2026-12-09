import { z } from 'zod';

const b64Pem = z
  .string()
  .min(1, 'is required (run scripts/generate-dev-secrets.mjs locally)')
  .transform((v) => Buffer.from(v, 'base64').toString('utf8'))
  .refine((v) => v.includes('-----BEGIN'), 'must be a base64-encoded PEM key');

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    PORT: z.coerce.number().int().default(3000),
    APP_ROLE: z.enum(['api', 'realtime', 'worker', 'all']).default('all'),
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
    MIN_APP_VERSION: z.string().default('0.1.0'),

    JWT_ISSUER: z.string().default('vrumbora-api'),
    JWT_PRIVATE_KEY_B64: b64Pem,
    JWT_PUBLIC_KEY_B64: b64Pem,
    ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(180).default(30),
    ADMIN_TOKEN_TTL_SEC: z.coerce.number().int().min(300).max(43200).default(3600),

    OTP_HMAC_SECRET: z.string().min(32, 'must be at least 32 characters'),
    OTP_TTL_SEC: z.coerce.number().int().min(60).max(900).default(300),
    OTP_RESEND_COOLDOWN_SEC: z.coerce.number().int().min(10).default(30),
    OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
    OTP_MAX_SENDS_PER_HOUR: z.coerce.number().int().min(1).default(5),
    OTP_DEFAULT_PROVIDER: z.string().default('console'),

    DATA_ENCRYPTION_KEY_B64: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64-encoded'),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.OTP_DEFAULT_PROVIDER === 'console') {
      ctx.addIssue({
        code: 'custom',
        path: ['OTP_DEFAULT_PROVIDER'],
        message: 'the console OTP provider is not allowed in production',
      });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}

export const ENV = Symbol('ENV');
