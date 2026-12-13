import type {
  AdminChangesResponse,
  AdminCountryWalletSettings,
  AdminDriverBalancesResponse,
  ChangeTransferDto,
  DriverAvailabilityDto,
  DriverLedgerDto,
  FareQuoteResponse,
  NotificationListResponse,
  ReconciliationReport,
  RideDto,
  WalletDto,
  WalletTransactionsResponse,
} from '@vrumbora/contracts';
import { eq, sql } from 'drizzle-orm';
import { totp } from '../src/common/crypto/totp.js';
import { VEHICLE_CATEGORY_IDS } from '../src/infrastructure/database/seed.js';
import { changeTransfers, cities, countries } from '../src/infrastructure/database/schema/index.js';
import { createAdmin, createTestApp, login, makeApprovedDriver, nextPhone, resetRateLimits, type TestContext } from './setup/test-app.js';

const PICKUP = { lat: -8.8383, lng: 13.2344, address: 'Marginal de Luanda' };
const DROPOFF = { lat: -8.91, lng: 13.19, address: 'Talatona' };
const near = (dLatM: number) => ({ lat: PICKUP.lat + dLatM / 111_320, lng: PICKUP.lng });

describe('Wallet: ride settlement, change as credits, credits redemption and finance', () => {
  let ctx: TestContext;
  let angolaId: string;
  let finance: string;
  let original: { creditsEnabled: boolean; maxChangeCreditMinor: number | null; driverDebtLimitMinor: number | null };

  const as = (token: string) => ({
    get: (url: string) => ctx.http().get(url).auth(token, { type: 'bearer' }),
    post: (url: string, body: object = {}) => ctx.http().post(url).auth(token, { type: 'bearer' }).send(body),
    patch: (url: string, body: object) => ctx.http().patch(url).auth(token, { type: 'bearer' }).send(body),
  });

  async function passenger(name = 'Paula') {
    const t = await login(ctx, nextPhone());
    await as(t.accessToken).patch('/v1/me', { firstName: name, lastName: 'Silva' }).expect(200);
    return { token: t.accessToken, userId: t.user.id };
  }

  async function onlineDriver(at = near(500), firstName = 'Duarte') {
    const t = await login(ctx);
    await as(t.accessToken).patch('/v1/me', { firstName, lastName: 'Lopes' }).expect(200);
    const driverProfileId = await makeApprovedDriver(ctx, t.user.id, VEHICLE_CATEGORY_IDS.ECONOMY);
    const sw = await as(t.accessToken).post('/v1/me/mode', { mode: 'DRIVER' }).expect(200);
    const token = sw.body.accessToken as string;
    await as(token).post('/v1/driver/availability', { online: true, location: at }).expect(200);
    return { token, driverProfileId, userId: t.user.id, at };
  }

  async function completedRide(p: string, d: { token: string }, opts: { applyCredits?: boolean } = {}) {
    const q = (await as(p).post('/v1/fares/quote', { pickup: PICKUP, dropoff: DROPOFF }).expect(200)).body as FareQuoteResponse;
    const e = q.quotes.find((x) => x.categoryCode === 'ECONOMY')!;
    const ride = (await as(p).post('/v1/rides', { quoteId: e.quoteId, offerMinor: e.suggestedMinor, ...opts }).expect(201)).body as RideDto;
    await as(d.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(200);
    for (const step of ['arrived', 'start']) await as(d.token).post(`/v1/driver/rides/${ride.id}/${step}`).expect(200);
    return (await as(d.token).post(`/v1/driver/rides/${ride.id}/complete`).expect(200)).body as RideDto;
  }

  async function adminToken(role: string, scopeCountryIds: string[]) {
    const email = `fin-${Math.random().toString(36).slice(2)}@vrumbora.test`;
    const password = 'correct horse battery staple';
    const { totpSecret } = await createAdmin(ctx, { email, password, role, scopeCountryIds });
    return (await ctx.http().post('/v1/admin/auth/login').send({ email, password, totp: totp(totpSecret) }).expect(200)).body.accessToken as string;
  }

  const settings = (body: object) => as(finance).patch(`/v1/admin/finance/countries/${angolaId}`, body);
  const ledgerOf = async (d: { token: string }) => (await as(d.token).get('/v1/driver/ledger').expect(200)).body as DriverLedgerDto;
  const walletOf = async (p: { token: string }) => (await as(p.token).get('/v1/wallet').expect(200)).body as WalletDto;
  const credits = async (p: { token: string }) => (await walletOf(p)).balances.find((b) => b.currency === 'AOA')?.balanceMinor ?? 0;
  const reconcile = async () => (await as(finance).get('/v1/admin/finance/reconciliation').expect(200)).body as ReconciliationReport;
  const clearMap = async () => {
    const keys = [...(await ctx.redis.keys('geo:drivers:*')), ...(await ctx.redis.keys('driver:state:*')), 'dispatch:timers'];
    await ctx.redis.del(...keys);
  };
  const commission = (fare: number) => Math.round((fare * 1500) / 10000);

  beforeAll(async () => {
    ctx = await createTestApp();
    const [luanda] = await ctx.db.select({ countryId: cities.countryId }).from(cities).limit(1);
    angolaId = luanda!.countryId;
    const [c] = await ctx.db.select().from(countries).where(eq(countries.id, angolaId));
    original = { creditsEnabled: c!.creditsEnabled, maxChangeCreditMinor: c!.maxChangeCreditMinor, driverDebtLimitMinor: c!.driverDebtLimitMinor };
    finance = await adminToken('FINANCE', [angolaId]);
  });
  afterAll(async () => {
    await ctx.db.update(countries).set(original).where(eq(countries.id, angolaId));
    await ctx.close();
  });
  beforeEach(async () => {
    await resetRateLimits(ctx);
    await clearMap();
  });

  it('charges the commission on every completed cash ride, once, and keeps the books balanced', async () => {
    await settings({ creditsEnabled: false, maxChangeCreditMinor: null, driverDebtLimitMinor: null }).expect(200);
    const p = await passenger();
    const d = await onlineDriver();
    const ride = await completedRide(p.token, d);
    expect(ride).toMatchObject({ creditsAppliedMinor: 0, cashPayableMinor: ride.agreedFareMinor, applyCredits: false, change: null });
    const l = await ledgerOf(d);
    expect(l.balanceMinor).toBe(-commission(ride.agreedFareMinor!));
    expect(l.recent.map((t) => t.kind)).toEqual(['COMMISSION']);
    expect(l).toMatchObject({ debtLimitMinor: null, blocked: false, changeEnabled: false });
    // Completing again is a state error and never a second charge.
    await as(d.token).post(`/v1/driver/rides/${ride.id}/complete`).expect(409);
    expect((await ledgerOf(d)).balanceMinor).toBe(-commission(ride.agreedFareMinor!));

    const rec = await reconcile();
    expect(rec.ok).toBe(true);
    const aoa = rec.currencies.find((c) => c.currency === 'AOA')!;
    expect(aoa.sumOfBalancesMinor).toBe(0);
    expect(aoa.commissionRevenueMinor).toBeGreaterThanOrEqual(commission(ride.agreedFareMinor!));
  });

  it('keeps credits off until finance enables them for the country', async () => {
    const p = await passenger();
    const d = await onlineDriver();
    const q = (await as(p.token).post('/v1/fares/quote', { pickup: PICKUP, dropoff: DROPOFF }).expect(200)).body as FareQuoteResponse;
    const e = q.quotes.find((x) => x.categoryCode === 'ECONOMY')!;
    const r = await as(p.token).post('/v1/rides', { quoteId: e.quoteId, offerMinor: e.suggestedMinor, applyCredits: true }).expect(409);
    expect(r.body.code).toBe('CREDITS_DISABLED');
    const ride = await completedRide(p.token, d);
    const c = await as(d.token).post(`/v1/driver/rides/${ride.id}/change`, { cashReceivedMinor: ride.cashPayableMinor! + 50_000, changeAmountMinor: 50_000 }).expect(409);
    expect(c.body.code).toBe('CREDITS_DISABLED');
    expect((await walletOf(p)).creditsEnabled).toBe(false);

    // Only finance (or super admin) can change it, and only in their own countries.
    const ops = await adminToken('OPS_MANAGER', [angolaId]);
    await as(ops).patch(`/v1/admin/finance/countries/${angolaId}`, { creditsEnabled: true, maxChangeCreditMinor: 1, driverDebtLimitMinor: null }).expect(403);
    const elsewhere = await adminToken('FINANCE', ['00000000-0000-7000-8000-000000000000']);
    await as(elsewhere).patch(`/v1/admin/finance/countries/${angolaId}`, { creditsEnabled: true, maxChangeCreditMinor: 1, driverDebtLimitMinor: null }).expect(404);
    expect(((await as(elsewhere).get('/v1/admin/finance/countries').expect(200)).body as unknown[]).length).toBe(0);
  });

  it('sends change as credits only when the passenger confirms', async () => {
    const s = (await settings({ creditsEnabled: true, maxChangeCreditMinor: 100_000, driverDebtLimitMinor: null }).expect(200)).body as AdminCountryWalletSettings;
    expect(s).toMatchObject({ creditsEnabled: true, maxChangeCreditMinor: 100_000, currency: 'AOA' });
    const p = await passenger('Carla');
    const d = await onlineDriver(near(500), 'Bento');
    const ride = await completedRide(p.token, d);
    const fare = ride.cashPayableMinor!;
    const url = `/v1/driver/rides/${ride.id}/change`;

    // The change cannot exceed the cash handed over minus the fare, nor the country's cap.
    await as(d.token).post(url, { cashReceivedMinor: fare + 10_000, changeAmountMinor: 20_000 }).expect(422);
    const big = await as(d.token).post(url, { cashReceivedMinor: fare + 500_000, changeAmountMinor: 200_000 }).expect(422);
    expect(big.body).toMatchObject({ code: 'CHANGE_TOO_LARGE', params: { max: 100_000 } });

    const t = (await as(d.token).post(url, { cashReceivedMinor: fare + 50_000, changeAmountMinor: 50_000 }).expect(201)).body as ChangeTransferDto;
    expect(t).toMatchObject({ status: 'PROPOSED', changeAmountMinor: 50_000, cashPayableMinor: fare, driverFirstName: 'Bento' });
    expect((await as(d.token).post(url, { cashReceivedMinor: fare + 50_000, changeAmountMinor: 50_000 }).expect(409)).body.code).toBe('CHANGE_NOT_ALLOWED');

    // Proposed is not paid: no credits yet, but the passenger sees it and is notified.
    const w = await walletOf(p);
    expect(w.creditsEnabled).toBe(true);
    expect(w.pendingChanges.map((c) => c.id)).toEqual([t.id]);
    expect(await credits(p)).toBe(0);
    const inbox = (await as(p.token).get('/v1/notifications').expect(200)).body as NotificationListResponse;
    expect(inbox.items[0]).toMatchObject({ type: 'CHANGE_PROPOSED', entityId: t.id });
    expect(String(inbox.items[0]!.params.amount)).toMatch(/500/);

    const stranger = await passenger('Outra');
    await as(stranger.token).post(`/v1/wallet/changes/${t.id}/confirm`).expect(404);
    const ok = (await as(p.token).post(`/v1/wallet/changes/${t.id}/confirm`).expect(200)).body as ChangeTransferDto;
    expect(ok.status).toBe('CONFIRMED');
    expect((await as(p.token).post(`/v1/wallet/changes/${t.id}/confirm`).expect(409)).body.code).toBe('CHANGE_ALREADY_RESOLVED');

    expect(await credits(p)).toBe(50_000);
    expect((await ledgerOf(d)).balanceMinor).toBe(-commission(fare) - 50_000);
    const txs = (await as(p.token).get('/v1/wallet/transactions').expect(200)).body as WalletTransactionsResponse;
    expect(txs.items[0]).toMatchObject({ kind: 'CHANGE_RECEIVED', amountMinor: 50_000, balanceAfterMinor: 50_000, rideId: ride.id });
    const seen = (await as(p.token).get(`/v1/rides/${ride.id}`).expect(200)).body as RideDto;
    expect(seen.change?.status).toBe('CONFIRMED');
    const driverInbox = (await as(d.token).get('/v1/notifications').expect(200)).body as NotificationListResponse;
    expect(driverInbox.items[0]?.type).toBe('CHANGE_CONFIRMED');
    expect((await reconcile()).ok).toBe(true);
  });

  it('pays part of the next ride with credits and compensates the driver', async () => {
    const p = await passenger('Rita');
    const d1 = await onlineDriver(near(400), 'Igor');
    const first = await completedRide(p.token, d1);
    await as(d1.token).post(`/v1/driver/rides/${first.id}/change`, { cashReceivedMinor: first.cashPayableMinor! + 30_000, changeAmountMinor: 30_000 }).expect(201);
    const [t] = await ctx.db.select({ id: changeTransfers.id }).from(changeTransfers).where(eq(changeTransfers.rideId, first.id));
    await as(p.token).post(`/v1/wallet/changes/${t!.id}/confirm`).expect(200);
    expect(await credits(p)).toBe(30_000);

    await clearMap();
    const d2 = await onlineDriver(near(300), 'Jorge');
    const q = (await as(p.token).post('/v1/fares/quote', { pickup: PICKUP, dropoff: DROPOFF }).expect(200)).body as FareQuoteResponse;
    const e = q.quotes.find((x) => x.categoryCode === 'ECONOMY')!;
    const ride = (await as(p.token).post('/v1/rides', { quoteId: e.quoteId, offerMinor: e.suggestedMinor }).expect(201)).body as RideDto;
    // Switched on during the ride, before completion.
    const on = (await as(p.token).post(`/v1/rides/${ride.id}/payment`, { applyCredits: true }).expect(200)).body as RideDto;
    expect(on.applyCredits).toBe(true);
    await as(d2.token).post(`/v1/driver/ride-requests/${ride.id}/accept`).expect(200);
    for (const step of ['arrived', 'start']) await as(d2.token).post(`/v1/driver/rides/${ride.id}/${step}`).expect(200);
    const done = (await as(d2.token).post(`/v1/driver/rides/${ride.id}/complete`).expect(200)).body as RideDto;
    expect(done).toMatchObject({ creditsAppliedMinor: 30_000, cashPayableMinor: done.agreedFareMinor! - 30_000 });
    expect(await credits(p)).toBe(0);
    // The driver collected less cash, so the platform owes them the credits used.
    expect((await ledgerOf(d2)).balanceMinor).toBe(30_000 - commission(done.agreedFareMinor!));
    // Too late to change the payment once the ride is completed.
    expect((await as(p.token).post(`/v1/rides/${ride.id}/payment`, { applyCredits: false }).expect(409)).body.code).toBe('PAYMENT_LOCKED');
    expect((await reconcile()).ok).toBe(true);
  });

  it('sends disputed and unanswered change to finance, who decide with a note', async () => {
    const p = await passenger('Sofia');
    const d = await onlineDriver(near(450), 'Hugo');
    const r1 = await completedRide(p.token, d);
    const t1 = (await as(d.token).post(`/v1/driver/rides/${r1.id}/change`, { cashReceivedMinor: r1.cashPayableMinor! + 40_000, changeAmountMinor: 40_000 }).expect(201))
      .body as ChangeTransferDto;
    expect((await as(p.token).post(`/v1/wallet/changes/${t1.id}/dispute`, { reason: 'Dei menos dinheiro' }).expect(200)).body.status).toBe('DISPUTED');

    await clearMap();
    await as(d.token).post('/v1/driver/availability', { online: true, location: d.at }).expect(200);
    const r2 = await completedRide(p.token, d);
    const t2 = (await as(d.token).post(`/v1/driver/rides/${r2.id}/change`, { cashReceivedMinor: r2.cashPayableMinor! + 20_000, changeAmountMinor: 20_000 }).expect(201))
      .body as ChangeTransferDto;
    // Ten minutes pass without an answer.
    await ctx.db.update(changeTransfers).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(changeTransfers.id, t2.id));
    expect((await as(p.token).post(`/v1/wallet/changes/${t2.id}/confirm`).expect(409)).body.code).toBe('CHANGE_ALREADY_RESOLVED');
    expect((await walletOf(p)).pendingChanges).toEqual([]);

    const list = (await as(finance).get('/v1/admin/finance/changes').expect(200)).body as AdminChangesResponse;
    const mine = list.items.filter((i) => i.id === t1.id || i.id === t2.id);
    expect(mine.map((i) => i.status).sort()).toEqual(['DISPUTED', 'EXPIRED']);
    expect(list.items[0]!.status).toBe('DISPUTED');

    await as(finance).post(`/v1/admin/finance/changes/${t1.id}/resolve`, { decision: 'REJECT' }).expect(422);
    expect((await as(finance).post(`/v1/admin/finance/changes/${t1.id}/resolve`, { decision: 'REJECT', note: 'Passageiro confirmou por telefone' }).expect(200)).body.status).toBe(
      'REJECTED',
    );
    expect((await as(finance).post(`/v1/admin/finance/changes/${t2.id}/resolve`, { decision: 'CONFIRM', note: 'Motorista mostrou o recibo' }).expect(200)).body.status).toBe(
      'CONFIRMED',
    );
    await as(finance).post(`/v1/admin/finance/changes/${t2.id}/resolve`, { decision: 'REJECT', note: 'again' }).expect(409);
    expect(await credits(p)).toBe(20_000);
    expect((await reconcile()).ok).toBe(true);
  });

  it('blocks a driver over the debt limit until the company records their payment', async () => {
    await settings({ creditsEnabled: true, maxChangeCreditMinor: 100_000, driverDebtLimitMinor: 100 }).expect(200);
    const p = await passenger();
    const d = await onlineDriver(near(350), 'Mauro');
    const ride = await completedRide(p.token, d);
    const owed = commission(ride.agreedFareMinor!);
    // After the ride they are taken offline and cannot come back online.
    expect(((await as(d.token).get('/v1/driver/availability').expect(200)).body as DriverAvailabilityDto).online).toBe(false);
    expect((await as(d.token).post('/v1/driver/availability', { online: true, location: d.at }).expect(403)).body.code).toBe('DRIVER_DEBT_LIMIT');
    expect(await ledgerOf(d)).toMatchObject({ balanceMinor: -owed, debtLimitMinor: -100, blocked: true });

    const owing = (await as(finance).get('/v1/admin/finance/drivers?owing=true&q=Mauro').expect(200)).body as AdminDriverBalancesResponse;
    expect(owing.items.find((i) => i.driverProfileId === d.driverProfileId)).toMatchObject({ balanceMinor: -owed, blocked: true });

    const pay = { type: 'PAYMENT', amountMinor: owed, currency: 'AOA', reference: 'Depósito BAI 123', idempotencyKey: `pay-${d.driverProfileId}` };
    const r1 = (await as(finance).post(`/v1/admin/finance/drivers/${d.driverProfileId}/money`, pay).expect(200)).body;
    expect(r1).toEqual({ balanceMinor: 0, replayed: false });
    // A double click (same key) records the payment only once.
    expect((await as(finance).post(`/v1/admin/finance/drivers/${d.driverProfileId}/money`, pay).expect(200)).body).toEqual({ balanceMinor: 0, replayed: true });
    await as(d.token).post('/v1/driver/availability', { online: true, location: d.at }).expect(200);

    const payout = { type: 'PAYOUT', amountMinor: 1, currency: 'AOA', reference: 'Transferência', idempotencyKey: `out-${d.driverProfileId}` };
    expect((await as(finance).post(`/v1/admin/finance/drivers/${d.driverProfileId}/money`, payout).expect(409)).body.code).toBe('INSUFFICIENT_BALANCE');
    await as(finance).post(`/v1/admin/finance/drivers/${d.driverProfileId}/money`, { ...pay, currency: 'EUR', idempotencyKey: 'eur-attempt-1' }).expect(422);
    await settings({ creditsEnabled: true, maxChangeCreditMinor: 100_000, driverDebtLimitMinor: null }).expect(200);
    expect((await reconcile()).ok).toBe(true);
  });

  it('never lets credits go negative nor balances be edited outside the ledger', async () => {
    const p = await passenger();
    const adj = (amountMinor: number, key: string) =>
      as(finance).post('/v1/admin/finance/adjustments', { target: 'PASSENGER', targetId: p.userId, currency: 'AOA', amountMinor, reason: 'Compensação por atraso', idempotencyKey: key });
    expect((await adj(10_000, `adj-${p.userId}-1`).expect(200)).body.balanceMinor).toBe(10_000);
    expect((await adj(-20_000, `adj-${p.userId}-2`).expect(409)).body.code).toBe('INSUFFICIENT_BALANCE');
    expect((await adj(-10_000, `adj-${p.userId}-3`).expect(200)).body.balanceMinor).toBe(0);
    // The same key used for a different kind of journal is refused, not silently replayed.
    const d = await onlineDriver();
    await as(finance)
      .post(`/v1/admin/finance/drivers/${d.driverProfileId}/money`, { type: 'PAYMENT', amountMinor: 5, currency: 'AOA', reference: 'x-ref', idempotencyKey: `adj-${p.userId}-1` })
      .expect(409);

    await expect(ctx.db.execute(sql`UPDATE ledger_accounts SET balance_minor = balance_minor + 1`)).rejects.toThrow();
    await expect(ctx.db.execute(sql`DELETE FROM ledger_entries`)).rejects.toThrow();
    await expect(ctx.db.execute(sql`UPDATE ledger_journals SET memo = 'x'`)).rejects.toThrow();
    const rec = await reconcile();
    expect(rec).toMatchObject({ ok: true, driftedAccountIds: [], unbalancedJournalIds: [] });
  });
});
