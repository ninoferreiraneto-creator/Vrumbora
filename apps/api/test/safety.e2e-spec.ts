import type {
  AdminIncidentDetail,
  AdminIncidentListResponse,
  FareQuoteResponse,
  MyIncidentDto,
  NotificationListResponse,
  PublicTripDto,
  RatingDto,
  RideDto,
  TripShareDto,
  TrustedContactDto,
} from '@vrumbora/contracts';
import { eq } from 'drizzle-orm';
import { totp } from '../src/common/crypto/totp.js';
import { VEHICLE_CATEGORY_IDS } from '../src/infrastructure/database/seed.js';
import { cities, rides } from '../src/infrastructure/database/schema/index.js';
import { PUSH_SENDER, SMS_SENDER, type PushSender, type SmsSender } from '../src/modules/notifications/senders.js';
import { createAdmin, createTestApp, login, makeApprovedDriver, nextPhone, resetRateLimits, type TestContext } from './setup/test-app.js';

const PICKUP = { lat: -8.8383, lng: 13.2344, address: 'Marginal de Luanda' };
const DROPOFF = { lat: -8.91, lng: 13.19, address: 'Talatona' };
const near = (dLatM: number) => ({ lat: PICKUP.lat + dLatM / 111_320, lng: PICKUP.lng });
/** A Portuguese mobile: family abroad, no VRUMBORA account. */
const ABROAD = '+351912345678';

