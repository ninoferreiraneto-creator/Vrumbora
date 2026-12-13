import type {
  AdminAuditResponse,
  AdminPromoDto,
  AdminTicketDetail,
  AdminTicketListResponse,
  DriverLedgerDto,
  FareQuoteResponse,
  PromoPreviewDto,
  ReconciliationReport,
  ReportSummary,
  RideDto,
  SupportTicketDto,
} from '@vrumbora/contracts';
import { eq } from 'drizzle-orm';
import { LedgerFacade } from '../src/modules/ledger/index.js';
import { totp } from '../src/common/crypto/totp.js';
import { VEHICLE_CATEGORY_IDS } from '../src/infrastructure/database/seed.js';
import { cities, rides, users } from '../src/infrastructure/database/schema/index.js';
import { createAdmin, createTestApp, login, makeApprovedDriver, nextPhone, resetRateLimits, type TestContext } from './setup/test-app.js';

const PICKUP = { lat: -8.8383, lng: 13.2344, address: 'Marginal de Luanda' };
const DROPOFF = { lat: -8.91, lng: 13.19, address: 'Talatona' };
const near = (dLatM: number) => ({ lat: PICKUP.lat + dLatM / 111_320, lng: PICKUP.lng });
const OTHER_COUNTRY = '00000000-0000-7000-8000-000000000000';

