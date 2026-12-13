import type { DemoOtpCodeDto } from '@vrumbora/contracts';
import { totp } from '../src/common/crypto/totp.js';
import { buildTestEnv } from './setup/test-env.js';
import { createAdmin, createTestApp, nextPhone, resetRateLimits, type TestContext } from './setup/test-app.js';

async function adminToken(ctx: TestContext, role: string) {
  const email = `demo-${Math.random().toString(36).slice(2)}@vrumbora.test`;
  const password = 'correct horse battery staple';
  const { totpSecret } = await createAdmin(ctx, { email, password, role });
  return (await ctx.http().post('/v1/admin/auth/login').send({ email, password, totp: totp(totpSecret) }).expect(200)).body.accessToken as string;
}

describe('Demo environments: sign-in codes shown to super admins', () => {
  it('refuses demo mode and the demo inbox in production', () => {
    expect(() => buildTestEnv({ NODE_ENV: 'production', DEMO_MODE: 'true', OTP_DEFAULT_PROVIDER: 'demo-inbox' })).toThrow(/DEMO_MODE/);
    expect(() => buildTestEnv({ DEMO_MODE: 'true' })).toThrow(/demo-inbox/);
  });

  describe('outside demo mode', () => {
    let ctx: TestContext;
    beforeAll(async () => (ctx = await createTestApp()));
    afterAll(async () => ctx.close());
    it('does not exist', async () => {
      const root = await adminToken(ctx, 'SUPER_ADMIN');
      await ctx.http().get('/v1/admin/demo/otp-codes').auth(root, { type: 'bearer' }).expect(404);
    });
  });

  describe('in demo mode', () => {
    let ctx: TestContext;
    beforeAll(async () => (ctx = await createTestApp({ env: { DEMO_MODE: 'true', OTP_DEFAULT_PROVIDER: 'demo-inbox' }, realOtpProviders: true })));
    afterAll(async () => ctx.close());

    it('shows the code to the super admin only, and the code signs the person in', async () => {
      await resetRateLimits(ctx);
      const phone = nextPhone();
      await ctx.http().post('/v1/auth/otp/request').send({ phone }).expect(200);
      const ops = await adminToken(ctx, 'OPS_MANAGER');
      await ctx.http().get('/v1/admin/demo/otp-codes').auth(ops, { type: 'bearer' }).expect(403);
      const root = await adminToken(ctx, 'SUPER_ADMIN');
      const codes = (await ctx.http().get('/v1/admin/demo/otp-codes').auth(root, { type: 'bearer' }).expect(200)).body as DemoOtpCodeDto[];
      const mine = codes.find((c) => c.phoneE164 === phone)!;
      expect(mine.code).toMatch(/^\d{6}$/);
      await ctx.http().post('/v1/auth/otp/verify').send({ phone, code: mine.code, deviceId: 'demo-device-0001' }).expect(200);
    });
  });
});
