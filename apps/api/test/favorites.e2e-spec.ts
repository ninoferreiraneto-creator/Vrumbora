import type {
  AdminRideDetail,
  DriverPreferencesDto,
  FareQuoteResponse,
  FavoriteDriverDto,
  FavoriteShareDto,
  RideDto,
  RideOfferDto,
  RideRequestDto,
  TrustedCircleResponse,
  TrustedContactDto,
} from '@vrumbora/contracts';
import { totp } from '../src/common/crypto/totp.js';
import { VEHICLE_CATEGORY_IDS } from '../src/infrastructure/database/seed.js';
import { cities } from '../src/infrastructure/database/schema/index.js';
import { DispatchService } from '../src/modules/rides/index.js';
import { createAdmin, createTestApp, login, makeApprovedDriver, nextPhone, resetRateLimits, type TestContext } from './setup/test-app.js';

const PICKUP = { lat: -8.8383, lng: 13.2344, address: 'Marginal de Luanda' };
const DROPOFF = { lat: -8.91, lng: 13.19, address: 'Talatona' };
const near = (dLatM: number) => ({ lat: PICKUP.lat + dLatM / 111_320, lng: PICKUP.lng });

describe('Trusted driver network: favourites, circle, sharing and priority dispatch', () => {
  let ctx: TestContext;
  let dispatch: DispatchService;
  let angolaId: string;

  const as = (token: string) => ({
    get: (url: string) => ctx.http().get(url).auth(token, { type: 'bearer' }),
    post: (url: string, body: object = {}) => ctx.http().post(url).auth(token, { type: 'bearer' }).send(body),
    patch: (url: string, body: object) => ctx.http().patch(url).auth(token, { type: 'bearer' }).send(body),
    del: (url: string) => ctx.http().delete(url).auth(token, { type: 'bearer' }),
  });

  async function passenger(name = 'Paula', phone = nextPhone()) {
    const t = await login(ctx, phone);
    await as(t.accessToken).patch('/v1/me', { firstName: name, lastName: 'Silva' }).expect(200);
    return { token: t.accessToken, phone, userId: t.user.id };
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

  async function requestRide(token: string) {
    const q = (await as(token).post('/v1/fares/quote', { pickup: PICKUP, dropoff: DROPOFF }).expect(200)).body as FareQuoteResponse;
    const e = q.quotes.find((x) => x.categoryCode === 'ECONOMY')!;
    return (await as(token).post('/v1/rides', { quoteId: e.quoteId, offerMinor: e.suggestedMinor }).expect(201)).body as RideDto;
  }

  /** A full ride between them, so the passenger may save the driver. */
  async function completedRide(p: string, d: { token: string }) {
    const ride = await requestRide(p);
    await as(d.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(200);
    for (const step of ['arrived', 'start', 'complete']) await as(d.token).post(`/v1/driver/rides/${ride.id}/${step}`).expect(200);
    return ride;
  }

  async function trusted(p: string, d: { token: string }) {
    const ride = await completedRide(p, d);
    return (await as(p).post(`/v1/rides/${ride.id}/favorite`).expect(201)).body as FavoriteDriverDto;
  }

  const requestsOf = async (token: string) => (await as(token).get('/v1/driver/ride-requests').expect(200)).body as RideRequestDto[];
  const clearMap = async () => {
    const keys = [...(await ctx.redis.keys('geo:drivers:*')), ...(await ctx.redis.keys('driver:state:*')), 'dispatch:timers'];
    await ctx.redis.del(...keys);
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    dispatch = ctx.app.get(DispatchService);
    const [luanda] = await ctx.db.select({ countryId: cities.countryId }).from(cities).limit(1);
    angolaId = luanda!.countryId;
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetRateLimits(ctx);
    await clearMap();
  });

  it('saves a driver only after a completed ride, and only if they accept trusted passengers', async () => {
    const p = await passenger();
    const d = await onlineDriver(near(400), 'Ana');
    const ride = await requestRide(p.token);
    await as(d.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(200);
    expect((await as(p.token).post(`/v1/rides/${ride.id}/favorite`).expect(422)).body.code).toBe('FAVORITE_NOT_ALLOWED');
    for (const step of ['arrived', 'start', 'complete']) await as(d.token).post(`/v1/driver/rides/${ride.id}/${step}`).expect(200);
    // Only the ride's own passenger.
    const other = await passenger('Outra');
    await as(other.token).post(`/v1/rides/${ride.id}/favorite`).expect(404);

    const fav = (await as(p.token).post(`/v1/rides/${ride.id}/favorite`).expect(201)).body as FavoriteDriverDto;
    expect(fav).toMatchObject({ firstName: 'Ana', source: 'OWN_RIDE', online: true, paused: false, vehicle: { make: expect.any(String) } });
    expect(JSON.stringify(fav)).not.toMatch(/\+244/); // never a phone number
    const renamed = (await as(p.token).patch(`/v1/favorites/${fav.id}`, { nickname: 'Ana do bairro' }).expect(200)).body as FavoriteDriverDto;
    expect(renamed.nickname).toBe('Ana do bairro');
    expect(((await as(d.token).get('/v1/driver/preferences').expect(200)).body as DriverPreferencesDto).favoritedBy).toBe(1);

    // The driver pauses trusted requests: the favourite shows as paused.
    await as(d.token).patch('/v1/driver/preferences', { acceptsFavorites: false }).expect(200);
    const [paused] = (await as(p.token).get('/v1/favorites').expect(200)).body as FavoriteDriverDto[];
    expect(paused!.paused).toBe(true);
    await as(d.token).patch('/v1/driver/preferences', { acceptsFavorites: true }).expect(200);

    await as(p.token).del(`/v1/favorites/${fav.id}`).expect(204);
    expect((await as(p.token).get('/v1/favorites').expect(200)).body).toEqual([]);
    // Favourites are a Passenger Mode feature.
    await as(d.token).get('/v1/favorites').expect(403);
  });

  it('gives trusted drivers an exclusive head start, then opens the request to everyone', async () => {
    const p = await passenger();
    const fav = await onlineDriver(near(1500), 'Fátima');
    await trusted(p.token, fav);
    await clearMap();
    await as(fav.token).post('/v1/driver/availability', { online: true, location: near(1500) }).expect(200);
    const other = await onlineDriver(near(300), 'Rui'); // closer, but not trusted

    const t0 = Date.now();
    const ride = await requestRide(p.token);
    expect(ride.dispatchPhase).toBe('PRIORITY_FAVORITES');
    expect(Date.parse(ride.priorityEndsAt!)).toBeGreaterThan(t0 + 20_000);
    const [req] = await requestsOf(fav.token);
    expect(req).toMatchObject({ rideId: ride.id, isFavorite: true });
    expect(await requestsOf(other.token)).toEqual([]);

    // Window over: everyone nearby sees it; the trusted driver keeps it on screen.
    expect(await dispatch.processDue(new Date(t0 + 26_000))).toBe(1);
    expect((await requestsOf(other.token)).map((r) => [r.rideId, r.isFavorite])).toEqual([[ride.id, false]]);
    expect((await requestsOf(fav.token)).map((r) => r.rideId)).toEqual([ride.id]);
    const now = (await as(p.token).get(`/v1/rides/${ride.id}`).expect(200)).body as RideDto;
    expect(now).toMatchObject({ dispatchPhase: 'PUBLIC_DISPATCH', priorityEndsAt: null });
    // The public search time was not shortened by the head start.
    expect(Date.parse(now.searchExpiresAt!) - Date.parse(ride.requestedAt)).toBeGreaterThanOrEqual((25 + 3 * 25) * 1000 - 1000);
    await as(p.token).post(`/v1/rides/${ride.id}/cancel`, {}).expect(200);
  });

  it('a trusted driver who accepts in the window gets the ride as FAVORITE_PRIORITY', async () => {
    const p = await passenger();
    const fav = await onlineDriver(near(800), 'Fátima');
    await trusted(p.token, fav);
    const ride = await requestRide(p.token);
    expect(ride.dispatchPhase).toBe('PRIORITY_FAVORITES');
    const got = (await as(fav.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(200)).body as RideDto;
    expect(got).toMatchObject({ status: 'DRIVER_ASSIGNED', assignedVia: 'FAVORITE_PRIORITY' });

    const email = `fav-ops-${Date.now()}@example.test`;
    const { totpSecret } = await createAdmin(ctx, { email, password: 'correct horse battery staple', role: 'OPS_MANAGER', scopeCountryIds: [angolaId] });
    const admin = (await ctx.http().post('/v1/admin/auth/login').send({ email, password: 'correct horse battery staple', totp: totp(totpSecret) }).expect(200)).body.accessToken as string;
    const detail = (await as(admin).get(`/v1/admin/rides/${ride.id}`).expect(200)).body as AdminRideDetail;
    expect(detail.history.find((h) => h.toStatus === 'DRIVER_ASSIGNED')?.metadata).toMatchObject({ via: 'FAVORITE_PRIORITY' });
  });

  it('ends the window early when every trusted driver declines, and the passenger can skip it', async () => {
    const p = await passenger();
    const fav = await onlineDriver(near(800), 'Fátima');
    await trusted(p.token, fav);
    await clearMap();
    await as(fav.token).post('/v1/driver/availability', { online: true, location: near(800) }).expect(200);
    const other = await onlineDriver(near(300), 'Rui');

    const r1 = await requestRide(p.token);
    expect(await requestsOf(other.token)).toEqual([]);
    await as(fav.token).post(`/v1/driver/ride-requests/${r1.id}/decline`).expect(204);
    expect((await requestsOf(other.token)).map((r) => r.rideId)).toEqual([r1.id]);
    await as(p.token).post(`/v1/rides/${r1.id}/cancel`, {}).expect(200);

    const r2 = await requestRide(p.token);
    expect(r2.dispatchPhase).toBe('PRIORITY_FAVORITES');
    const skipped = (await as(p.token).post(`/v1/rides/${r2.id}/skip-priority`).expect(200)).body as RideDto;
    expect(skipped.dispatchPhase).toBe('PUBLIC_DISPATCH');
    expect((await requestsOf(other.token)).map((r) => r.rideId)).toEqual([r2.id]);
    expect((await as(p.token).post(`/v1/rides/${r2.id}/skip-priority`).expect(409)).body.code).toBe('INVALID_RIDE_TRANSITION');
  });

  it('skips the head start when no trusted driver is eligible (far, offline or paused)', async () => {
    const p = await passenger();
    const far = await onlineDriver(near(800), 'Longe');
    await trusted(p.token, far);
    await clearMap(); // each ride must go to the driver we want to save
    const off = await onlineDriver(near(800), 'Desligado');
    await trusted(p.token, off);
    await clearMap();
    const paused = await onlineDriver(near(800), 'Pausa');
    await trusted(p.token, paused);

    await clearMap();
    await as(far.token).post('/v1/driver/availability', { online: true, location: near(9000) }).expect(200); // > 5 km
    await as(paused.token).patch('/v1/driver/preferences', { acceptsFavorites: false }).expect(200);
    await as(paused.token).post('/v1/driver/availability', { online: true, location: near(700) }).expect(200);
    const ride = await requestRide(p.token);
    expect(ride.dispatchPhase).toBe('PUBLIC_DISPATCH');
    // The paused driver is just another nearby driver now.
    expect((await requestsOf(paused.token)).map((r) => [r.rideId, r.isFavorite])).toEqual([[ride.id, false]]);
  });

  it('marks trusted drivers on counter-offers', async () => {
    const p = await passenger();
    const fav = await onlineDriver(near(800), 'Fátima');
    await trusted(p.token, fav);
    const ride = await requestRide(p.token);
    await as(fav.token).post(`/v1/driver/ride-requests/${ride.id}/counter`, { amountMinor: ride.offerMinor + ride.roundingIncrementMinor }).expect(200);
    const [offer] = (await as(p.token).get(`/v1/rides/${ride.id}/offers`).expect(200)).body as RideOfferDto[];
    expect(offer!.driver).toMatchObject({ firstName: 'Fátima', isFavorite: true });
  });

  it('manages a trusted circle with invitations, including people who join later', async () => {
    const p = await passenger('Paula');
    const mom = await passenger('Mãe');
    const add = (body: object) => as(p.token).post('/v1/trusted-contacts', body);

    expect((await add({ phone: '12345', displayName: 'X', relationship: 'FRIEND' }).expect(422)).body.code).toBe('VALIDATION_FAILED');
    expect((await add({ phone: '+244 100 000 000', displayName: 'X', relationship: 'FRIEND' }).expect(422)).body.code).toBe('PHONE_INVALID');
    expect((await add({ phone: p.phone, displayName: 'Eu', relationship: 'OTHER' }).expect(422)).body.code).toBe('VALIDATION_FAILED');
    const c = (await add({ phone: mom.phone, displayName: 'Mãe', relationship: 'FAMILY' }).expect(201)).body as TrustedContactDto;
    expect(c).toMatchObject({ status: 'PENDING', canReceiveSos: true, relationship: 'FAMILY' });
    expect((await add({ phone: mom.phone, displayName: 'Mãe 2', relationship: 'FAMILY' }).expect(409)).body.code).toBe('TRUSTED_CONTACT_EXISTS');
    // Relatives abroad are fine (any valid mobile number).
    await add({ phone: '+351912345678', displayName: 'Tio em Lisboa', relationship: 'FAMILY' }).expect(201);

    const momView = (await as(mom.token).get('/v1/trusted-contacts').expect(200)).body as TrustedCircleResponse;
    expect(momView.invitations).toEqual([expect.objectContaining({ id: c.id, ownerName: 'Paula Silva', relationship: 'FAMILY' })]);
    await as(mom.token).post(`/v1/trusted-contacts/${c.id}/respond`, { accept: true }).expect(204);
    await as(mom.token).post(`/v1/trusted-contacts/${c.id}/respond`, { accept: true }).expect(404);
    const mine = (await as(p.token).get('/v1/trusted-contacts').expect(200)).body as TrustedCircleResponse;
    expect(mine.contacts.find((x) => x.id === c.id)!.status).toBe('ACCEPTED');

    // Someone without an account yet: the invitation waits for their phone number.
    const brotherPhone = nextPhone();
    const b = (await add({ phone: brotherPhone, displayName: 'Irmão', relationship: 'FAMILY', canReceiveTripShares: false }).expect(201)).body as TrustedContactDto;
    expect(b.canReceiveTripShares).toBe(false);
    const brother = await passenger('Bruno', brotherPhone);
    const bView = (await as(brother.token).get('/v1/trusted-contacts').expect(200)).body as TrustedCircleResponse;
    expect(bView.invitations.map((i) => i.id)).toEqual([b.id]);
    await as(brother.token).post(`/v1/trusted-contacts/${b.id}/respond`, { accept: false }).expect(204);

    const edited = (await as(p.token).patch(`/v1/trusted-contacts/${c.id}`, { canReceiveSos: false }).expect(200)).body as TrustedContactDto;
    expect(edited.canReceiveSos).toBe(false);
    await as(mom.token).patch(`/v1/trusted-contacts/${c.id}`, { canReceiveSos: true }).expect(404); // not hers to edit
    await as(p.token).del(`/v1/trusted-contacts/${b.id}`).expect(204);
  });

  it('recommends a trusted driver to the circle, only with the driver’s consent', async () => {
    const p = await passenger('Paula');
    const friend = await passenger('Carla');
    const d = await onlineDriver(near(800), 'Fátima');
    const fav = await trusted(p.token, d);
    const c = (await as(p.token).post('/v1/trusted-contacts', { phone: friend.phone, displayName: 'Carla', relationship: 'FRIEND' }).expect(201))
      .body as TrustedContactDto;

    // Not linked yet.
    expect((await as(p.token).post(`/v1/favorites/${fav.id}/shares`, { trustedContactId: c.id }).expect(422)).body.code).toBe('SHARE_NOT_ALLOWED');
    await as(friend.token).post(`/v1/trusted-contacts/${c.id}/respond`, { accept: true }).expect(204);
    // Linked, but the driver has not agreed to be recommended (off by default).
    expect((await as(p.token).post(`/v1/favorites/${fav.id}/shares`, { trustedContactId: c.id }).expect(422)).body.code).toBe('SHARE_NOT_ALLOWED');
    await as(d.token).patch('/v1/driver/preferences', { acceptsSharedFavorites: true }).expect(200);
    await as(p.token).post(`/v1/favorites/${fav.id}/shares`, { trustedContactId: c.id }).expect(204);
    await as(p.token).post(`/v1/favorites/${fav.id}/shares`, { trustedContactId: c.id }).expect(204); // idempotent while pending

    const [share] = (await as(friend.token).get('/v1/favorite-shares').expect(200)).body as FavoriteShareDto[];
    expect(share).toMatchObject({ fromName: 'Paula Silva', driver: { firstName: 'Fátima' } });
    expect(JSON.stringify(share)).not.toMatch(/\+244/);
    await as(friend.token).post(`/v1/favorite-shares/${share!.id}/respond`, { accept: true }).expect(204);
    const [hers] = (await as(friend.token).get('/v1/favorites').expect(200)).body as FavoriteDriverDto[];
    expect(hers).toMatchObject({ firstName: 'Fátima', source: 'SHARED_BY_CONTACT', sharedByName: 'Paula Silva' });
    expect(((await as(d.token).get('/v1/driver/preferences').expect(200)).body as DriverPreferencesDto).favoritedBy).toBe(2);

    // Carla's requests now give Fátima the head start too.
    const ride = await requestRide(friend.token);
    expect(ride.dispatchPhase).toBe('PRIORITY_FAVORITES');
    expect((await requestsOf(d.token)).map((r) => [r.rideId, r.isFavorite])).toEqual([[ride.id, true]]);
  });
});
