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

    // S3-compatible object storage (AWS S3 in production; any S3 API locally).
    // Access keys are optional: on AWS the task's IAM role is used instead.
    S3_ENDPOINT: z.url().optional(),
    S3_PUBLIC_ENDPOINT: z.url().optional(),
    S3_REGION: z.string().default('us-east-1'),
    S3_BUCKET_KYC: z.string().default('vrumbora-kyc'),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    S3_FORCE_PATH_STYLE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    S3_SSE: z.enum(['none', 'AES256', 'aws:kms']).default('none'),
    KYC_MAX_UPLOAD_BYTES: z.coerce.number().int().min(100_000).default(10 * 1024 * 1024),

    // Road distance/duration for fares. `estimate` (straight line × detour factor) is for
    // development and tests only; production must use a real routing provider.
    ROUTING_PROVIDER: z.enum(['google', 'estimate']).default('estimate'),
    GOOGLE_MAPS_API_KEY: z.string().optional(),
    // Dispatch timers (ring expansion, search timeout). Off in tests, which drive time themselves.
    DISPATCH_POLL_MS: z.coerce.number().int().min(200).max(10_000).default(1000),

    // Phase 8: notifications and safety.
    /** Public website that serves live trip-share pages (/trip/<token>). */
    PUBLIC_WEB_URL: z.url().default('http://localhost:3001'),
    PUSH_PROVIDER: z.enum(['log', 'expo']).default('log'),
    /** Optional: Expo push security token (Expo dashboard → Access tokens). */
    EXPO_ACCESS_TOKEN: z.string().optional(),
    /** SOS and safety texts. Real SMS adapters are added per market, like OTP providers. */
    SMS_PROVIDER: z.enum(['console']).default('console'),

    /** Demo environment: shows sign-in codes to super admins (see docs). Never in production. */
    DEMO_MODE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),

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
    if (env.NODE_ENV === 'production' && (env.DEMO_MODE || env.OTP_DEFAULT_PROVIDER === 'demo-inbox')) {
      ctx.addIssue({ code: 'custom', path: ['DEMO_MODE'], message: 'demo mode and the demo sign-in inbox are not allowed in production' });
    }
    if (env.DEMO_MODE && env.OTP_DEFAULT_PROVIDER !== 'demo-inbox') {
      ctx.addIssue({ code: 'custom', path: ['OTP_DEFAULT_PROVIDER'], message: 'demo mode needs OTP_DEFAULT_PROVIDER=demo-inbox' });
    }
    if (env.NODE_ENV === 'production' && env.ROUTING_PROVIDER !== 'google') {
      ctx.addIssue({
        code: 'custom',
        path: ['ROUTING_PROVIDER'],
        message: 'fares in production must use real road routes (set ROUTING_PROVIDER=google)',
      });
    }
    if (env.NODE_ENV === 'production' && env.PUSH_PROVIDER === 'log') {
      ctx.addIssue({ code: 'custom', path: ['PUSH_PROVIDER'], message: 'push notifications must be delivered in production (set PUSH_PROVIDER=expo)' });
    }
    if (env.NODE_ENV === 'production' && env.SMS_PROVIDER === 'console') {
      ctx.addIssue({ code: 'custom', path: ['SMS_PROVIDER'], message: 'SOS messages need a real SMS provider in production' });
    }
    if (env.NODE_ENV === 'production' && !env.PUBLIC_WEB_URL.startsWith('https://')) {
      ctx.addIssue({ code: 'custom', path: ['PUBLIC_WEB_URL'], message: 'trip-share links must use https in production' });
    }
    if (env.ROUTING_PROVIDER === 'google' && !env.GOOGLE_MAPS_API_KEY) {
      ctx.addIssue({ code: 'custom', path: ['GOOGLE_MAPS_API_KEY'], message: 'is required when ROUTING_PROVIDER=google' });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Treat `KEY=` (empty) as unset so optional values can be left blank in .env files.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ''));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}

export const ENV = Symbol('ENV');
