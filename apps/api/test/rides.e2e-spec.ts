import type { AdminRideDetail, FareQuoteResponse, PricedCategoryDto, PricingRuleDto, RideDto, RideRequestDto } from '@vrumbora/contracts';
import { eq, sql } from 'drizzle-orm';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import { totp } from '../src/common/crypto/totp.js';
import { VEHICLE_CATEGORY_IDS } from '../src/infrastructure/database/seed.js';
import { cities, rideStatusHistory } from '../src/infrastructure/database/schema/index.js';
import { DispatchService } from '../src/modules/rides/index.js';
import { createAdmin, createTestApp, login, makeApprovedDriver, nextPhone, resetRateLimits, type TestContext } from './setup/test-app.js';

const PASSWORD = 'correct horse battery staple';
// Points inside the Luanda operating area (≈ distances noted).
const PICKUP = { lat: -8.8383, lng: 13.2344, address: 'Marginal de Luanda' };
const DROPOFF = { lat: -8.9100, lng: 13.1900, address: 'Talatona' }; // ~9 km away
/** Offsets in metres → coordinates near the pickup. */
const near = (dLatM: number, dLngM = 0) => ({
  lat: PICKUP.lat + dLatM / 111_320,
  lng: PICKUP.lng + dLngM / (111_320 * Math.cos((PICKUP.lat * Math.PI) / 180)),
});

let adminCounter = 0;

