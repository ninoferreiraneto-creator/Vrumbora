import {
  createTestApp,
  login,
  nextPhone,
  resetRateLimits,
  suspendUser,
  type TestContext,
} from './setup/test-app.js';

describe('Auth: phone OTP, sessions and refresh rotation', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetRateLimits(ctx);
  });

  it('rejects invalid numbers and countries where VRUMBORA does not operate', async () => {
    const bad = await ctx.http().post('/v1/auth/otp/request').send({ phone: '+244123' }).expect(422);
    expect(bad.body.code).toBe('PHONE_INVALID');
    expect(bad.headers['content-type']).toContain('application/problem+json');

    const pt = await ctx.http().post('/v1/auth/otp/request').send({ phone: '+351912345678' }).expect(422);
    expect(pt.body.code).toBe('COUNTRY_NOT_SUPPORTED');
  });

  it('validates request bodies against the shared contracts', async () => {
    const res = await ctx.http().post('/v1/auth/otp/verify').send({ phone: '+244923000000', code: '12' }).expect(422);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.issues.map((i: { path: string }) => i.path)).toEqual(
      expect.arrayContaining(['code', 'deviceId']),
    );
  });

  it('signs up a new user in Passenger Mode only', async () => {
    const tokens = await login(ctx);
    expect(tokens.user.roles).toEqual(['PASSENGER']);
    expect(tokens.user.activeMode).toBe('PASSENGER');
    expect(tokens.user.availableModes).toEqual(['PASSENGER']);
    expect(tokens.user.homeCountryIso2).toBe('AO');

    const me = await ctx.http().get('/v1/me').auth(tokens.accessToken, { type: 'bearer' }).expect(200);
    expect(me.body.id).toBe(tokens.user.id);
  });

  it('localizes error messages with Accept-Language', async () => {
    const res = await ctx.http().get('/v1/me').set('Accept-Language', 'pt-AO').expect(401);
    expect(res.body.detail).toBe('Inicie sessão novamente.');
  });

  it('enforces a resend cooldown', async () => {
    const phone = nextPhone();
    await ctx.http().post('/v1/auth/otp/request').send({ phone }).expect(200);
    const res = await ctx.http().post('/v1/auth/otp/request').send({ phone }).expect(429);
    expect(res.body.code).toBe('OTP_COOLDOWN');
    expect(res.body.params.seconds).toBeGreaterThan(0);
  });

  it('burns the code after too many wrong attempts', async () => {
    const phone = nextPhone();
    await ctx.http().post('/v1/auth/otp/request').send({ phone }).expect(200);
    const real = ctx.otp.sent.get(phone)!;
    const wrong = real === '000000' ? '111111' : '000000';
    for (let i = 0; i < ctx.env.OTP_MAX_ATTEMPTS - 1; i++) {
      const r = await ctx.http().post('/v1/auth/otp/verify').send({ phone, code: wrong, deviceId: 'device-xyz-1' });
      expect(r.body.code).toBe('OTP_INVALID');
    }
    const last = await ctx.http().post('/v1/auth/otp/verify').send({ phone, code: wrong, deviceId: 'device-xyz-1' });
    expect(last.body.code).toBe('OTP_TOO_MANY_ATTEMPTS');
    const after = await ctx.http().post('/v1/auth/otp/verify').send({ phone, code: real, deviceId: 'device-xyz-1' });
    expect(after.body.code).toBe('OTP_EXPIRED');
  });

  it('makes a code single-use', async () => {
    const phone = nextPhone();
    await login(ctx, phone);
    const code = ctx.otp.sent.get(phone)!;
    const res = await ctx.http().post('/v1/auth/otp/verify').send({ phone, code, deviceId: 'device-2222' });
    expect(res.body.code).toBe('OTP_EXPIRED');
  });

  it('rotates refresh tokens and revokes the session when an old one is reused', async () => {
    const first = await login(ctx);
    const second = (await ctx.http().post('/v1/auth/refresh').send({ refreshToken: first.refreshToken }).expect(200)).body;
    expect(second.refreshToken).not.toBe(first.refreshToken);
    await ctx.http().get('/v1/me').auth(second.accessToken, { type: 'bearer' }).expect(200);

    // Attacker replays the stolen first token → whole session is killed.
    const replay = await ctx.http().post('/v1/auth/refresh').send({ refreshToken: first.refreshToken }).expect(401);
    expect(replay.body.code).toBe('SESSION_REVOKED');
    const legit = await ctx.http().post('/v1/auth/refresh').send({ refreshToken: second.refreshToken }).expect(401);
    expect(legit.body.code).toBe('SESSION_REVOKED');
    const access = await ctx.http().get('/v1/me').auth(second.accessToken, { type: 'bearer' }).expect(401);
    expect(access.body.code).toBe('SESSION_REVOKED');
  });

  it('logout invalidates the access token immediately', async () => {
    const t = await login(ctx);
    await ctx.http().post('/v1/auth/logout').auth(t.accessToken, { type: 'bearer' }).expect(204);
    const res = await ctx.http().get('/v1/me').auth(t.accessToken, { type: 'bearer' }).expect(401);
    expect(res.body.code).toBe('SESSION_REVOKED');
  });

  it('a new login on the same device replaces the previous session', async () => {
    const phone = nextPhone();
    const a = await login(ctx, phone, 'same-device-01');
    await ctx.redis.del(`otp:cooldown:${phone}`);
    await login(ctx, phone, 'same-device-01');
    await ctx.http().get('/v1/me').auth(a.accessToken, { type: 'bearer' }).expect(401);
  });

  it('blocks suspended accounts', async () => {
    const t = await login(ctx);
    await suspendUser(ctx, t.user.id);
    const res = await ctx.http().get('/v1/me').auth(t.accessToken, { type: 'bearer' }).expect(403);
    expect(res.body.code).toBe('ACCOUNT_SUSPENDED');
  });

  it('rejects forged tokens', async () => {
    const t = await login(ctx);
    const [h, p] = t.accessToken.split('.');
    const payload = JSON.parse(Buffer.from(p!, 'base64url').toString());
    payload.mode = 'DRIVER';
    const forged = `${h}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${t.accessToken.split('.')[2]}`;
    await ctx.http().get('/v1/me').auth(forged, { type: 'bearer' }).expect(401);
  });

  it('rate-limits OTP requests per client IP', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      statuses.push((await ctx.http().post('/v1/auth/otp/request').send({ phone: nextPhone() })).status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it('updates the profile', async () => {
    const t = await login(ctx);
    const res = await ctx
      .http()
      .patch('/v1/me')
      .auth(t.accessToken, { type: 'bearer' })
      .send({ firstName: 'Ana', preferredLocale: 'pt-AO' })
      .expect(200);
    expect(res.body.firstName).toBe('Ana');
  });
});
