import type {
  AdminCitySettingsDto,
  AdminCountrySettingsDto,
  AdminDocumentTypeDto,
  AdminStaffCredentials,
  AdminStaffDto,
  ReviewAccessCreated,
  WebDeletionVerifyResponse,
} from '@vrumbora/contracts';
import { and, eq } from 'drizzle-orm';
import { totp } from '../src/common/crypto/totp.js';
import { auditLogs, cities, countries } from '../src/infrastructure/database/schema/index.js';
import { LedgerFacade } from '../src/modules/ledger/index.js';
import { createAdmin, createTestApp, login, nextPhone, resetRateLimits, type TestContext } from './setup/test-app.js';

const PASSWORD = 'correct horse battery staple';
const secretOf = (otpauthUri: string) => new URL(otpauthUri).searchParams.get('secret')!;

describe('Management: staff, settings, store review sign-in and web account deletion', () => {
  let ctx: TestContext;
  let angolaId: string;
  let luandaId: string;
  let root: string;
  let rootId: string;

  const as = (token: string) => ({
    get: (url: string) => ctx.http().get(url).auth(token, { type: 'bearer' }),
    post: (url: string, body: object = {}) => ctx.http().post(url).auth(token, { type: 'bearer' }).send(body),
    patch: (url: string, body: object) => ctx.http().patch(url).auth(token, { type: 'bearer' }).send(body),
  });

  /** `step` picks another 30 s TOTP window: each code is accepted only once per account. */
  async function adminLogin(email: string, password: string, secret: string, step = 0, status = 200) {
    const res = await ctx
      .http()
      .post('/v1/admin/auth/login')
      .send({ email, password, totp: totp(secret, Date.now() + step * 30_000) })
      .expect(status);
    return res.body.accessToken as string;
  }

  async function adminToken(role: string, scopeCountryIds: string[] = []) {
    const email = `mgmt-${Math.random().toString(36).slice(2)}@vrumbora.test`;
    const { id, totpSecret } = await createAdmin(ctx, { email, password: PASSWORD, role, scopeCountryIds });
    return { id, token: await adminLogin(email, PASSWORD, totpSecret) };
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    const [luanda] = await ctx.db.select({ id: cities.id, countryId: cities.countryId }).from(cities).limit(1);
    angolaId = luanda!.countryId;
    luandaId = luanda!.id;
    ({ token: root, id: rootId } = await adminToken('SUPER_ADMIN'));
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => resetRateLimits(ctx));

  describe('staff accounts', () => {
    it('creates an account whose password and authenticator are shown once and work', async () => {
      const email = `Nova.${Date.now()}@Vrumbora.test`;
      const created = (
        await as(root).post('/v1/admin/staff', { email, displayName: 'Nova Pessoa', role: 'SUPPORT_AGENT', scopeCountryIds: [angolaId] }).expect(201)
      ).body as AdminStaffCredentials;
      expect(created.staff.email).toBe(email.toLowerCase());
      expect(created.temporaryPassword).toMatch(/^[\w]{5}-[\w]{5}-[\w]{5}-[\w]{5}$/);
      expect(created.otpauthUri).toMatch(/^otpauth:\/\/totp\//);

      const token = await adminLogin(email, created.temporaryPassword, secretOf(created.otpauthUri));
      expect((await as(token).get('/v1/admin/me').expect(200)).body.role).toBe('SUPPORT_AGENT');

      const list = (await as(root).get('/v1/admin/staff').expect(200)).body as AdminStaffDto[];
      expect(list.some((s) => s.id === created.staff.id)).toBe(true);
      expect(JSON.stringify(list)).not.toMatch(/passwordHash|totpSecret/);

      const [audit] = await ctx.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'staff.created'), eq(auditLogs.entityId, created.staff.id)));
      expect(JSON.stringify(audit)).not.toContain(created.temporaryPassword);
    });

    it('validates the scope and refuses a taken email', async () => {
      const email = `scope-${Date.now()}@vrumbora.test`;
      const noScope = (await as(root).post('/v1/admin/staff', { email, displayName: 'Sem País', role: 'FINANCE' }).expect(422)).body;
      expect(noScope.code).toBe('VALIDATION_FAILED');
      await as(root).post('/v1/admin/staff', { email, displayName: 'Com País', role: 'FINANCE', scopeCountryIds: [angolaId] }).expect(201);
      const dup = (await as(root).post('/v1/admin/staff', { email: email.toUpperCase(), displayName: 'Outra', role: 'FINANCE', scopeCountryIds: [angolaId] }).expect(409)).body;
      expect(dup.code).toBe('ADMIN_EMAIL_TAKEN');
    });

    it('ends old sign-ins at once when the role changes, the account is disabled or its credentials are reset', async () => {
      const email = `change-${Date.now()}@vrumbora.test`;
      const created = (await as(root).post('/v1/admin/staff', { email, displayName: 'Muda', role: 'ANALYST', scopeCountryIds: [angolaId] }).expect(201))
        .body as AdminStaffCredentials;
      const secret = secretOf(created.otpauthUri);
      const first = await adminLogin(email, created.temporaryPassword, secret);
      await as(first).get('/v1/admin/me').expect(200);

      // Renaming alone keeps the session.
      await as(root).patch(`/v1/admin/staff/${created.staff.id}`, { displayName: 'Muda Nome' }).expect(200);
      await as(first).get('/v1/admin/me').expect(200);

      await as(root).patch(`/v1/admin/staff/${created.staff.id}`, { role: 'FINANCE' }).expect(200);
      expect((await as(first).get('/v1/admin/me').expect(401)).body.code).toBe('SESSION_REVOKED');
      const second = await adminLogin(email, created.temporaryPassword, secret, -1);
      expect((await as(second).get('/v1/admin/me').expect(200)).body.role).toBe('FINANCE');

      await as(root).patch(`/v1/admin/staff/${created.staff.id}`, { status: 'DISABLED' }).expect(200);
      await as(second).get('/v1/admin/me').expect(401);
      await adminLogin(email, created.temporaryPassword, secret, 1, 401);

      await as(root).patch(`/v1/admin/staff/${created.staff.id}`, { status: 'ACTIVE' }).expect(200);
      const reset = (await as(root).post(`/v1/admin/staff/${created.staff.id}/reset-credentials`).expect(200)).body as AdminStaffCredentials;
      expect(reset.temporaryPassword).not.toBe(created.temporaryPassword);
      await adminLogin(email, created.temporaryPassword, secret, 0, 401);
      await adminLogin(email, reset.temporaryPassword, secretOf(reset.otpauthUri));
    });

    it('stops an admin from changing their own access, and other roles from managing staff', async () => {
      expect((await as(root).patch(`/v1/admin/staff/${rootId}`, { role: 'ANALYST' }).expect(409)).body.code).toBe('ADMIN_SELF_CHANGE');
      await as(root).post(`/v1/admin/staff/${rootId}/reset-credentials`).expect(409);
      const ops = await adminToken('OPS_MANAGER', [angolaId]);
      await as(ops.token).get('/v1/admin/staff').expect(403);
      await as(ops.token).post('/v1/admin/staff', { email: 'x@vrumbora.test', displayName: 'X', role: 'SUPER_ADMIN' }).expect(403);
    });

    it('lets any admin change their own password, which signs out every session', async () => {
      const email = `pw-${Date.now()}@vrumbora.test`;
      const { totpSecret } = await createAdmin(ctx, { email, password: PASSWORD, role: 'ANALYST', scopeCountryIds: [angolaId] });
      const token = await adminLogin(email, PASSWORD, totpSecret);
      await as(token).post('/v1/admin/me/password', { currentPassword: 'wrong password here', newPassword: 'a brand new long password' }).expect(401);
      await as(token).post('/v1/admin/me/password', { currentPassword: PASSWORD, newPassword: 'a brand new long password' }).expect(204);
      await as(token).get('/v1/admin/me').expect(401);
      await adminLogin(email, 'a brand new long password', totpSecret, -1);
    });
  });

  describe('countries, cities and driver rules', () => {
    it('lets a super admin set commission and tax, and an operations manager only read them', async () => {
      const ops = await adminToken('OPS_MANAGER', [angolaId]);
      const list = (await as(ops.token).get('/v1/admin/settings/countries').expect(200)).body as AdminCountrySettingsDto[];
      expect(list.map((c) => c.id)).toEqual([angolaId]);
      const before = list[0]!;
      await as(ops.token).patch(`/v1/admin/settings/countries/${angolaId}`, { platformCommissionBps: 1 }).expect(403);

      const updated = (await as(root).patch(`/v1/admin/settings/countries/${angolaId}`, { platformCommissionBps: 1800, vatBps: 1400 }).expect(200))
        .body as AdminCountrySettingsDto;
      expect(updated).toMatchObject({ platformCommissionBps: 1800, vatBps: 1400 });
      const [row] = await ctx.db.select({ taxRules: countries.taxRules }).from(countries).where(eq(countries.id, angolaId));
      expect(row!.taxRules).toEqual({ vatBps: 1400, appliesTo: 'commission' });

      await as(root)
        .patch(`/v1/admin/settings/countries/${angolaId}`, { platformCommissionBps: before.platformCommissionBps, vatBps: before.vatBps })
        .expect(200);
    });

    it('pausing a country stops new sign-ins there at once (no stale cache)', async () => {
      const phone = nextPhone();
      await ctx.http().post('/v1/auth/otp/request').send({ phone }).expect(200);
      await ctx.redis.del(`otp:cooldown:${phone}`);
      await as(root).patch(`/v1/admin/settings/countries/${angolaId}`, { status: 'PAUSED' }).expect(200);
      try {
        expect((await ctx.http().post('/v1/auth/otp/request').send({ phone }).expect(422)).body.code).toBe('COUNTRY_NOT_SUPPORTED');
      } finally {
        await as(root).patch(`/v1/admin/settings/countries/${angolaId}`, { status: 'ACTIVE' }).expect(200);
      }
      await ctx.http().post('/v1/auth/otp/request').send({ phone }).expect(200);
    });

    it('edits city time zone and vehicle rules inside the manager’s own countries', async () => {
      const ops = await adminToken('OPS_MANAGER', [angolaId]);
      const other = await adminToken('OPS_MANAGER', ['00000000-0000-7000-8000-000000000000']);
      expect((await as(other.token).get('/v1/admin/settings/cities').expect(200)).body).toEqual([]);
      await as(other.token).patch(`/v1/admin/settings/cities/${luandaId}`, { timezone: 'Africa/Luanda' }).expect(404);

      expect((await as(ops.token).patch(`/v1/admin/settings/cities/${luandaId}`, { timezone: 'Mars/Olympus' }).expect(422)).body.code).toBe('TIMEZONE_INVALID');
      await as(ops.token).patch(`/v1/admin/settings/cities/${luandaId}`, { timezone: 'Africa/Luanda' }).expect(204);

      const cityList = (await as(ops.token).get('/v1/admin/settings/cities').expect(200)).body as AdminCitySettingsDto[];
      const luanda = cityList.find((c) => c.id === luandaId)!;
      const comfort = luanda.categories.find((c) => c.code === 'COMFORT')!;
      await as(ops.token).patch(`/v1/admin/settings/cities/${luandaId}/categories/${comfort.vehicleCategoryId}`, { maxVehicleAgeYears: 4 }).expect(204);
      const after = (await as(ops.token).get('/v1/admin/settings/cities').expect(200)).body as AdminCitySettingsDto[];
      expect(after.find((c) => c.id === luandaId)!.categories.find((c) => c.code === 'COMFORT')!.maxVehicleAgeYears).toBe(4);
      await as(ops.token)
        .patch(`/v1/admin/settings/cities/${luandaId}/categories/${comfort.vehicleCategoryId}`, { maxVehicleAgeYears: comfort.maxVehicleAgeYears })
        .expect(204);
    });

    it('edits which driver documents are required, with an audit entry', async () => {
      const ops = await adminToken('OPS_MANAGER', [angolaId]);
      const docs = (await as(ops.token).get('/v1/admin/settings/document-types').expect(200)).body as AdminDocumentTypeDto[];
      expect(docs.length).toBeGreaterThan(0);
      const doc = docs[0]!;
      const changed = (await as(ops.token).patch(`/v1/admin/settings/document-types/${doc.id}`, { requiresExpiry: !doc.requiresExpiry }).expect(200))
        .body as AdminDocumentTypeDto;
      expect(changed.requiresExpiry).toBe(!doc.requiresExpiry);
      await as(ops.token).patch(`/v1/admin/settings/document-types/${doc.id}`, { requiresExpiry: doc.requiresExpiry }).expect(200);
      const audits = await ctx.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'settings.document_type_updated'), eq(auditLogs.entityId, doc.id)));
      expect(audits.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('app-store review sign-in', () => {
    it('signs the reviewer in with the fixed code, without SMS, until it is switched off', async () => {
      const phone = nextPhone();
      const created = (await as(root).post('/v1/admin/review-access', { phone, label: 'Apple App Review', days: 30 }).expect(201)).body as ReviewAccessCreated;
      expect(created.code).toMatch(/^\d{6}$/);
      expect(JSON.stringify(created.access)).not.toContain(created.code);

      await ctx.http().post('/v1/auth/otp/request').send({ phone }).expect(200);
      expect(ctx.otp.sent.has(phone)).toBe(false);
      const wrong = created.code === '000000' ? '111111' : '000000';
      await ctx.http().post('/v1/auth/otp/verify').send({ phone, code: wrong, deviceId: 'review-device-01' }).expect(401);
      await ctx.http().post('/v1/auth/otp/verify').send({ phone, code: created.code, deviceId: 'review-device-01' }).expect(200);
      // Reusable: the reviewer may sign in again.
      await ctx.http().post('/v1/auth/otp/verify').send({ phone, code: created.code, deviceId: 'review-device-02' }).expect(200);

      const used = await ctx.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'auth.review_access_used'), eq(auditLogs.entityId, created.access.id)));
      expect(used).toHaveLength(2);

      expect((await as(root).post('/v1/admin/review-access', { phone, label: 'Duplicate', days: 5 }).expect(409)).body.code).toBe('REVIEW_ACCESS_EXISTS');

      await as(root).post(`/v1/admin/review-access/${created.access.id}/disable`).expect(200);
      await ctx.http().post('/v1/auth/otp/verify').send({ phone, code: created.code, deviceId: 'review-device-03' }).expect(401);
      await ctx.http().post('/v1/auth/otp/request').send({ phone }).expect(200);
      expect(ctx.otp.sent.has(phone)).toBe(true);

      // The same company number can get a new access later.
      await as(root).post('/v1/admin/review-access', { phone, label: 'Google Play review', days: 10 }).expect(201);
    });

    it('locks the number after too many wrong codes', async () => {
      const phone = nextPhone();
      const created = (await as(root).post('/v1/admin/review-access', { phone, label: 'Lockout test', days: 1 }).expect(201)).body as ReviewAccessCreated;
      const wrong = created.code === '000000' ? '111111' : '000000';
      const statuses: number[] = [];
      for (let i = 0; i < ctx.env.OTP_MAX_ATTEMPTS; i++) {
        statuses.push((await ctx.http().post('/v1/auth/otp/verify').send({ phone, code: wrong, deviceId: 'review-device-09' })).status);
      }
      expect(statuses.at(-1)).toBe(429);
      await ctx.http().post('/v1/auth/otp/verify').send({ phone, code: created.code, deviceId: 'review-device-09' }).expect(429);
    });

    it('never takes over a real customer’s number, and is for super admins only', async () => {
      const customer = await login(ctx);
      expect((await as(root).post('/v1/admin/review-access', { phone: customer.user.phoneE164, label: 'Not allowed', days: 1 }).expect(409)).body.code).toBe(
        'PHONE_IN_USE',
      );
      const ops = await adminToken('OPS_MANAGER', [angolaId]);
      await as(ops.token).get('/v1/admin/review-access').expect(403);
    });
  });

  describe('account deletion from the web', () => {
    it('does not reveal whether a number has an account', async () => {
      const phone = nextPhone();
      const res = (await ctx.http().post('/v1/privacy/deletion/start').send({ phone }).expect(200)).body;
      expect(res).toMatchObject({ resendAfterSec: expect.any(Number), expiresInSec: expect.any(Number) });
      expect(ctx.otp.sent.has(phone)).toBe(false);
      // Same cooldown as a real account.
      expect((await ctx.http().post('/v1/privacy/deletion/start').send({ phone }).expect(429)).body.code).toBe('OTP_COOLDOWN');
      await ctx.http().post('/v1/privacy/deletion/verify').send({ phone, code: '123456' }).expect(401);
    });

    it('proves the number by SMS, shows the credits at stake, and deletes on confirmation', async () => {
      const user = await login(ctx);
      const phone = user.user.phoneE164;
      const ledger = ctx.app.get(LedgerFacade);
      await ctx.db.transaction((tx) =>
        ledger.post(tx, {
          type: 'ADJUSTMENT',
          currency: 'AOA',
          idempotencyKey: `test:web-deletion:${user.user.id}`,
          createdBy: { type: 'SYSTEM' },
          lines: [
            { owner: { type: 'USER_CREDITS', userId: user.user.id }, amountMinor: 50_000, kind: 'ADJUSTMENT' },
            { owner: { type: 'PLATFORM', code: 'ADJUSTMENTS' }, amountMinor: -50_000, kind: 'ADJUSTMENT' },
          ],
        }),
      );
      await ctx.redis.del(`otp:cooldown:${phone}`);
      ctx.otp.sent.delete(phone);
      await ctx.http().post('/v1/privacy/deletion/start').send({ phone }).expect(200);
      const code = ctx.otp.sent.get(phone)!;
      expect(code).toMatch(/^\d{6}$/);
      const v = (await ctx.http().post('/v1/privacy/deletion/verify').send({ phone, code }).expect(200)).body as WebDeletionVerifyResponse;
      expect(v.credits).toEqual([{ currency: 'AOA', amountMinor: 50_000 }]);
      expect(v.hasDriverBalance).toBe(false);

      expect((await ctx.http().post('/v1/privacy/deletion/confirm').send({ ticket: v.ticket }).expect(409)).body.code).toBe('CREDITS_FORFEIT_REQUIRED');
      await ctx.http().post('/v1/privacy/deletion/confirm').send({ ticket: v.ticket, forfeitCredits: true }).expect(204);
      await as(user.accessToken).get('/v1/me').expect(401);
      expect((await ctx.http().post('/v1/privacy/deletion/confirm').send({ ticket: v.ticket, forfeitCredits: true }).expect(410)).body.code).toBe(
        'DELETION_TICKET_INVALID',
      );
    });
  });
});