describe('Rides: quotes, dispatch, lifecycle', () => {
  let ctx: TestContext;
  let dispatch: DispatchService;
  let luandaId: string;
  let angolaId: string;

  const as = (token: string) => ({
    get: (url: string) => ctx.http().get(url).auth(token, { type: 'bearer' }),
    post: (url: string, body: object = {}) => ctx.http().post(url).auth(token, { type: 'bearer' }).send(body),
    patch: (url: string, body: object) => ctx.http().patch(url).auth(token, { type: 'bearer' }).send(body),
    del: (url: string) => ctx.http().delete(url).auth(token, { type: 'bearer' }),
  });

  async function passenger(name = 'Paula'): Promise<string> {
    const t = await login(ctx);
    await as(t.accessToken).patch('/v1/me', { firstName: name }).expect(200);
    return t.accessToken;
  }

  /** An approved driver in Driver Mode, online at `at` (default: 500 m from the pickup). */
  async function onlineDriver(at = near(500), category: string = VEHICLE_CATEGORY_IDS.ECONOMY) {
    const t = await login(ctx);
    await as(t.accessToken).patch('/v1/me', { firstName: 'Duarte', lastName: 'Lopes' }).expect(200);
    const driverProfileId = await makeApprovedDriver(ctx, t.user.id, category);
    const sw = await as(t.accessToken).post('/v1/me/mode', { mode: 'DRIVER' }).expect(200);
    const token = sw.body.accessToken as string;
    await as(token).post('/v1/driver/availability', { online: true, location: at }).expect(200);
    return { token, driverProfileId, userId: t.user.id };
  }

  async function quote(token: string, body: object = { pickup: PICKUP, dropoff: DROPOFF }) {
    return (await as(token).post('/v1/fares/quote', body).expect(200)).body as FareQuoteResponse;
  }

  async function requestRide(token: string, offer?: (q: FareQuoteResponse['quotes'][number]) => number) {
    const q = await quote(token);
    const economy = q.quotes.find((x) => x.categoryCode === 'ECONOMY')!;
    const res = await as(token)
      .post('/v1/rides', { quoteId: economy.quoteId, offerMinor: offer ? offer(economy) : economy.suggestedMinor })
      .expect(201);
    return res.body as RideDto;
  }

  /** Admins are scoped to Angola unless told otherwise (an empty scope sees nothing). */
  async function adminToken(role: string, scopeCountryIds: string[] = [angolaId]): Promise<string> {
    adminCounter += 1;
    const email = `rides-${role.toLowerCase()}-${adminCounter}@example.test`;
    const { totpSecret } = await createAdmin(ctx, { email, password: PASSWORD, role, scopeCountryIds });
    const res = await ctx.http().post('/v1/admin/auth/login').send({ email, password: PASSWORD, totp: totp(totpSecret) }).expect(200);
    return res.body.accessToken as string;
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    dispatch = ctx.app.get(DispatchService);
    const [luanda] = await ctx.db.select({ id: cities.id, countryId: cities.countryId }).from(cities).limit(1);
    luandaId = luanda!.id;
    angolaId = luanda!.countryId;
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetRateLimits(ctx);
    // Each test starts with an empty map: drivers from other tests are not around.
    const keys = [...(await ctx.redis.keys('geo:drivers:*')), ...(await ctx.redis.keys('driver:state:*')), 'dispatch:timers'];
    await ctx.redis.del(...keys);
  });

  // ---- Quotes ---------------------------------------------------------------------------

  it('quotes every enabled category with an active price list', async () => {
    const t = await passenger();
    const q = await quote(t);
    expect(q.currency).toBe('AOA');
    expect(q.currencyMinorUnit).toBe(2);
    expect(q.distanceM).toBeGreaterThan(5_000);
    // XL and Black are disabled in Luanda at launch.
    expect(q.quotes.map((x) => x.categoryCode)).toEqual(['ECONOMY', 'MOTO', 'COMFORT']);
    for (const x of q.quotes) {
      expect(x.minimumFloorMinor).toBeLessThanOrEqual(x.suggestedMinor);
      expect(x.suggestedMinor).toBeLessThanOrEqual(x.maximumOfferMinor);
      expect(x.suggestedMinor % x.roundingIncrementMinor).toBe(0);
    }
    const economy = q.quotes[0]!;
    const comfort = q.quotes[2]!;
    expect(comfort.suggestedMinor).toBeGreaterThan(economy.suggestedMinor);
  });

  it('refuses quotes outside a served city, for tiny trips and in Driver Mode', async () => {
    const t = await passenger();
    const lisbon = { lat: 38.72, lng: -9.14 };
    expect((await as(t).post('/v1/fares/quote', { pickup: lisbon, dropoff: DROPOFF }).expect(422)).body.code).toBe('LOCATION_NOT_SERVED');
    expect((await as(t).post('/v1/fares/quote', { pickup: PICKUP, dropoff: near(50) }).expect(422)).body.code).toBe('TRIP_TOO_SHORT');
    const d = await onlineDriver();
    expect((await as(d.token).post('/v1/fares/quote', { pickup: PICKUP, dropoff: DROPOFF }).expect(403)).body.code).toBe('WRONG_MODE');
  });

  it('validates the passenger offer against the quote', async () => {
    const t = await passenger();
    const q = await quote(t);
    const e = q.quotes[0]!;
    const low = await as(t).post('/v1/rides', { quoteId: e.quoteId, offerMinor: e.minimumFloorMinor - e.roundingIncrementMinor }).expect(422);
    expect(low.body.code).toBe('OFFER_OUT_OF_RANGE');
    const high = await as(t).post('/v1/rides', { quoteId: e.quoteId, offerMinor: e.maximumOfferMinor + e.roundingIncrementMinor }).expect(422);
    expect(high.body.code).toBe('OFFER_OUT_OF_RANGE');
    const odd = await as(t).post('/v1/rides', { quoteId: e.quoteId, offerMinor: e.suggestedMinor + 1 }).expect(422);
    expect(odd.body.code).toBe('OFFER_OUT_OF_RANGE');
    const other = await passenger();
    await as(other).post('/v1/rides', { quoteId: e.quoteId, offerMinor: e.suggestedMinor }).expect(404);
  });

  // ---- Full cash ride -------------------------------------------------------------------

  it('runs a cash ride end to end: request → offer → accept → arrive → start → complete', async () => {
    const p = await passenger('Paula');
    const d = await onlineDriver(near(800));
    const ride = await requestRide(p, (e) => e.suggestedMinor + e.roundingIncrementMinor * 2);
    expect(ride.status).toBe('SEARCHING');
    expect(ride.searchExpiresAt).not.toBeNull();

    const requests = (await as(d.token).get('/v1/driver/ride-requests').expect(200)).body as RideRequestDto[];
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ rideId: ride.id, offerMinor: ride.offerMinor, passengerFirstName: 'Paula' });
    expect(requests[0]!.distanceToPickupM).toBeGreaterThan(600);
    expect(requests[0]!.distanceToPickupM).toBeLessThan(1000);

    const accepted = (await as(d.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(200)).body as RideDto;
    expect(accepted).toMatchObject({ status: 'DRIVER_ASSIGNED', agreedFareMinor: ride.offerMinor, viewer: 'DRIVER' });
    expect(accepted.passenger?.firstName).toBe('Paula');
    expect(accepted.passenger?.phoneE164).toMatch(/^\+244/);
    expect((await as(d.token).get('/v1/driver/availability').expect(200)).body).toMatchObject({ online: true, onRideId: ride.id });

    // The passenger sees who is coming, and where they are.
    const now = Date.now();
    await as(d.token)
      .post('/v1/driver/location', { points: [{ ...near(600), heading: 180, accuracy: 10, at: new Date(now).toISOString() }] })
      .expect(200);
    const seen = (await as(p).get('/v1/rides/active').expect(200)).body.ride as RideDto;
    expect(seen.status).toBe('DRIVER_ASSIGNED');
    expect(seen.driver).toMatchObject({ firstName: 'Duarte', vehicle: { make: 'Toyota', model: 'Corolla', color: 'WHITE' } });
    expect(seen.driver?.phoneE164).toMatch(/^\+244/);
    expect(seen.driver?.location?.heading).toBe(180);

    await as(d.token).post(`/v1/driver/rides/${ride.id}/arrived`).expect(200);
    await as(d.token).post(`/v1/driver/rides/${ride.id}/start`).expect(200);
    // Trip: three fixes ~1 km apart while IN_PROGRESS build the trace.
    await as(d.token)
      .post('/v1/driver/location', {
        points: [0, 1000, 2000].map((m, i) => ({ ...near(-m), accuracy: 8, at: new Date(now + 1000 * (i + 1)).toISOString() })),
      })
      .expect(200);
    const done = (await as(d.token).post(`/v1/driver/rides/${ride.id}/complete`).expect(200)).body as RideDto;
    expect(done.status).toBe('COMPLETED');
    expect(done.agreedFareMinor).toBe(ride.offerMinor);
    expect(done.actualDistanceM).toBeGreaterThan(1900);
    expect(done.actualDistanceM).toBeLessThan(2100);
    // Contact details are hidden once the ride is over.
    expect(done.passenger?.phoneE164 ?? null).toBeNull();

    expect((await as(p).get('/v1/rides/active').expect(200)).body.ride).toBeNull();
    expect((await as(d.token).get('/v1/driver/availability').expect(200)).body).toMatchObject({ online: true, onRideId: null });
    const history = await ctx.db.select().from(rideStatusHistory).where(eq(rideStatusHistory.rideId, ride.id));
    expect(history.map((h) => h.toStatus)).toEqual(['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'COMPLETED']);
    const [trace] = await ctx.db.execute<{ n: number }>(sql`SELECT ST_NPoints(route_trace::geometry) AS n FROM rides WHERE id = ${ride.id}`);
    expect(Number(trace!.n)).toBeGreaterThanOrEqual(2);
  });

  it('lets exactly one of two drivers win the same ride', async () => {
    const p = await passenger();
    const a = await onlineDriver(near(300));
    const b = await onlineDriver(near(-300));
    const ride = await requestRide(p);
    const [ra, rb] = await Promise.all([
      as(a.token).post(`/v1/driver/ride-requests/${ride.id}/accept`),
      as(b.token).post(`/v1/driver/ride-requests/${ride.id}/accept`),
    ]);
    const codes = [ra.status, rb.status].sort();
    expect(codes).toEqual([200, 409]);
    expect([ra.body.code, rb.body.code]).toContain('RIDE_ALREADY_TAKEN');
    // The loser is free for the next ride; the winner is busy.
    const loser = ra.status === 409 ? a : b;
    expect((await as(loser.token).get('/v1/driver/availability').expect(200)).body.onRideId).toBeNull();
  });

  it('enforces one active ride per passenger and one ride per quote', async () => {
    const p = await passenger();
    await onlineDriver();
    const q = await quote(p);
    const e = q.quotes[0]!;
    await as(p).post('/v1/rides', { quoteId: e.quoteId, offerMinor: e.suggestedMinor }).expect(201);
    const again = await as(p).post('/v1/rides', { quoteId: e.quoteId, offerMinor: e.suggestedMinor }).expect(409);
    expect(again.body.code).toBe('QUOTE_ALREADY_USED');
    const moto = q.quotes.find((x) => x.categoryCode === 'MOTO')!;
    const second = await as(p).post('/v1/rides', { quoteId: moto.quoteId, offerMinor: moto.suggestedMinor }).expect(409);
    expect(second.body.code).toBe('ACTIVE_RIDE_IN_PROGRESS');
    // No switching to Driver Mode in the middle of a ride either.
    expect((await as(p).post('/v1/me/mode', { mode: 'DRIVER' })).status).toBeGreaterThanOrEqual(400);
  });

  it('pushes requests to the driver and status/location to the passenger over the socket', async () => {
    const server = ctx.app.getHttpServer();
    if (!server.listening) await new Promise<void>((r) => server.listen(0, () => r()));
    const port = (server.address() as AddressInfo).port;
    const connect = async (token: string) => {
      const s = io(`http://127.0.0.1:${port}/realtime`, { auth: { token }, transports: ['websocket'] });
      await new Promise<void>((resolve, reject) => {
        s.on('connect', () => resolve());
        s.on('connect_error', reject);
      });
      return s;
    };
    const next = <T>(s: Socket, type: string) => new Promise<{ type: string; data: T }>((resolve) => s.once(type, resolve));

    const p = await passenger();
    const d = await onlineDriver();
    const sockets = [await connect(p), await connect(d.token)];
    const [ps, ds] = sockets as [Socket, Socket];
    try {
      const offered = next<RideRequestDto>(ds, 'ride.request.new');
      const ride = await requestRide(p);
      expect((await offered).data.rideId).toBe(ride.id);

      const assigned = next<{ rideId: string; status: string }>(ps, 'ride.status_changed');
      await as(d.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(200);
      expect((await assigned).data).toMatchObject({ rideId: ride.id, status: 'DRIVER_ASSIGNED' });

      const moved = next<{ lat: number }>(ps, 'ride.driver_location');
      await as(d.token).post('/v1/driver/location', { points: [{ ...near(250), at: new Date().toISOString() }] }).expect(200);
      expect((await moved).data.lat).toBeCloseTo(near(250).lat, 5);
    } finally {
      for (const s of sockets) s.disconnect();
    }
  });

  // ---- Dispatch -------------------------------------------------------------------------

  it('widens the search ring by ring, then gives up with NO_DRIVERS_FOUND', async () => {
    const p = await passenger();
    const far = await onlineDriver(near(3_000)); // outside ring 1 (2 km), inside ring 2 (4 km)
    const moto = await onlineDriver(near(200), VEHICLE_CATEGORY_IDS.MOTO); // wrong category
    const ride = await requestRide(p);
    expect((await as(far.token).get('/v1/driver/ride-requests').expect(200)).body).toHaveLength(0);
    expect((await as(moto.token).get('/v1/driver/ride-requests').expect(200)).body).toHaveLength(0);

    const t0 = new Date(ride.requestedAt).getTime();
    expect(await dispatch.processDue(new Date(t0 + 26_000))).toBe(1);
    expect((await as(far.token).get('/v1/driver/ride-requests').expect(200)).body).toHaveLength(1);

    await dispatch.processDue(new Date(t0 + 52_000)); // ring 3 (7 km)
    await dispatch.processDue(new Date(t0 + 80_000)); // search window over
    const final = (await as(p).get(`/v1/rides/${ride.id}`).expect(200)).body as RideDto;
    expect(final.status).toBe('NO_DRIVERS_FOUND');
    expect((await as(far.token).get('/v1/driver/ride-requests').expect(200)).body).toHaveLength(0);
    // The passenger is free to ask again.
    expect((await as(p).get('/v1/rides/active').expect(200)).body.ride).toBeNull();
  });

  it('moves to the next ring at once when every notified driver declines', async () => {
    const p = await passenger();
    const close = await onlineDriver(near(500));
    const far = await onlineDriver(near(3_000));
    const ride = await requestRide(p);
    await as(close.token).post(`/v1/driver/ride-requests/${ride.id}/decline`).expect(204);
    await dispatch.processDue(new Date(Date.now() + 1000));
    expect((await as(far.token).get('/v1/driver/ride-requests').expect(200)).body).toHaveLength(1);
    // A driver who declined is not asked again, and cannot accept.
    expect((await as(close.token).get('/v1/driver/ride-requests').expect(200)).body).toHaveLength(0);
    expect((await as(close.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(404)).body.code).toBe('RIDE_REQUEST_NOT_FOUND');
  });

  it('puts the ride back to searching when the driver backs out, excluding that driver', async () => {
    const p = await passenger();
    const first = await onlineDriver(near(400));
    const ride = await requestRide(p);
    await as(first.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(200);
    const second = await onlineDriver(near(700));
    await as(first.token).post(`/v1/driver/rides/${ride.id}/cancel`, { reason: 'Flat tyre' }).expect(204);

    const again = (await as(p).get(`/v1/rides/${ride.id}`).expect(200)).body as RideDto;
    expect(again).toMatchObject({ status: 'SEARCHING', driver: null, agreedFareMinor: null });
    expect((await as(second.token).get('/v1/driver/ride-requests').expect(200)).body).toHaveLength(1);
    expect((await as(first.token).get('/v1/driver/ride-requests').expect(200)).body).toHaveLength(0);
    await as(second.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(200);
  });

  it('lets the passenger cancel while searching and withdraws the request', async () => {
    const p = await passenger();
    const d = await onlineDriver();
    const ride = await requestRide(p);
    const cancelled = (await as(p).post(`/v1/rides/${ride.id}/cancel`, { reason: 'Changed plans' }).expect(200)).body as RideDto;
    expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelledBy: 'PASSENGER', cancellationReason: 'Changed plans' });
    expect((await as(d.token).get('/v1/driver/ride-requests').expect(200)).body).toHaveLength(0);
    expect((await as(d.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(409)).body.code).toBe('RIDE_ALREADY_TAKEN');
    // Illegal transitions are refused.
    expect((await as(p).post(`/v1/rides/${ride.id}/cancel`, {}).expect(409)).body.code).toBe('INVALID_RIDE_TRANSITION');
  });

  it('never offers a ride to the passenger’s own driver profile', async () => {
    const phone = nextPhone();
    const asDriver = await login(ctx, phone, 'device-driver-01');
    await makeApprovedDriver(ctx, asDriver.user.id, VEHICLE_CATEGORY_IDS.ECONOMY);
    const sw = await as(asDriver.accessToken).post('/v1/me/mode', { mode: 'DRIVER' }).expect(200);
    await as(sw.body.accessToken).post('/v1/driver/availability', { online: true, location: near(300) }).expect(200);
    await ctx.redis.del(`otp:cooldown:${phone}`); // second device, same phone, right away
    const asPassenger = await login(ctx, phone, 'device-passenger-01');
    await requestRide(asPassenger.accessToken);
    expect((await as(sw.body.accessToken).get('/v1/driver/ride-requests').expect(200)).body).toHaveLength(0);
  });

  // ---- Availability ---------------------------------------------------------------------

  it('keeps drivers honest about availability', async () => {
    const d = await onlineDriver();
    const lisbon = { lat: 38.72, lng: -9.14 };
    expect((await as(d.token).post('/v1/driver/availability', { online: true, location: lisbon }).expect(422)).body.code).toBe('LOCATION_NOT_SERVED');
    expect((await as(d.token).post('/v1/driver/availability', { online: true }).expect(422)).body.code).toBe('VALIDATION_FAILED');
    // Stale or inaccurate fixes are ignored.
    const ack = await as(d.token)
      .post('/v1/driver/location', {
        points: [
          { ...near(100), accuracy: 500, at: new Date().toISOString() },
          { ...near(100), at: new Date(Date.now() - 60 * 60 * 1000).toISOString() },
        ],
      })
      .expect(200);
    expect(ack.body).toEqual({ online: true, accepted: 0 });

    const p = await passenger();
    const ride = await requestRide(p);
    await as(d.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(200);
    expect((await as(d.token).post('/v1/driver/availability', { online: false }).expect(409)).body.code).toBe('ACTIVE_RIDE_IN_PROGRESS');
    await as(d.token).post(`/v1/driver/rides/${ride.id}/cancel`, {}).expect(204);
    expect((await as(d.token).post('/v1/driver/availability', { online: false }).expect(200)).body.online).toBe(false);
    expect((await as(d.token).post('/v1/driver/location', { points: [{ ...near(1), at: new Date().toISOString() }] }).expect(200)).body.online).toBe(false);
  });

  it('takes a driver off the map when they switch back to Passenger Mode', async () => {
    const d = await onlineDriver();
    await as(d.token).post('/v1/me/mode', { mode: 'PASSENGER' }).expect(200);
    await new Promise((r) => setTimeout(r, 100)); // event listeners run asynchronously
    expect(await ctx.redis.exists(`driver:state:${d.driverProfileId}`)).toBe(0);
  });

  // ---- Admin: pricing -------------------------------------------------------------------

  it('versions prices: draft → simulate → activate retires the old version', async () => {
    const ops = await adminToken('OPS_MANAGER');
    const rules = (await as(ops).get(`/v1/admin/pricing-rules?cityId=${luandaId}`).expect(200)).body as PricingRuleDto[];
    const active = rules.find((r) => r.categoryCode === 'MOTO' && r.status === 'ACTIVE')!;
    const { id: _id, cityId: _c, vehicleCategoryId, categoryCode: _cc, version: _v, currency, currencyMinorUnit: _m, status: _s, createdAt: _ca, activatedAt: _a, retiredAt: _r, ...input } = active;

    const sim = await as(ops)
      .post('/v1/admin/pricing-rules/simulate', { rule: { ...input, perKmMinor: 20_000 }, currency, distanceKm: 10, durationMin: 20 })
      .expect(200);
    expect(sim.body.breakdown.distanceMinor).toBe(200_000);

    const draft = (await as(ops).post('/v1/admin/pricing-rules', { cityId: luandaId, vehicleCategoryId, rule: input }).expect(201)).body as PricingRuleDto;
    expect(draft).toMatchObject({ status: 'DRAFT', version: active.version + 1 });
    const edited = (await as(ops).patch(`/v1/admin/pricing-rules/${draft.id}`, { rule: { ...input, perKmMinor: 20_000 } }).expect(200)).body;
    expect(edited.perKmMinor).toBe(20_000);

    const bad = await as(ops).post('/v1/admin/pricing-rules', { cityId: luandaId, vehicleCategoryId, rule: { ...input, dispatchRadiiM: [4000, 2000] } }).expect(422);
    expect(bad.body.code).toBe('VALIDATION_FAILED');

    const live = (await as(ops).post(`/v1/admin/pricing-rules/${draft.id}/activate`).expect(200)).body as PricingRuleDto;
    expect(live.status).toBe('ACTIVE');
    const after = (await as(ops).get(`/v1/admin/pricing-rules?cityId=${luandaId}`).expect(200)).body as PricingRuleDto[];
    expect(after.find((r) => r.id === active.id)!.status).toBe('RETIRED');
    expect((await as(ops).patch(`/v1/admin/pricing-rules/${draft.id}`, { rule: input }).expect(409)).body.code).toBe('PRICING_RULE_NOT_EDITABLE');

    // New quotes use the new version.
    const p = await passenger();
    const q = await quote(p);
    expect(q.quotes.find((x) => x.categoryCode === 'MOTO')!.breakdown.distanceMinor).toBe(Math.round((20_000 * q.distanceM) / 1000));

    // The database itself refuses to rewrite history.
    await expect(ctx.db.execute(sql`UPDATE city_pricing_rules SET per_km_minor = 1 WHERE id = ${live.id}`)).rejects.toThrow();
    await expect(ctx.db.execute(sql`DELETE FROM city_pricing_rules WHERE id = ${active.id}`)).rejects.toThrow();

    // Read-only roles can look and simulate but not change prices.
    const analyst = await adminToken('ANALYST');
    await as(analyst).get(`/v1/admin/pricing-rules?cityId=${luandaId}`).expect(200);
    const cats = (await as(analyst).get(`/v1/admin/pricing-rules/categories?cityId=${luandaId}`).expect(200)).body as PricedCategoryDto[];
    expect(cats.map((c) => c.code)).toEqual(expect.arrayContaining(['ECONOMY', 'MOTO', 'COMFORT']));
    expect(cats.find((c) => c.code === 'ECONOMY')?.enabled).toBe(true);
    await as(analyst).post(`/v1/admin/pricing-rules`, { cityId: luandaId, vehicleCategoryId, rule: input }).expect(403);
  });

  // ---- Admin: rides ---------------------------------------------------------------------

  it('shows rides to ops within scope, with history and dispatch log, and lets ops cancel', async () => {
    const p = await passenger();
    const d = await onlineDriver();
    const ride = await requestRide(p);
    await as(d.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(200);

    const support = await adminToken('SUPPORT_AGENT');
    const list = await as(support).get(`/v1/admin/rides?cityId=${luandaId}&status=DRIVER_ASSIGNED`).expect(200);
    expect(list.body.items.map((r: { id: string }) => r.id)).toContain(ride.id);

    const detail = (await as(support).get(`/v1/admin/rides/${ride.id}`).expect(200)).body as AdminRideDetail;
    expect(detail.history.map((h) => h.toStatus)).toEqual(['SEARCHING', 'DRIVER_ASSIGNED']);
    expect(detail.attempts).toEqual([expect.objectContaining({ driverProfileId: d.driverProfileId, response: 'ACCEPTED', ring: 0 })]);

    const outsider = await adminToken('SUPPORT_AGENT', ['00000000-0000-7000-8000-000000000000']);
    await as(outsider).get(`/v1/admin/rides/${ride.id}`).expect(404);

    const cancelled = (await as(support).post(`/v1/admin/rides/${ride.id}/cancel`, { reason: 'Duplicate booking' }).expect(200)).body as AdminRideDetail;
    expect(cancelled.ride).toMatchObject({ status: 'CANCELLED', cancelledBy: 'ADMIN' });
    expect((await as(d.token).get('/v1/driver/availability').expect(200)).body.onRideId).toBeNull();
  });
});
