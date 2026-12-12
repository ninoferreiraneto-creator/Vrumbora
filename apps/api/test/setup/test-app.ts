import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type { AuthTokensResponse } from '@vrumbora/contracts';
import { eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import request from 'supertest';
import { configureApp } from '../../src/app.factory.js';
import { AppModule } from '../../src/app.module.js';
import { encrypt } from '../../src/common/crypto/crypto.js';
import { generateTotpSecret } from '../../src/common/crypto/totp.js';
import type { Env } from '../../src/env/env.js';
import { createDatabase, type Database } from '../../src/infrastructure/database/database.module.js';
import {
  adminUsers,
  cities,
  driverProfiles,
  userRoles,
  users,
  vehicleCategories,
  vehicles,
} from '../../src/infrastructure/database/schema/index.js';
import { OTP_PROVIDERS, type OtpProvider } from '../../src/modules/auth/index.js';
import { buildTestEnv } from './test-env.js';

/** Captures OTP codes instead of sending SMS, so tests can complete the login flow. */
export class CapturingOtpProvider implements OtpProvider {
  readonly key = 'capture';
  readonly sent = new Map<string, string>();
  async send(input: { phoneE164: string; code: string }): Promise<void> {
    this.sent.set(input.phoneE164, input.code);
  }
}

export interface TestContext {
  app: INestApplication;
  env: Env;
  otp: CapturingOtpProvider;
  db: Database;
  redis: Redis;
  http: () => ReturnType<typeof request>;
  close: () => Promise<void>;
}

export async function createTestApp(opts: { env?: Record<string, string>; realOtpProviders?: boolean } = {}): Promise<TestContext> {
  const env = buildTestEnv(opts.env);
  const otp = new CapturingOtpProvider();
  const builder = Test.createTestingModule({ imports: [AppModule.forRoot(env)] });
  // Some tests exercise the app's own (non-production) providers, e.g. the demo inbox.
  const moduleRef = opts.realOtpProviders ? await builder.compile() : await builder.overrideProvider(OTP_PROVIDERS).useValue([otp]).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: ['error'] });
  await configureApp(app, env);
  await app.init();
  const { client, db } = createDatabase(env.DATABASE_URL, 2);
  const redis = new Redis(env.REDIS_URL);
  return {
    app,
    env,
    otp,
    db,
    redis,
    http: () => request(app.getHttpServer()),
    close: async () => {
      await app.close();
      await client.end();
      await redis.quit();
    },
  };
}

let phoneCounter = 0;
/** Unique valid Angolan mobile numbers (format 9XX XXX XXX) per test. */
export function nextPhone(): string {
  phoneCounter += 1;
  const suffix = String(Date.now() % 1_000_000 + phoneCounter * 7).padStart(6, '0').slice(-6);
  return `+24492${phoneCounter % 10}${suffix}`;
}

/**
 * All tests share one client IP, so per-IP rate limits would trip across unrelated tests.
 * Tests that exercise rate limiting do so explicitly (see auth.e2e-spec.ts).
 */
export async function resetRateLimits(ctx: TestContext): Promise<void> {
  const keys = await ctx.redis.keys('throttle:*');
  if (keys.length) await ctx.redis.del(...keys);
}

export async function login(
  ctx: TestContext,
  phone = nextPhone(),
  deviceId = 'test-device-0001',
): Promise<AuthTokensResponse> {
  await resetRateLimits(ctx);
  await ctx.http().post('/v1/auth/otp/request').send({ phone }).expect(200);
  const code = ctx.otp.sent.get(phone);
  if (!code) throw new Error('OTP not captured');
  const res = await ctx.http().post('/v1/auth/otp/verify').send({ phone, code, deviceId }).expect(200);
  return res.body as AuthTokensResponse;
}

/** Simulates what Phase 3's admin approval will do: driver profile + DRIVER role. */
/** Shortcut to an approved driver with an approved vehicle (bypasses the KYC flow). */
export async function makeApprovedDriver(ctx: TestContext, userId: string, categoryId?: string): Promise<string> {
  const [city] = await ctx.db
    .select({ id: cities.id, countryId: cities.countryId })
    .from(cities)
    .limit(1);
  const [category] = categoryId
    ? [{ id: categoryId }]
    : await ctx.db.select({ id: vehicleCategories.id }).from(vehicleCategories).limit(1);
  return ctx.db.transaction(async (tx) => {
    const [profile] = await tx
      .insert(driverProfiles)
      .values({ userId, cityId: city!.id, status: 'DRAFT' })
      .returning({ id: driverProfiles.id });
    const [vehicle] = await tx
      .insert(vehicles)
      .values({
        driverProfileId: profile!.id,
        vehicleCategoryId: category!.id,
        make: 'Toyota',
        model: 'Corolla',
        year: new Date().getUTCFullYear() - 2,
        color: 'WHITE',
        plateNumber: `T${userId.replace(/-/g, '').slice(-10).toUpperCase()}`,
        plateCountryId: city!.countryId,
        status: 'APPROVED',
      })
      .returning({ id: vehicles.id });
    await tx
      .update(driverProfiles)
      .set({ status: 'APPROVED', approvedAt: new Date(), activeVehicleId: vehicle!.id })
      .where(eq(driverProfiles.id, profile!.id));
    await tx.insert(userRoles).values({ userId, roleCode: 'DRIVER' });
    await ctx.redis.del(`driver:status:${userId}`);
    return profile!.id;
  });
}

export async function setDriverStatus(ctx: TestContext, userId: string, status: string) {
  await ctx.db.update(driverProfiles).set({ status }).where(eq(driverProfiles.userId, userId));
  await ctx.redis.del(`driver:status:${userId}`);
}

export async function suspendUser(ctx: TestContext, userId: string) {
  await ctx.db.update(users).set({ status: 'SUSPENDED' }).where(eq(users.id, userId));
  await ctx.redis.del(`user:tv:${userId}`);
}

export async function createAdmin(
  ctx: TestContext,
  input: { email: string; password: string; role?: string; scopeCountryIds?: string[] },
): Promise<{ id: string; totpSecret: string }> {
  const totpSecret = generateTotpSecret();
  const [row] = await ctx.db
    .insert(adminUsers)
    .values({
      email: input.email,
      displayName: 'Test Admin',
      passwordHash: await hash(input.password),
      totpSecretEnc: encrypt(totpSecret, Buffer.from(ctx.env.DATA_ENCRYPTION_KEY_B64, 'base64')),
      role: input.role ?? 'SUPER_ADMIN',
      scopeCountryIds: input.scopeCountryIds ?? [],
    })
    .returning({ id: adminUsers.id });
  return { id: row!.id, totpSecret };
}