describe('Operations: promotions, support, reports, privacy and audit', () => {
  let ctx: TestContext;
  let angolaId: string;
  let luandaId: string;
  let ops: string;

  const as = (token: string) => ({
    get: (url: string) => ctx.http().get(url).auth(token, { type: 'bearer' }),
    post: (url: string, body: object = {}) => ctx.http().post(url).auth(token, { type: 'bearer' }).send(body),
    patch: (url: string, body: object) => ctx.http().patch(url).auth(token, { type: 'bearer' }).send(body),
  });

  async function passenger(name = 'Paula', phone = nextPhone()) {
    const t = await login(ctx, phone);
    await as(t.accessToken).patch('/v1/me', { firstName: name, lastName: 'Silva' }).expect(200);
    return { token: t.accessToken, userId: t.user.id, phone };
  }

  async function onlineDriver(at = near(500)) {
    const t = await login(ctx);
    await as(t.accessToken).patch('/v1/me', { firstName: 'Duarte', lastName: 'Lopes' }).expect(200);
    await makeApprovedDriver(ctx, t.user.id, VEHICLE_CATEGORY_IDS.ECONOMY);
    const sw = await as(t.accessToken).post('/v1/me/mode', { mode: 'DRIVER' }).expect(200);
    const token = sw.body.accessToken as string;
    await as(token).post('/v1/driver/availability', { online: true, location: at }).expect(200);
    return { token, userId: t.user.id, passengerToken: t.accessToken };
  }

  async function quote(p: string) {
    const q = (await as(p).post('/v1/fares/quote', { pickup: PICKUP, dropoff: DROPOFF }).expect(200)).body as FareQuoteResponse;
    return q.quotes.find((x) => x.categoryCode === 'ECONOMY')!;
  }

  async function request(p: string, status: number, promoCode?: string) {
    const e = await quote(p);
    return as(p).post('/v1/rides', { quoteId: e.quoteId, offerMinor: e.suggestedMinor, ...(promoCode ? { promoCode } : {}) }).expect(status);
  }

  async function finish(d: { token: string }, rideId: string) {
    await as(d.token).post(`/v1/driver/ride-requests/${rideId}/accept`).expect(200);
    for (const step of ['arrived', 'start']) await as(d.token).post(`/v1/driver/rides/${rideId}/${step}`).expect(200);
    return (await as(d.token).post(`/v1/driver/rides/${rideId}/complete`).expect(200)).body as RideDto;
  }

  async function adminToken(role: string, scopeCountryIds: string[] = []) {
    const email = `ops-${Math.random().toString(36).slice(2)}@vrumbora.test`;
    const password = 'correct horse battery staple';
    const { totpSecret } = await createAdmin(ctx, { email, password, role, scopeCountryIds });
    return (await ctx.http().post('/v1/admin/auth/login').send({ email, password, totp: totp(totpSecret) }).expect(200)).body.accessToken as string;
  }

  let promoSeq = 0;
  const code = () => `T${Date.now().toString(36).toUpperCase().slice(-6)}${++promoSeq}`;
  const hourAgo = () => new Date(Date.now() - 3_600_000).toISOString();
  const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
  const createPromo = (body: object) =>
    as(ops).post('/v1/admin/promos', { countryId: angolaId, kind: 'PERCENT', value: 1000, startsAt: hourAgo(), endsAt: inDays(7), ...body });
  const clearMap = async () => {
    const keys = [...(await ctx.redis.keys('geo:drivers:*')), ...(await ctx.redis.keys('driver:state:*')), 'dispatch:timers'];
    await ctx.redis.del(...keys);
  };
  const commission = (fare: number) => Math.round((fare * 1500) / 10000);

  beforeAll(async () => {
    ctx = await createTestApp();
    const [luanda] = await ctx.db.select({ id: cities.id, countryId: cities.countryId }).from(cities).limit(1);
    angolaId = luanda!.countryId;
    luandaId = luanda!.id;
    ops = await adminToken('OPS_MANAGER', [angolaId]);
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    await resetRateLimits(ctx);
    await clearMap();
  });

  describe('promotions', () => {
    it('validates, reserves, applies and pays the driver the full fare out of the platform', async () => {
      const c = code();
      const created = (await createPromo({ code: c.toLowerCase(), maxDiscountMinor: 50_000 }).expect(201)).body as AdminPromoDto;
      expect(created).toMatchObject({ code: c, active: true, redemptionCount: 0, currency: 'AOA' });
      // The same code cannot exist twice in one country.
      expect((await createPromo({ code: c }).expect(409)).body.code).toBe('PROMO_CODE_TAKEN');

      const p = await passenger();
      const d = await onlineDriver();
      const e = await quote(p.token);
      const preview = (await as(p.token).post('/v1/promos/validate', { code: c, quoteId: e.quoteId }).expect(200)).body as PromoPreviewDto;
      const expected = Math.min(Math.round(e.suggestedMinor / 10), 50_000);
      expect(preview).toMatchObject({ code: c, kind: 'PERCENT', value: 1000, estimatedDiscountMinor: expected });
      expect((await as(p.token).post('/v1/promos/validate', { code: 'NOPE999' }).expect(422)).body.code).toBe('PROMO_INVALID');

      const ride = (await as(p.token).post('/v1/rides', { quoteId: e.quoteId, offerMinor: e.suggestedMinor, promoCode: c }).expect(201)).body as RideDto;
      expect(ride.promo).toMatchObject({ code: c, status: 'RESERVED' });
      const done = await finish(d, ride.id);
      const discount = Math.min(Math.round(done.agreedFareMinor! / 10), 50_000);
      expect(done.promo).toEqual({ code: c, discountMinor: discount, status: 'APPLIED' });
      expect(done.cashPayableMinor).toBe(done.agreedFareMinor! - discount);

      // Driver collects less cash, the platform covers the discount: net balance = discount − commission.
      const l = (await as(d.token).get('/v1/driver/ledger').expect(200)).body as DriverLedgerDto;
      expect(l.balanceMinor).toBe(discount - commission(done.agreedFareMinor!));
      expect(l.recent.map((t) => t.kind).sort()).toEqual(['COMMISSION', 'PROMO_DISCOUNT']);

      // Per-user limit is 1 by default.
      expect((await request(p.token, 409, c)).body.code).toBe('PROMO_ALREADY_USED');

      const fin = await adminToken('FINANCE', [angolaId]);
      const rec = (await as(fin).get('/v1/admin/finance/reconciliation').expect(200)).body as ReconciliationReport;
      expect(rec.ok).toBe(true);
      expect(rec.currencies.find((x) => x.currency === 'AOA')!.promotionsCostMinor).toBeGreaterThanOrEqual(discount);

      const list = (await as(ops).get('/v1/admin/promos').expect(200)).body as AdminPromoDto[];
      expect(list.find((x) => x.id === created.id)).toMatchObject({ redemptionCount: 1, appliedCount: 1, totalDiscountMinor: discount });
    });

    it('releases the reservation when the ride is cancelled, and enforces limits and windows', async () => {
      const c = code();
      const promo = (await createPromo({ code: c, kind: 'FIXED', value: 20_000, maxRedemptions: 1 }).expect(201)).body as AdminPromoDto;
      const p = await passenger();
      await onlineDriver();
      const ride = (await request(p.token, 201, c)).body as RideDto;
      // While reserved, nobody else can take the single use.
      const other = await passenger('Olga');
      expect((await request(other.token, 409, c)).body.code).toBe('PROMO_EXHAUSTED');
      await as(p.token).post(`/v1/rides/${ride.id}/cancel`, { reason: 'Changed plans' }).expect(200);
      const after = (await as(ops).get('/v1/admin/promos').expect(200)).body as AdminPromoDto[];
      expect(after.find((x) => x.id === promo.id)!.redemptionCount).toBe(0);
      const again = (await request(other.token, 201, c)).body as RideDto;
      await as(other.token).post(`/v1/rides/${again.id}/cancel`, { reason: 'Test' }).expect(200);

      // Paused codes are invalid; future codes are not yet valid; first-ride-only rejects existing riders.
      await as(ops).patch(`/v1/admin/promos/${promo.id}`, { active: false }).expect(200);
      expect((await as(p.token).post('/v1/promos/validate', { code: c }).expect(422)).body.code).toBe('PROMO_INVALID');
      const future = code();
      await createPromo({ code: future, startsAt: inDays(1), endsAt: inDays(2) }).expect(201);
      expect((await as(p.token).post('/v1/promos/validate', { code: future }).expect(422)).body.code).toBe('PROMO_EXPIRED');
      const big = code();
      await createPromo({ code: big, minFareMinor: 999_999_999 }).expect(201);
      expect((await request(p.token, 422, big)).body.code).toBe('PROMO_NOT_ELIGIBLE');
    });

    it('keeps promotion management to operations and finance in their own countries', async () => {
      const support = await adminToken('SUPPORT_AGENT', [angolaId]);
      await as(support).get('/v1/admin/promos').expect(403);
      const elsewhere = await adminToken('OPS_MANAGER', [OTHER_COUNTRY]);
      expect(((await as(elsewhere).get('/v1/admin/promos').expect(200)).body as unknown[]).length).toBe(0);
      await as(elsewhere).post('/v1/admin/promos', { countryId: angolaId, code: code(), kind: 'PERCENT', value: 500, startsAt: hourAgo(), endsAt: inDays(1) }).expect(404);
      // Percentages above 100 % are refused by validation.
      await createPromo({ code: code(), value: 10_001 }).expect(422);
    });
  });

  describe('support', () => {
    it('runs a ticket from the app to the support team and back', async () => {
      const p = await passenger('Sara');
      const created = (await as(p.token).post('/v1/support/tickets', { category: 'LOST_ITEM', subject: 'Esqueci o guarda-chuva', body: 'Ficou no banco de trás.' }).expect(201)).body as SupportTicketDto;
      expect(created).toMatchObject({ status: 'OPEN', role: 'PASSENGER', messages: [{ author: 'USER' }] });

      const agent = await adminToken('SUPPORT_AGENT', [angolaId]);
      const list = (await as(agent).get('/v1/admin/support/tickets').expect(200)).body as AdminTicketListResponse;
      expect(list.items.some((t) => t.id === created.id)).toBe(true);
      expect(list.openCount).toBeGreaterThanOrEqual(1);
      // Other countries' agents do not see it.
      const far = await adminToken('SUPPORT_AGENT', [OTHER_COUNTRY]);
      await as(far).get(`/v1/admin/support/tickets/${created.id}`).expect(404);
      // Finance is not a support role.
      await as(await adminToken('FINANCE', [angolaId])).get('/v1/admin/support/tickets').expect(403);

      const detail = (await as(agent).post(`/v1/admin/support/tickets/${created.id}/actions`, { body: 'Encontrámos. Pode levantar amanhã.' }).expect(200)).body as AdminTicketDetail;
      expect(detail.status).toBe('ANSWERED');
      expect(detail.assignedTo).not.toBeNull();
      expect(detail.messages[1]!.staffName).not.toBeNull();

      // The customer sees the answer without the staff name, and a notification.
      const mine = (await as(p.token).get(`/v1/support/tickets/${created.id}`).expect(200)).body as SupportTicketDto & { messages: object[] };
      expect(mine.messages.map((m) => (m as { author: string }).author)).toEqual(['USER', 'ADMIN']);
      expect(JSON.stringify(mine)).not.toContain('staffName');
      // The notification is written by an event handler after the reply returns: wait for it.
      await vi.waitFor(async () => {
        const inbox = (await as(p.token).get('/v1/notifications').expect(200)).body as { items: { type: string }[] };
        expect(inbox.items.some((n) => n.type === 'SUPPORT_REPLY')).toBe(true);
      }, { timeout: 5000, interval: 100 });

      // A reply re-opens; closing ends it; closed tickets reject more messages.
      expect(((await as(p.token).post(`/v1/support/tickets/${created.id}/messages`, { body: 'Obrigada!' }).expect(200)).body as SupportTicketDto).status).toBe('OPEN');
      expect(((await as(p.token).post(`/v1/support/tickets/${created.id}/close`).expect(200)).body as SupportTicketDto).status).toBe('RESOLVED');
      expect((await as(p.token).post(`/v1/support/tickets/${created.id}/messages`, { body: 'Mais uma' }).expect(409)).body.code).toBe('TICKET_CLOSED');

      // Customers cannot read each other's tickets or attach someone else's ride.
      const stranger = await passenger('Rui');
      await as(stranger.token).get(`/v1/support/tickets/${created.id}`).expect(404);
      await as(stranger.token).post('/v1/support/tickets', { category: 'RIDE', subject: 'Viagem', body: 'x', rideId: created.id }).expect(404);
    });
  });

  describe('reports', () => {
    it('summarises the period without personal data and exports a CSV', async () => {
      const p = await passenger();
      const d = await onlineDriver();
      const ride = (await request(p.token, 201)).body as RideDto;
      const done = await finish(d, ride.id);

      // Report days are Luanda's calendar days, not UTC ones.
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Luanda' }).format(new Date());
      const analyst = await adminToken('ANALYST', [angolaId]);
      const s = (await as(analyst).get(`/v1/admin/reports/summary?from=${today}&to=${today}`).expect(200)).body as ReportSummary;
      expect(s.rides.completed).toBeGreaterThanOrEqual(1);
      expect(s.rides.requested).toBeGreaterThanOrEqual(s.rides.completed);
      expect(s.days).toHaveLength(1);
      expect(s.timezone).toBe('Africa/Luanda');
      const aoa = s.money.find((m) => m.currency === 'AOA')!;
      expect(aoa.grossFareMinor).toBeGreaterThanOrEqual(done.agreedFareMinor!);
      expect(aoa.commissionMinor).toBeGreaterThanOrEqual(commission(done.agreedFareMinor!));

      const byCity = (await as(analyst).get(`/v1/admin/reports/summary?from=${today}&to=${today}&cityId=${luandaId}`).expect(200)).body as ReportSummary;
      expect(byCity.cityId).toBe(luandaId);
      // Out-of-scope analysts see nothing; ranges are bounded.
      const far = await adminToken('ANALYST', [OTHER_COUNTRY]);
      expect(((await as(far).get(`/v1/admin/reports/summary?from=${today}&to=${today}`).expect(200)).body as ReportSummary).rides.requested).toBe(0);
      await as(analyst).get('/v1/admin/reports/summary?from=2020-01-01&to=2023-01-01').expect(422);
      await as(await adminToken('SUPPORT_AGENT', [angolaId])).get(`/v1/admin/reports/summary?from=${today}&to=${today}`).expect(403);

      const csv = await as(analyst).get(`/v1/admin/reports/rides.csv?from=${today}&to=${today}`).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.text).toContain(ride.id);
      expect(csv.text).not.toContain(p.phone);
      expect(csv.text).not.toContain('Paula');
    });
  });

  describe('report days in local time', () => {
    it('counts a trip at 00:30 in Luanda on that local day, not on the UTC day before', async () => {
      const p = await passenger();
      const d = await onlineDriver();
      const ride = (await request(p.token, 201)).body as RideDto;
      await finish(d, ride.id);
      // 00:30 on 10 March 2026 in Luanda (UTC+1) is 23:30 on 9 March in UTC.
      await ctx.db.update(rides).set({ requestedAt: new Date('2026-03-09T23:30:00Z') }).where(eq(rides.id, ride.id));
      const analyst = await adminToken('ANALYST', [angolaId]);
      const day10 = await as(analyst).get('/v1/admin/reports/rides.csv?from=2026-03-10&to=2026-03-10').expect(200);
      expect(day10.text).toContain(`${ride.id},2026-03-09T23:30:00Z,2026-03-10 00:30`);
      const day9 = await as(analyst).get('/v1/admin/reports/rides.csv?from=2026-03-09&to=2026-03-09').expect(200);
      expect(day9.text).not.toContain(ride.id);
      const s = (await as(analyst).get('/v1/admin/reports/summary?from=2026-03-10&to=2026-03-10').expect(200)).body as ReportSummary;
      expect(s.days[0]).toMatchObject({ date: '2026-03-10' });
      expect(s.days[0]!.requested).toBeGreaterThanOrEqual(1);
    });
  });

  describe('privacy and audit', () => {
    it('exports the user data and deletes the account so the number can sign up again', async () => {
      const p = await passenger('Ana');
      await as(p.token).post('/v1/support/tickets', { category: 'ACCOUNT', subject: 'Dúvida', body: 'Olá' }).expect(201);
      const exp = await as(p.token).get('/v1/me/export').expect(200);
      expect(exp.body.user).toMatchObject({ id: p.userId, firstName: 'Ana', phone: p.phone });
      expect(exp.body.supportTickets).toHaveLength(1);

      expect((await as(p.token).post('/v1/me/delete', { confirm: 'sim' }).expect(422)).body.code).toBe('CONFIRMATION_REQUIRED');
      await as(p.token).post('/v1/me/delete', { confirm: 'apagar' }).expect(204);
      // The old session is dead and the person is anonymised.
      await as(p.token).get('/v1/me').expect(401);
      const [u] = await ctx.db.select().from(users).where(eq(users.id, p.userId));
      expect(u).toMatchObject({ status: 'DELETED', firstName: null, lastName: null, phoneE164: `deleted:${p.userId}` });
      // The same phone number registers as a brand-new person (after the normal SMS resend wait).
      await ctx.redis.del(`otp:cooldown:${p.phone}`);
      const fresh = await passenger('Ana', p.phone);
      expect(fresh.userId).not.toBe(p.userId);
    });

    it('lets a passenger give up unused credits to delete the account, recorded in the books', async () => {
      const p = await passenger('Clara');
      const ledger = ctx.app.get(LedgerFacade);
      await ctx.db.transaction((tx) =>
        ledger.post(tx, {
          type: 'ADJUSTMENT',
          currency: 'AOA',
          idempotencyKey: `test:credits:${p.userId}`,
          createdBy: { type: 'SYSTEM' },
          lines: [
            { owner: { type: 'USER_CREDITS', userId: p.userId }, amountMinor: 120_000, kind: 'ADJUSTMENT' },
            { owner: { type: 'PLATFORM', code: 'ADJUSTMENTS' }, amountMinor: -120_000, kind: 'ADJUSTMENT' },
          ],
        }),
      );
      const refused = (await as(p.token).post('/v1/me/delete', { confirm: 'APAGAR' }).expect(409)).body;
      expect(refused.code).toBe('CREDITS_FORFEIT_REQUIRED');
      expect(refused.params).toMatchObject({ currency: 'AOA', amountMinor: 120_000 });
      await as(p.token).post('/v1/me/delete', { confirm: 'APAGAR', forfeitCredits: true }).expect(204);
      expect(await ledger.balance({ type: 'USER_CREDITS', userId: p.userId }, 'AOA')).toBe(0);
      const fin = await adminToken('FINANCE', [angolaId]);
      expect(((await as(fin).get('/v1/admin/finance/reconciliation').expect(200)).body as ReconciliationReport).ok).toBe(true);
    });

    it('refuses deletion while money is owed or a ride is active', async () => {
      const p = await passenger();
      const d = await onlineDriver();
      const ride = (await request(p.token, 201)).body as RideDto;
      expect((await as(p.token).post('/v1/me/delete', { confirm: 'DELETE' }).expect(409)).body.code).toBe('ACTIVE_RIDE_IN_PROGRESS');
      await finish(d, ride.id);
      // The driver now owes commission.
      expect((await as(d.passengerToken).post('/v1/me/delete', { confirm: 'DELETE' }).expect(409)).body.code).toBe('ACCOUNT_HAS_BALANCE');
    });

    it('shows the audit log to the super admin only', async () => {
      await as(ops).get('/v1/admin/audit').expect(403);
      const root = await adminToken('SUPER_ADMIN');
      const page = (await as(root).get('/v1/admin/audit?action=promo&limit=5').expect(200)).body as AdminAuditResponse;
      expect(page.items.length).toBeGreaterThan(0);
      expect(page.items.every((i) => i.action.startsWith('promo'))).toBe(true);
      expect(page.items[0]!.actorName).not.toBeNull();
      if (page.nextCursor) {
        const next = (await as(root).get(`/v1/admin/audit?action=promo&limit=5&cursor=${page.nextCursor}`).expect(200)).body as AdminAuditResponse;
        expect(next.items[0]?.id).not.toBe(page.items[0]!.id);
      }
    });
  });
});
