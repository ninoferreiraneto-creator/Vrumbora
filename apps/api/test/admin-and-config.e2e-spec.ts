import { sql } from 'drizzle-orm';
import { totp } from '../src/common/crypto/totp.js';
import {
  createAdmin,
  createTestApp,
  login,
  resetRateLimits,
  type TestContext,
} from './setup/test-app.js';

const PASSWORD = 'correct horse battery staple';

describe('Admin authentication (password + TOTP) and scoping', () => {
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

  it('logs in with password + TOTP, and each TOTP code works only once', async () => {
    const { totpSecret } = await createAdmin(ctx, { email: 'root@example.test', password: PASSWORD });
    const code = totp(totpSecret);
    const ok = await ctx.http().post('/v1/admin/auth/login').send({ email: 'ROOT@example.test', password: PASSWORD, totp: code }).expect(200);
    expect(ok.body.admin.role).toBe('SUPER_ADMIN');

    const me = await ctx.http().get('/v1/admin/me').auth(ok.body.accessToken, { type: 'bearer' }).expect(200);
    expect(me.body.email).toBe('root@example.test');

    const replay = await ctx.http().post('/v1/admin/auth/login').send({ email: 'root@example.test', password: PASSWORD, totp: code }).expect(401);
    expect(replay.body.code).toBe('ADMIN_INVALID_CREDENTIALS');
  });

  it('rejects a wrong password or TOTP with the same error', async () => {
    const { totpSecret } = await createAdmin(ctx, { email: 'ops@example.test', password: PASSWORD, role: 'OPS_MANAGER' });
    const wrongPw = await ctx.http().post('/v1/admin/auth/login').send({ email: 'ops@example.test', password: 'wrong password!!', totp: totp(totpSecret) }).expect(401);
    const wrongTotp = await ctx.http().post('/v1/admin/auth/login').send({ email: 'ops@example.test', password: PASSWORD, totp: '000000' }).expect(401);
    const unknown = await ctx.http().post('/v1/admin/auth/login').send({ email: 'nobody@example.test', password: PASSWORD, totp: '000000' }).expect(401);
    expect(new Set([wrongPw.body.code, wrongTotp.body.code, unknown.body.code])).toEqual(new Set(['ADMIN_INVALID_CREDENTIALS']));
  });

  it('keeps app and admin tokens strictly separate', async () => {
    const user = await login(ctx);
    await ctx.http().get('/v1/admin/me').auth(user.accessToken, { type: 'bearer' }).expect(401);

    const { totpSecret } = await createAdmin(ctx, { email: 'sep@example.test', password: PASSWORD });
    const admin = await ctx.http().post('/v1/admin/auth/login').send({ email: 'sep@example.test', password: PASSWORD, totp: totp(totpSecret) }).expect(200);
    await ctx.http().get('/v1/me').auth(admin.body.accessToken, { type: 'bearer' }).expect(401);
  });

  it('scopes country listings: non-super admins with no scope see nothing', async () => {
    const { totpSecret } = await createAdmin(ctx, { email: 'kyc@example.test', password: PASSWORD, role: 'KYC_REVIEWER' });
    const login1 = await ctx.http().post('/v1/admin/auth/login').send({ email: 'kyc@example.test', password: PASSWORD, totp: totp(totpSecret) }).expect(200);
    const list = await ctx.http().get('/v1/admin/countries').auth(login1.body.accessToken, { type: 'bearer' }).expect(200);
    expect(list.body).toEqual([]);

    const [ao] = await ctx.db.execute<{ id: string }>(sql`SELECT id FROM countries WHERE iso2 = 'AO'`);
    const scoped = await createAdmin(ctx, { email: 'kyc-ao@example.test', password: PASSWORD, role: 'KYC_REVIEWER', scopeCountryIds: [ao!.id] });
    const login2 = await ctx.http().post('/v1/admin/auth/login').send({ email: 'kyc-ao@example.test', password: PASSWORD, totp: totp(scoped.totpSecret) }).expect(200);
    const list2 = await ctx.http().get('/v1/admin/countries').auth(login2.body.accessToken, { type: 'bearer' }).expect(200);
    expect(list2.body.map((c: { iso2: string }) => c.iso2)).toEqual(['AO']);
  });

  it('audit log is append-only at the database level', async () => {
    await expect(ctx.db.execute(sql`UPDATE audit_logs SET action = 'tampered'`)).rejects.toThrow();
    await expect(ctx.db.execute(sql`DELETE FROM audit_logs`)).rejects.toThrow();
    const [row] = await ctx.db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM audit_logs WHERE action LIKE 'admin.login%'`);
    expect(row!.n).toBeGreaterThan(0);
  });
});

describe('Config bootstrap (PostGIS city resolution)', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('resolves Luanda from coordinates inside its operating area', async () => {
    const res = await ctx.http().get('/v1/config/bootstrap?lat=-8.8383&lng=13.2344').expect(200);
    expect(res.body.served).toBe(true);
    expect(res.body.country).toMatchObject({ iso2: 'AO', defaultCurrency: 'AOA', currencyMinorUnit: 2, phoneCallingCode: '+244' });
    expect(res.body.city.timezone).toBe('Africa/Luanda');
    expect(res.body.features.creditsEnabled).toBe(false);
  });

  it('reports locations outside any operating area as not served', async () => {
    const res = await ctx.http().get('/v1/config/bootstrap?lat=38.72&lng=-9.14').expect(200);
    expect(res.body).toMatchObject({ served: false, country: null, city: null });
  });

  it('validates coordinates', async () => {
    const res = await ctx.http().get('/v1/config/bootstrap?lat=200&lng=0').expect(422);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('exposes health probes outside the versioned prefix', async () => {
    await ctx.http().get('/health/live').expect(200);
    const ready = await ctx.http().get('/health/ready').expect(200);
    expect(ready.body.checks).toEqual({ database: true, redis: true });
  });
});