describe('Safety: ratings, PIN, SOS, trip sharing, incidents and notifications', () => {
  let ctx: TestContext;
  let angolaId: string;
  let sms: ReturnType<typeof vi.spyOn>;
  let push: ReturnType<typeof vi.spyOn>;

  const as = (token: string) => ({
    get: (url: string) => ctx.http().get(url).auth(token, { type: 'bearer' }),
    post: (url: string, body: object = {}) => ctx.http().post(url).auth(token, { type: 'bearer' }).send(body),
    patch: (url: string, body: object) => ctx.http().patch(url).auth(token, { type: 'bearer' }).send(body),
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
    return { token, driverProfileId, userId: t.user.id };
  }

  async function assignedRide(p: string, d: { token: string }) {
    const q = (await as(p).post('/v1/fares/quote', { pickup: PICKUP, dropoff: DROPOFF }).expect(200)).body as FareQuoteResponse;
    const e = q.quotes.find((x) => x.categoryCode === 'ECONOMY')!;
    const ride = (await as(p).post('/v1/rides', { quoteId: e.quoteId, offerMinor: e.suggestedMinor }).expect(201)).body as RideDto;
    await as(d.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(200);
    return ride;
  }

  async function completedRide(p: string, d: { token: string }) {
    const ride = await assignedRide(p, d);
    for (const step of ['arrived', 'start', 'complete']) await as(d.token).post(`/v1/driver/rides/${ride.id}/${step}`).expect(200);
    return ride;
  }

  async function adminToken(scopeCountryIds: string[]) {
    const email = `safety-${Math.random().toString(36).slice(2)}@vrumbora.test`;
    const password = 'correct horse battery staple';
    const { totpSecret } = await createAdmin(ctx, { email, password, role: 'OPS_MANAGER', scopeCountryIds });
    return (await ctx.http().post('/v1/admin/auth/login').send({ email, password, totp: totp(totpSecret) }).expect(200)).body.accessToken as string;
  }

  const inbox = async (token: string) => (await as(token).get('/v1/notifications').expect(200)).body as NotificationListResponse;
  const tokenOf = (url: string) => url.split('/trip/')[1]!;
  const clearMap = async () => {
    const keys = [...(await ctx.redis.keys('geo:drivers:*')), ...(await ctx.redis.keys('driver:state:*')), 'dispatch:timers'];
    await ctx.redis.del(...keys);
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const [luanda] = await ctx.db.select({ countryId: cities.countryId }).from(cities).limit(1);
    angolaId = luanda!.countryId;
    sms = vi.spyOn(ctx.app.get<SmsSender>(SMS_SENDER), 'send');
    push = vi.spyOn(ctx.app.get<PushSender>(PUSH_SENDER), 'send');
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetRateLimits(ctx);
    await clearMap();
    sms.mockClear();
    push.mockClear();
  });

  it('lets each side rate the other once, after a completed ride', async () => {
    const p = await passenger();
    const d = await onlineDriver(near(400), 'Ana');
    const ride = await assignedRide(p.token, d);
    expect((await as(p.token).post(`/v1/rides/${ride.id}/rating`, { stars: 5 }).expect(422)).body.code).toBe('RATING_NOT_ALLOWED');
    for (const step of ['arrived', 'start', 'complete']) await as(d.token).post(`/v1/driver/rides/${ride.id}/${step}`).expect(200);

    // A passenger-only tag cannot describe a driver.
    await as(p.token).post(`/v1/rides/${ride.id}/rating`, { stars: 5, tags: ['MESSY'] }).expect(422);
    const r = (await as(p.token).post(`/v1/rides/${ride.id}/rating`, { stars: 4, tags: ['SAFE_DRIVING', 'CLEAN_CAR'], comment: 'Muito bom' }).expect(201))
      .body as RatingDto;
    expect(r).toMatchObject({ stars: 4, tags: ['SAFE_DRIVING', 'CLEAN_CAR'], comment: 'Muito bom' });
    expect((await as(p.token).post(`/v1/rides/${ride.id}/rating`, { stars: 1 }).expect(409)).body.code).toBe('ALREADY_RATED');
    const other = await passenger('Outra');
    await as(other.token).post(`/v1/rides/${ride.id}/rating`, { stars: 1 }).expect(404);

    await as(d.token).post(`/v1/driver/rides/${ride.id}/rating`, { stars: 5, tags: ['RESPECTFUL'] }).expect(201);
    const seen = (await as(p.token).get(`/v1/rides/${ride.id}`).expect(200)).body as RideDto;
    expect(seen.myRating).toBe(4);
    expect(seen.driver?.ratingAvg).toBe(4);

    // A second ride with 2 stars: the average moves to 3.
    const ride2 = await completedRide(p.token, d);
    await as(p.token).post(`/v1/rides/${ride2.id}/rating`, { stars: 2 }).expect(201);
    expect(((await as(p.token).get(`/v1/rides/${ride2.id}`).expect(200)).body as RideDto).driver?.ratingAvg).toBe(3);
  });

  it('needs the passenger’s PIN to start the trip when the passenger asked for one', async () => {
    const p = await passenger();
    expect((await as(p.token).get('/v1/safety/settings').expect(200)).body).toEqual({ safetyPinEnabled: false });
    await as(p.token).patch('/v1/safety/settings', { safetyPinEnabled: true }).expect(200);
    const d = await onlineDriver();
    const ride = await assignedRide(p.token, d);

    const mine = (await as(p.token).get(`/v1/rides/${ride.id}`).expect(200)).body as RideDto;
    expect(mine.startPin).toMatch(/^[0-9]{4}$/);
    const theirs = (await as(d.token).get(`/v1/rides/${ride.id}`).expect(200)).body as RideDto;
    expect(theirs).toMatchObject({ pinRequired: true, startPin: null });

    await as(d.token).post(`/v1/driver/rides/${ride.id}/arrived`).expect(200);
    expect((await as(d.token).post(`/v1/driver/rides/${ride.id}/start`).expect(422)).body.code).toBe('PIN_REQUIRED');
    const wrong = mine.startPin === '0000' ? '1111' : '0000';
    const bad = await as(d.token).post(`/v1/driver/rides/${ride.id}/start`, { pin: wrong }).expect(422);
    expect(bad.body).toMatchObject({ code: 'PIN_INVALID', params: { left: 4 } });
    const started = (await as(d.token).post(`/v1/driver/rides/${ride.id}/start`, { pin: mine.startPin }).expect(200)).body as RideDto;
    expect(started).toMatchObject({ status: 'IN_PROGRESS', pinRequired: false });
    expect(((await as(p.token).get(`/v1/rides/${ride.id}`).expect(200)).body as RideDto).startPin).toBeNull();

    // Without the setting, nothing changes for anyone.
    const q = await passenger('Quim');
    const d2 = await onlineDriver(near(300));
    const plain = await assignedRide(q.token, d2);
    expect(((await as(q.token).get(`/v1/rides/${plain.id}`).expect(200)).body as RideDto).startPin).toBeNull();
    await as(d2.token).post(`/v1/driver/rides/${plain.id}/arrived`).expect(200);
    await as(d2.token).post(`/v1/driver/rides/${plain.id}/start`).expect(200);
  });

  it('locks the trip after 5 wrong PINs and alerts the safety team and the passenger', async () => {
    const p = await passenger();
    await as(p.token).patch('/v1/safety/settings', { safetyPinEnabled: true }).expect(200);
    const d = await onlineDriver();
    const ride = await assignedRide(p.token, d);
    const pin = ((await as(p.token).get(`/v1/rides/${ride.id}`).expect(200)).body as RideDto).startPin!;
    const wrong = pin === '0000' ? '1111' : '0000';
    await as(d.token).post(`/v1/driver/rides/${ride.id}/arrived`).expect(200);
    for (let i = 0; i < 4; i += 1) await as(d.token).post(`/v1/driver/rides/${ride.id}/start`, { pin: wrong }).expect(422);
    expect((await as(d.token).post(`/v1/driver/rides/${ride.id}/start`, { pin: wrong }).expect(423)).body.code).toBe('PIN_LOCKED');
    // Even the right code no longer works.
    await as(d.token).post(`/v1/driver/rides/${ride.id}/start`, { pin }).expect(423);

    const admin = await adminToken([angolaId]);
    const list = (await as(admin).get('/v1/admin/safety/incidents').expect(200)).body as AdminIncidentListResponse;
    expect(list.items.find((i) => i.rideId === ride.id)).toMatchObject({ type: 'PIN_FAILURES', severity: 'HIGH', status: 'OPEN' });
    expect((await inbox(p.token)).items[0]).toMatchObject({ type: 'PIN_LOCKED', titleKey: 'notify.pinLockedTitle' });
    // The passenger can still cancel and look for someone else.
    await as(p.token).post(`/v1/rides/${ride.id}/cancel`, {}).expect(200);
  });

  it('SOS during a ride: alerts the circle by app and SMS, shares the trip live, and reaches ops', async () => {
    const p = await passenger('Paula');
    const mom = await passenger('Mãe');
    const declined = await passenger('Primo');
    const c1 = (await as(p.token).post('/v1/trusted-contacts', { phone: mom.phone, displayName: 'Mãe', relationship: 'FAMILY' }).expect(201))
      .body as TrustedContactDto;
    await as(mom.token).post(`/v1/trusted-contacts/${c1.id}/respond`, { accept: true }).expect(204);
    await as(p.token).post('/v1/trusted-contacts', { phone: ABROAD, displayName: 'Tia em Lisboa', relationship: 'FAMILY' }).expect(201);
    const c3 = (await as(p.token).post('/v1/trusted-contacts', { phone: declined.phone, displayName: 'Primo', relationship: 'OTHER' }).expect(201))
      .body as TrustedContactDto;
    await as(declined.token).post(`/v1/trusted-contacts/${c3.id}/respond`, { accept: false }).expect(204);

    const d = await onlineDriver(near(400), 'Bruno');
    const ride = await assignedRide(p.token, d);
    await as(d.token).post(`/v1/driver/rides/${ride.id}/arrived`).expect(200);
    await as(d.token).post(`/v1/driver/rides/${ride.id}/start`).expect(200);

    const sos = (await as(p.token).post('/v1/safety/sos', { location: near(900) }).expect(201)).body as MyIncidentDto;
    expect(sos).toMatchObject({ type: 'SOS', severity: 'CRITICAL', status: 'OPEN', rideId: ride.id, contactsNotified: 2 });
    expect(sos.shareUrl).toMatch(/\/trip\/[A-Za-z0-9_-]{32}$/);
    // Both non-declined contacts get the SMS (the app contact too); the one who declined does not.
    const smsTo = sms.mock.calls.map((c: unknown[]) => c[0] as string);
    expect(smsTo.sort()).toEqual([mom.phone, ABROAD].sort());
    expect(String(sms.mock.calls[0]![1])).toContain(sos.shareUrl);
    expect((await inbox(mom.token)).items[0]).toMatchObject({ type: 'SOS_CONTACT', params: { name: 'Paula Silva', url: sos.shareUrl } });
    expect((await inbox(declined.token)).items.some((n) => n.type === 'SOS_CONTACT')).toBe(false);

    // Pressing again: the same alert, no second wave of messages.
    const again = (await as(p.token).post('/v1/safety/sos', { location: near(950) }).expect(201)).body as MyIncidentDto;
    expect(again.id).toBe(sos.id);
    expect(sms).toHaveBeenCalledTimes(2);

    // The live page: the car and plate, never a phone number.
    const pub = (await ctx.http().get(`/v1/public/trips/${tokenOf(sos.shareUrl!)}`).expect(200)).body as PublicTripDto;
    expect(pub).toMatchObject({ status: 'IN_PROGRESS', sosActive: true, passengerFirstName: 'Paula', driver: { firstName: 'Bruno' } });
    expect(pub.driver?.vehicle?.plateNumber).toEqual(expect.any(String));
    expect(JSON.stringify(pub)).not.toMatch(/\+\d{6,}/);

    // Ops: the queue, acknowledging (the passenger is told), resolving with a note.
    const admin = await adminToken([angolaId]);
    const list = (await as(admin).get('/v1/admin/safety/incidents').expect(200)).body as AdminIncidentListResponse;
    expect(list.openSos).toBeGreaterThanOrEqual(1);
    const detail = (await as(admin).get(`/v1/admin/safety/incidents/${sos.id}`).expect(200)).body as AdminIncidentDetail;
    expect(detail).toMatchObject({ reporterName: 'Paula Silva', reporterPhone: p.phone, contactsNotified: 2, ride: { driverName: 'Bruno' } });
    expect(detail.location?.lat).toBeCloseTo(near(950).lat, 5);
    expect(detail.timeline.map((t) => t.action)).toEqual(['CREATED', 'CONTACTS_NOTIFIED']);

    await as(admin).post(`/v1/admin/safety/incidents/${sos.id}/actions`, { action: 'ACKNOWLEDGE' }).expect(200);
    expect((await inbox(p.token)).items[0]).toMatchObject({ type: 'SOS_ACKNOWLEDGED' });
    expect(((await as(p.token).get('/v1/safety/incidents').expect(200)).body as MyIncidentDto[])[0]).toMatchObject({ id: sos.id, status: 'ACKNOWLEDGED' });
    await as(admin).post(`/v1/admin/safety/incidents/${sos.id}/actions`, { action: 'RESOLVE' }).expect(422);
    const done = (await as(admin).post(`/v1/admin/safety/incidents/${sos.id}/actions`, { action: 'RESOLVE', note: 'Falámos com a passageira: está bem.' }).expect(200))
      .body as AdminIncidentDetail;
    expect(done.status).toBe('RESOLVED');
    expect(done.timeline.at(-1)).toMatchObject({ action: 'RESOLVED', note: 'Falámos com a passageira: está bem.' });
    await as(admin).post(`/v1/admin/safety/incidents/${sos.id}/actions`, { action: 'ESCALATE' }).expect(409);
    await as(admin).post(`/v1/admin/safety/incidents/${sos.id}/actions`, { action: 'NOTE', note: 'Seguimento amanhã.' }).expect(200);
    expect(((await ctx.http().get(`/v1/public/trips/${tokenOf(sos.shareUrl!)}`).expect(200)).body as PublicTripDto).sosActive).toBe(false);

    // Ops outside the country do not see it.
    const elsewhere = await adminToken(['00000000-0000-7000-8000-000000000000']);
    expect(((await as(elsewhere).get('/v1/admin/safety/incidents?status=ALL').expect(200)).body as AdminIncidentListResponse).items).toHaveLength(0);
    await as(elsewhere).get(`/v1/admin/safety/incidents/${sos.id}`).expect(404);
  });

  it('SOS without a ride and "I am safe"', async () => {
    const d = await onlineDriver();
    const sos = (await as(d.token).post('/v1/safety/sos', { location: near(10) }).expect(201)).body as MyIncidentDto;
    expect(sos).toMatchObject({ rideId: null, contactsNotified: 0, shareUrl: null, status: 'OPEN' });
    await as(d.token).post(`/v1/safety/sos/${sos.id}/location`, { location: near(20) }).expect(204);
    expect(((await as(d.token).post(`/v1/safety/sos/${sos.id}/safe`).expect(200)).body as MyIncidentDto).status).toBe('RESOLVED');
    await as(d.token).post(`/v1/safety/sos/${sos.id}/safe`).expect(409);
    await as(d.token).post(`/v1/safety/sos/${sos.id}/location`, { location: near(30) }).expect(409);
    // A new SOS is possible once the previous one is closed.
    const next = (await as(d.token).post('/v1/safety/sos', {}).expect(201)).body as MyIncidentDto;
    expect(next.id).not.toBe(sos.id);
    // Someone else's ride cannot be named.
    const p = await passenger();
    const other = await onlineDriver(near(200));
    const ride = await assignedRide(p.token, other);
    await as(d.token).post('/v1/safety/sos', { rideId: ride.id }).expect(404);
  });

  it('shares a trip by link: works during the ride and 30 minutes after, until revoked', async () => {
    const p = await passenger('Paula');
    const brother = await passenger('Irmão');
    const c = (await as(p.token).post('/v1/trusted-contacts', { phone: brother.phone, displayName: 'Irmão', relationship: 'FAMILY' }).expect(201))
      .body as TrustedContactDto;
    await as(brother.token).post(`/v1/trusted-contacts/${c.id}/respond`, { accept: true }).expect(204);
    const d = await onlineDriver();
    const ride = await assignedRide(p.token, d);

    const share = (await as(p.token).post(`/v1/rides/${ride.id}/shares`, { trustedContactIds: [c.id] }).expect(201)).body as TripShareDto;
    expect(share.notified).toBe(1);
    expect((await inbox(brother.token)).items[0]).toMatchObject({ type: 'TRIP_SHARED', params: { url: share.url } });
    const token = tokenOf(share.url!);
    expect(((await ctx.http().get(`/v1/public/trips/${token}`).expect(200)).body as PublicTripDto).status).toBe('DRIVER_ASSIGNED');
    await ctx.http().get('/v1/public/trips/not-a-token').expect(404);
    await ctx.http().get(`/v1/public/trips/${'x'.repeat(32)}`).expect(404);
    // Only the passenger of that ride.
    await as(brother.token).post(`/v1/rides/${ride.id}/shares`, {}).expect(404);

    for (const step of ['arrived', 'start', 'complete']) await as(d.token).post(`/v1/driver/rides/${ride.id}/${step}`).expect(200);
    const after = (await ctx.http().get(`/v1/public/trips/${token}`).expect(200)).body as PublicTripDto;
    expect(after).toMatchObject({ status: 'COMPLETED', driver: { location: null } });
    expect(after.expiresAt).toEqual(expect.any(String));
    await as(p.token).post(`/v1/rides/${ride.id}/shares`, {}).expect(409); // no new links after the ride

    await ctx.db.update(rides).set({ completedAt: new Date(Date.now() - 31 * 60_000) }).where(eq(rides.id, ride.id));
    await ctx.http().get(`/v1/public/trips/${token}`).expect(404);

    // Revoking stops a link at once.
    const p2 = await passenger();
    const d2 = await onlineDriver(near(300));
    const ride2 = await assignedRide(p2.token, d2);
    const s2 = (await as(p2.token).post(`/v1/rides/${ride2.id}/shares`, {}).expect(201)).body as TripShareDto;
    await as(p2.token).post(`/v1/rides/${ride2.id}/shares/${s2.id}/revoke`).expect(204);
    await ctx.http().get(`/v1/public/trips/${tokenOf(s2.url!)}`).expect(404);
    expect(((await as(p2.token).get(`/v1/rides/${ride2.id}/shares`).expect(200)).body as TripShareDto[])[0]).toMatchObject({ url: null, revokedAt: expect.any(String) });
  });

  it('records incident reports with a severity ops can sort by', async () => {
    const p = await passenger();
    const d = await onlineDriver();
    const ride = await completedRide(p.token, d);
    const r = (await as(p.token).post('/v1/safety/incidents', { rideId: ride.id, type: 'HARASSMENT', description: 'Comentários inapropriados.' }).expect(201))
      .body as MyIncidentDto;
    expect(r).toMatchObject({ type: 'HARASSMENT', severity: 'HIGH', status: 'OPEN', rideId: ride.id });
    await as(p.token).post('/v1/safety/incidents', { type: 'SOS', description: 'not this way' }).expect(422);
    await as(d.token).post('/v1/safety/incidents', { rideId: ride.id, type: 'OTHER', description: 'Passageiro deixou um saco.' }).expect(201);
    const admin = await adminToken([angolaId]);
    const detail = (await as(admin).get(`/v1/admin/safety/incidents/${r.id}`).expect(200)).body as AdminIncidentDetail;
    expect(detail).toMatchObject({ reporterRole: 'PASSENGER', description: 'Comentários inapropriados.', ride: { id: ride.id } });
  });

  it('keeps an inbox and pushes to registered phones in their language', async () => {
    const p = await passenger('Paula');
    const friend = await passenger('Rita');
    await ctx
      .http()
      .post('/v1/notifications/devices')
      .auth(friend.token, { type: 'bearer' })
      .set('accept-language', 'pt-AO,pt;q=0.9')
      .send({ platform: 'android', token: 'ExponentPushToken[test-device-rita]' })
      .expect(204);
    for (let i = 0; i < 3; i += 1) {
      await as(p.token)
        .post('/v1/trusted-contacts', { phone: friend.phone, displayName: 'Rita', relationship: 'FRIEND' })
        .expect(i === 0 ? 201 : 409);
    }
    await vi.waitFor(() => expect(push).toHaveBeenCalled());
    const [messages] = push.mock.calls[0]! as [{ to: string; title: string; body: string }[]];
    expect(messages[0]).toMatchObject({ to: 'ExponentPushToken[test-device-rita]', title: 'Convite para círculo de confiança' });

    // Three more notifications, then page through them.
    const c = (await as(p.token).get('/v1/trusted-contacts').expect(200)).body.contacts[0] as TrustedContactDto;
    await as(friend.token).post(`/v1/trusted-contacts/${c.id}/respond`, { accept: true }).expect(204);
    const d = await onlineDriver();
    const ride = await assignedRide(p.token, d);
    for (let i = 0; i < 3; i += 1) await as(p.token).post(`/v1/rides/${ride.id}/shares`, { trustedContactIds: [c.id] }).expect(201);
    const all = await inbox(friend.token);
    expect(all.unread).toBe(4);
    const page1 = (await as(friend.token).get('/v1/notifications?limit=3').expect(200)).body as NotificationListResponse;
    expect(page1.items).toHaveLength(3);
    const page2 = (await as(friend.token).get(`/v1/notifications?limit=3&cursor=${page1.nextCursor}`).expect(200)).body as NotificationListResponse;
    expect(page2.items.map((n) => n.type)).toEqual(['TRUSTED_INVITE']);
    expect(page2.nextCursor).toBeNull();

    await as(friend.token).post(`/v1/notifications/${page1.items[0]!.id}/read`).expect(204);
    expect((await inbox(friend.token)).unread).toBe(3);
    await as(p.token).post(`/v1/notifications/${page1.items[1]!.id}/read`).expect(404); // not theirs
    await as(friend.token).post('/v1/notifications/read-all').expect(204);
    expect((await inbox(friend.token)).unread).toBe(0);

    // Signing out of push on that phone.
    await as(friend.token).post('/v1/notifications/devices/remove', { token: 'ExponentPushToken[test-device-rita]' }).expect(204);
  });
});
