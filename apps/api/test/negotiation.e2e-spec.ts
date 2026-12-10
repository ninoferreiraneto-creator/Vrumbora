import type { AdminRideDetail, FareQuoteResponse, RideDto, RideOfferDto, RideRequestDto } from '@vrumbora/contracts';
import { eq, sql } from 'drizzle-orm';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import { totp } from '../src/common/crypto/totp.js';
import { VEHICLE_CATEGORY_IDS } from '../src/infrastructure/database/seed.js';
import { cities, rideOffers } from '../src/infrastructure/database/schema/index.js';
import { createAdmin, createTestApp, login, makeApprovedDriver, resetRateLimits, type TestContext } from './setup/test-app.js';

const PICKUP = { lat: -8.8383, lng: 13.2344, address: 'Marginal de Luanda' };
const DROPOFF = { lat: -8.91, lng: 13.19, address: 'Talatona' };
const near = (dLatM: number, dLngM = 0) => ({
  lat: PICKUP.lat + dLatM / 111_320,
  lng: PICKUP.lng + dLngM / (111_320 * Math.cos((PICKUP.lat * Math.PI) / 180)),
});

describe('Negotiation: raises, counter-offers and the passenger’s choice', () => {
  let ctx: TestContext;
  let angolaId: string;

  const as = (token: string) => ({
    get: (url: string) => ctx.http().get(url).auth(token, { type: 'bearer' }),
    post: (url: string, body: object = {}) => ctx.http().post(url).auth(token, { type: 'bearer' }).send(body),
    patch: (url: string, body: object) => ctx.http().patch(url).auth(token, { type: 'bearer' }).send(body),
  });

  async function passenger(name = 'Paula'): Promise<string> {
    const t = await login(ctx);
    await as(t.accessToken).patch('/v1/me', { firstName: name }).expect(200);
    return t.accessToken;
  }

  async function onlineDriver(at = near(500), firstName = 'Duarte') {
    const t = await login(ctx);
    await as(t.accessToken).patch('/v1/me', { firstName, lastName: 'Lopes' }).expect(200);
    const driverProfileId = await makeApprovedDriver(ctx, t.user.id, VEHICLE_CATEGORY_IDS.ECONOMY);
    const sw = await as(t.accessToken).post('/v1/me/mode', { mode: 'DRIVER' }).expect(200);
    const token = sw.body.accessToken as string;
    await as(token).post('/v1/driver/availability', { online: true, location: at }).expect(200);
    return { token, driverProfileId };
  }

  /** Requests an Economy ride at the floor, so there is room to raise and to counter. */
  async function requestRide(token: string) {
    const q = (await as(token).post('/v1/fares/quote', { pickup: PICKUP, dropoff: DROPOFF }).expect(200)).body as FareQuoteResponse;
    const e = q.quotes.find((x) => x.categoryCode === 'ECONOMY')!;
    const ride = (await as(token).post('/v1/rides', { quoteId: e.quoteId, offerMinor: e.minimumFloorMinor }).expect(201)).body as RideDto;
    return { ride, step: e.roundingIncrementMinor };
  }

  const requestsOf = async (token: string) => (await as(token).get('/v1/driver/ride-requests').expect(200)).body as RideRequestDto[];
  const offersOf = async (token: string, rideId: string) => (await as(token).get(`/v1/rides/${rideId}/offers`).expect(200)).body as RideOfferDto[];

  beforeAll(async () => {
    ctx = await createTestApp();
    const [luanda] = await ctx.db.select({ countryId: cities.countryId }).from(cities).limit(1);
    angolaId = luanda!.countryId;
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetRateLimits(ctx);
    const keys = [...(await ctx.redis.keys('geo:drivers:*')), ...(await ctx.redis.keys('driver:state:*')), 'dispatch:timers'];
    await ctx.redis.del(...keys);
  });

  it('lets the passenger raise (only up, in steps, up to the maximum) and shows drivers the new price', async () => {
    const p = await passenger();
    const d = await onlineDriver();
    const { ride, step } = await requestRide(p);
    expect(ride.roundingIncrementMinor).toBe(step);
    const raise = (amountMinor: number) => as(p).post(`/v1/rides/${ride.id}/offer`, { amountMinor });

    expect((await raise(ride.offerMinor).expect(422)).body.code).toBe('OFFER_OUT_OF_RANGE');
    expect((await raise(ride.offerMinor + 1).expect(422)).body.code).toBe('OFFER_OUT_OF_RANGE');
    expect((await raise(ride.maximumOfferMinor + step).expect(422)).body.code).toBe('OFFER_OUT_OF_RANGE');
    const raised = (await raise(ride.offerMinor + step * 4).expect(200)).body as RideDto;
    expect(raised.offerMinor).toBe(ride.offerMinor + step * 4);

    const [req] = await requestsOf(d.token);
    expect(req).toMatchObject({ rideId: ride.id, offerMinor: raised.offerMinor, countersLeft: 1, myCounter: null });
    // Only the ride's own passenger can raise.
    const other = await passenger('Outra');
    await as(other).post(`/v1/rides/${ride.id}/offer`, { amountMinor: raised.offerMinor + step }).expect(404);
  });

  it('runs a negotiation: driver counters, passenger accepts, the ride is theirs at the counter price', async () => {
    const p = await passenger();
    const a = await onlineDriver(near(400), 'Ana');
    const b = await onlineDriver(near(900), 'Bruno');
    const { ride, step } = await requestRide(p);
    const counter = (token: string, amountMinor: number) => as(token).post(`/v1/driver/ride-requests/${ride.id}/counter`, { amountMinor });

    // A counter must beat the passenger's offer, stay under the maximum and use the step.
    expect((await counter(a.token, ride.offerMinor).expect(422)).body.code).toBe('OFFER_OUT_OF_RANGE');
    expect((await counter(a.token, ride.maximumOfferMinor + step).expect(422)).body.code).toBe('OFFER_OUT_OF_RANGE');
    expect((await counter(a.token, ride.offerMinor + step + 1).expect(422)).body.code).toBe('OFFER_OUT_OF_RANGE');

    const mine = (await counter(a.token, ride.offerMinor + step * 6).expect(200)).body as RideRequestDto;
    expect(mine.countersLeft).toBe(0);
    expect(mine.myCounter).toMatchObject({ amountMinor: ride.offerMinor + step * 6, status: 'ACTIVE' });
    // One counter per driver by default.
    expect((await counter(a.token, ride.offerMinor + step * 8).expect(409)).body.code).toBe('COUNTER_LIMIT_REACHED');
    await counter(b.token, ride.offerMinor + step * 3).expect(200);
    // The countered request stays on Ana's screen.
    expect((await requestsOf(a.token)).map((r) => r.rideId)).toEqual([ride.id]);

    const offers = await offersOf(p, ride.id);
    expect(offers.map((o) => o.driver.firstName)).toEqual(['Bruno', 'Ana']); // cheapest first
    expect(offers[1]!.driver.vehicle).toMatchObject({ make: expect.any(String) });
    expect(offers[1]!.distanceToPickupM).toBeGreaterThan(300);

    const anaOffer = offers[1]!;
    const taken = (await as(p).post(`/v1/rides/${ride.id}/offers/${anaOffer.id}/accept`).expect(200)).body as RideDto;
    expect(taken).toMatchObject({ status: 'DRIVER_ASSIGNED', agreedFareMinor: anaOffer.amountMinor });
    expect(taken.driver?.firstName).toBe('Ana');
    expect(await requestsOf(b.token)).toEqual([]);
    await as(b.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(409);

    const rows = await ctx.db.select().from(rideOffers).where(eq(rideOffers.rideId, ride.id));
    const byStatus = Object.fromEntries(rows.map((r) => [`${r.kind}:${r.amountMinor}`, r.status]));
    expect(byStatus).toEqual({
      [`PASSENGER_OFFER:${ride.offerMinor}`]: 'SUPERSEDED',
      [`DRIVER_COUNTER:${ride.offerMinor + step * 6}`]: 'ACCEPTED',
      [`DRIVER_COUNTER:${ride.offerMinor + step * 3}`]: 'SUPERSEDED',
    });

    // The driver drives and the agreed (counter) price is the cash to collect.
    await as(a.token).post(`/v1/driver/rides/${ride.id}/arrived`).expect(200);
    await as(a.token).post(`/v1/driver/rides/${ride.id}/start`).expect(200);
    const done = (await as(a.token).post(`/v1/driver/rides/${ride.id}/complete`).expect(200)).body as RideDto;
    expect(done.agreedFareMinor).toBe(anaOffer.amountMinor);

    // Ops see the whole negotiation.
    const email = `nego-ops-${Date.now()}@example.test`;
    const { totpSecret } = await createAdmin(ctx, { email, password: 'correct horse battery staple', role: 'OPS_MANAGER', scopeCountryIds: [angolaId] });
    const admin = (await ctx.http().post('/v1/admin/auth/login').send({ email, password: 'correct horse battery staple', totp: totp(totpSecret) }).expect(200)).body.accessToken as string;
    const detail = (await as(admin).get(`/v1/admin/rides/${ride.id}`).expect(200)).body as AdminRideDetail;
    expect(detail.offers.map((o) => [o.kind, o.status])).toEqual([
      ['PASSENGER_OFFER', 'SUPERSEDED'],
      ['DRIVER_COUNTER', 'ACCEPTED'],
      ['DRIVER_COUNTER', 'SUPERSEDED'],
    ]);
    expect(detail.history.find((h) => h.toStatus === 'DRIVER_ASSIGNED')).toMatchObject({ actorType: 'PASSENGER', metadata: { via: 'COUNTER_OFFER' } });
  });

  it('a raise supersedes counters it reaches, and later counters must beat the raise', async () => {
    const p = await passenger();
    const a = await onlineDriver(near(400), 'Ana');
    const b = await onlineDriver(near(700), 'Bruno');
    const { ride, step } = await requestRide(p);
    await as(a.token).post(`/v1/driver/ride-requests/${ride.id}/counter`, { amountMinor: ride.offerMinor + step * 2 }).expect(200);
    await as(p).post(`/v1/rides/${ride.id}/offer`, { amountMinor: ride.offerMinor + step * 2 }).expect(200);
    expect(await offersOf(p, ride.id)).toEqual([]);
    const [anaReq] = await requestsOf(a.token);
    expect(anaReq!.myCounter?.status).toBe('SUPERSEDED');
    // Ana used her one counter, but can still take the (raised) passenger price.
    const bad = await as(b.token).post(`/v1/driver/ride-requests/${ride.id}/counter`, { amountMinor: ride.offerMinor + step }).expect(422);
    expect(bad.body).toMatchObject({ code: 'OFFER_OUT_OF_RANGE', params: { min: ride.offerMinor + step * 3 } });
    const won = (await as(a.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(200)).body as RideDto;
    expect(won.agreedFareMinor).toBe(ride.offerMinor + step * 2);
  });

  it('expired, declined and withdrawn counter-offers cannot be accepted', async () => {
    const p = await passenger();
    const a = await onlineDriver(near(400), 'Ana');
    const b = await onlineDriver(near(700), 'Bruno');
    const c = await onlineDriver(near(800), 'Carla');
    const { ride, step } = await requestRide(p);
    for (const [d, k] of [[a, 2], [b, 3], [c, 4]] as const) {
      await as(d.token).post(`/v1/driver/ride-requests/${ride.id}/counter`, { amountMinor: ride.offerMinor + step * k }).expect(200);
    }
    const [oa, ob, oc] = await offersOf(p, ride.id);

    // Ana's counter runs out of time.
    await ctx.db.execute(sql`UPDATE ride_offers SET expires_at = now() - interval '1 second' WHERE id = ${oa!.id}`);
    expect((await as(p).post(`/v1/rides/${ride.id}/offers/${oa!.id}/accept`).expect(410)).body.code).toBe('OFFER_EXPIRED');
    // The passenger says no to Bruno.
    await as(p).post(`/v1/rides/${ride.id}/offers/${ob!.id}/decline`).expect(204);
    await as(p).post(`/v1/rides/${ride.id}/offers/${ob!.id}/accept`).expect(404);
    // Carla changes her mind.
    await as(c.token).post(`/v1/driver/ride-requests/${ride.id}/decline`).expect(204);
    expect((await as(p).post(`/v1/rides/${ride.id}/offers/${oc!.id}/accept`).expect(404)).body.code).toBe('OFFER_NOT_FOUND');
    expect(await offersOf(p, ride.id)).toEqual([]);
    expect((await as(p).get(`/v1/rides/${ride.id}`).expect(200)).body.status).toBe('SEARCHING');

    // Bruno, declined, can still accept the passenger's own price.
    await as(b.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(200);
  });

  it('a counter from a driver who went offline is gone', async () => {
    const p = await passenger();
    const a = await onlineDriver(near(400), 'Ana');
    const { ride, step } = await requestRide(p);
    await as(a.token).post(`/v1/driver/ride-requests/${ride.id}/counter`, { amountMinor: ride.offerMinor + step }).expect(200);
    const [offer] = await offersOf(p, ride.id);
    await ctx.redis.del(`driver:state:${a.driverProfileId}`);
    expect((await as(p).post(`/v1/rides/${ride.id}/offers/${offer!.id}/accept`).expect(404)).body.code).toBe('OFFER_NOT_FOUND');
    expect((await as(p).get(`/v1/rides/${ride.id}`).expect(200)).body.status).toBe('SEARCHING');
  });

  it('exactly one wins when the passenger accepts a counter while another driver accepts their price', async () => {
    for (let round = 0; round < 3; round += 1) {
      await ctx.redis.del(...(await ctx.redis.keys('geo:drivers:*')), ...(await ctx.redis.keys('driver:state:*')), 'dispatch:timers');
      const p = await passenger();
      const a = await onlineDriver(near(400), 'Ana');
      const b = await onlineDriver(near(600), 'Bruno');
      const { ride, step } = await requestRide(p);
      await as(a.token).post(`/v1/driver/ride-requests/${ride.id}/counter`, { amountMinor: ride.offerMinor + step }).expect(200);
      const [offer] = await offersOf(p, ride.id);
      const [x, y] = await Promise.all([
        as(p).post(`/v1/rides/${ride.id}/offers/${offer!.id}/accept`),
        as(b.token).post(`/v1/driver/ride-requests/${ride.id}/accept`),
      ]);
      expect([x.status, y.status].filter((s) => s === 200)).toHaveLength(1);
      const final = (await as(p).get(`/v1/rides/${ride.id}`).expect(200)).body as RideDto;
      expect(final.status).toBe('DRIVER_ASSIGNED');
      expect(final.agreedFareMinor).toBe(x.status === 200 ? offer!.amountMinor : ride.offerMinor);
      // Leave nobody holding a ride for the next round.
      await as(p).post(`/v1/rides/${ride.id}/cancel`, {}).expect(200);
    }
  });

  it('the database refuses offers outside the fare bounds and edits to amounts', async () => {
    const p = await passenger();
    await onlineDriver();
    const { ride } = await requestRide(p);
    await expect(
      ctx.db.insert(rideOffers).values({ rideId: ride.id, kind: 'PASSENGER_RAISE', amountMinor: ride.maximumOfferMinor + 1 }),
    ).rejects.toThrow();
    await expect(
      ctx.db.insert(rideOffers).values({ rideId: ride.id, kind: 'PASSENGER_RAISE', amountMinor: ride.minimumFloorMinor - 1 }),
    ).rejects.toThrow();
    await expect(ctx.db.update(rideOffers).set({ amountMinor: ride.offerMinor + 100 }).where(eq(rideOffers.rideId, ride.id))).rejects.toThrow();
    await expect(ctx.db.delete(rideOffers).where(eq(rideOffers.rideId, ride.id))).rejects.toThrow();
  });

  it('pushes counter-offers to the passenger and raises to the driver over the socket', async () => {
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
    const next = <T>(s: Socket, type: string) => new Promise<{ data: T }>((resolve) => s.once(type, resolve));

    const p = await passenger();
    const d = await onlineDriver();
    const sockets = [await connect(p), await connect(d.token)];
    const [ps, ds] = sockets as [Socket, Socket];
    try {
      const { ride, step } = await requestRide(p);
      const countered = next<RideOfferDto>(ps, 'ride.offer.countered');
      await as(d.token).post(`/v1/driver/ride-requests/${ride.id}/counter`, { amountMinor: ride.offerMinor + step * 3 }).expect(200);
      const got = (await countered).data;
      expect(got).toMatchObject({ rideId: ride.id, amountMinor: ride.offerMinor + step * 3, driver: { firstName: 'Duarte' } });

      const updated = next<{ rideId: string; offerMinor: number }>(ds, 'ride.request.updated');
      const closed = next<{ offerId: string; status: string }>(ds, 'ride.offer.closed');
      await as(p).post(`/v1/rides/${ride.id}/offer`, { amountMinor: ride.offerMinor + step * 3 }).expect(200);
      expect((await updated).data).toEqual({ rideId: ride.id, offerMinor: ride.offerMinor + step * 3 });
      expect((await closed).data).toMatchObject({ offerId: got.id, status: 'SUPERSEDED' });
    } finally {
      for (const s of sockets) s.disconnect();
    }
  });
});
