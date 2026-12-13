/**
 * Fills a DEMO environment with 30 days of fictitious but realistic activity in Luanda, so
 * the admin console and the apps can be shown to institutions. Everything goes through the
 * real API (pricing, dispatch, settlement, ledger, promotions, support, safety); only the
 * dates of finished trips are moved into the past afterwards.
 *
 * Run it with the same environment as the demo API, while that API is running
 * (DEMO_API_URL, default http://localhost:3000). Refuses to run unless DEMO_MODE=true
 * (which the API itself refuses in production).
 * Staff passwords and authenticator secrets are generated here and written ONLY to a
 * local, gitignored file (demo-access.local.md). Nothing secret is printed or committed.
 *
 *   pnpm --filter @vrumbora/api demo:seed
 */
import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { hash } from '@node-rs/argon2';
import { and, eq, sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { encrypt } from '../src/common/crypto/crypto.js';
import { generateTotpSecret, otpauthUri, totp } from '../src/common/crypto/totp.js';
import { demoOtpKey } from '../src/common/demo/demo-otp-inbox.js';
import { loadEnv } from '../src/env/env.js';
import { createDatabase } from '../src/infrastructure/database/database.module.js';
import {
  adminUsers,
  cities,
  countries,
  driverProfiles,
  userRoles,
  users,
  vehicles,
} from '../src/infrastructure/database/schema/index.js';
import { VEHICLE_CATEGORY_IDS } from '../src/infrastructure/database/seed.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const env = loadEnv();
if (!env.DEMO_MODE || env.NODE_ENV === 'production') {
  console.error('Refusing to run: the demo seed only runs where DEMO_MODE=true (never in production).');
  process.exit(1);
}

const OUT = resolve(process.env.DEMO_ACCESS_FILE ?? 'demo-access.local.md');
const DAYS = Number(process.env.DEMO_DAYS ?? 30);
const { client, db } = createDatabase(env.DATABASE_URL, 2);
const redis = new Redis(env.REDIS_URL);

const PRESENTER_PASSENGER = '+244923000001';
const PRESENTER_DRIVER = '+244923000002';
const already = await db.select({ id: users.id }).from(users).where(eq(users.phoneE164, PRESENTER_PASSENGER)).limit(1);
if (already.length) {
  console.log('This database already has demo data (presenter account exists). Nothing to do.');
  await client.end();
  await redis.quit();
  process.exit(0);
}

const [city] = await db
  .select({ id: cities.id, countryId: cities.countryId })
  .from(cities)
  .innerJoin(countries, eq(countries.id, cities.countryId))
  .where(and(eq(countries.iso2, 'AO'), sql`${cities.name}->>'en' = 'Luanda'`));
if (!city) throw new Error('Luanda is missing: run `pnpm db:migrate` and `pnpm db:seed` first.');

const API = (process.env.DEMO_API_URL ?? `http://localhost:${env.PORT}`).replace(/\/$/, '');
const health = await fetch(`${API}/v1/bootstrap`).catch(() => null);
if (!health) throw new Error(`The demo API is not reachable at ${API}: start it first with the same .env.`);

/* ---------------- helpers ---------------- */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
async function call(method: string, path: string, body?: unknown, token?: string, expect = true): Promise<Json> {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'Accept-Language': 'pt-AO', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = res.status === 204 ? undefined : await res.json().catch(() => undefined);
  if (!res.ok && expect) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return json;
}
/** Seeding comes from one address: lift the per-IP limits between steps. */
async function unthrottle() {
  const keys = await redis.keys('throttle:*');
  if (keys.length) await redis.del(...keys);
}
const pick = <T,>(xs: readonly T[]): T => xs[randomInt(0, xs.length)]!;
const chance = (p: number) => Math.random() < p;
const minutes = (n: number) => n * 60_000;

const FIRST = ['Ana', 'Beatriz', 'Carla', 'Domingas', 'Esperança', 'Fátima', 'Graça', 'Helena', 'Isabel', 'Joana', 'Luísa', 'Marta', 'Nádia', 'Paula', 'Rosa', 'Sónia', 'Teresa', 'Wanda',
  'António', 'Bento', 'Carlos', 'Domingos', 'Edson', 'Filipe', 'Gaspar', 'Hélder', 'Isaías', 'João', 'Kiala', 'Lourenço', 'Manuel', 'Nelson', 'Osvaldo', 'Pedro', 'Rui', 'Simão', 'Tomás', 'Valdemar'];
const LAST = ['Fernandes', 'Domingos', 'Sebastião', 'Neto', 'Cardoso', 'Lopes', 'Mateus', 'Francisco', 'Pascoal', 'Gonçalves', 'Miguel', 'Costa', 'Bento', 'Kiluange', 'Tavares', 'Quintas'];
const PLACES = [
  { address: 'Marginal de Luanda', lat: -8.8125, lng: 13.2302 },
  { address: 'Mutamba', lat: -8.8159, lng: 13.2369 },
  { address: 'Ilha de Luanda', lat: -8.7889, lng: 13.2203 },
  { address: 'Maianga', lat: -8.8296, lng: 13.2409 },
  { address: 'Alvalade', lat: -8.8361, lng: 13.2472 },
  { address: 'Aeroporto 4 de Fevereiro', lat: -8.8486, lng: 13.2348 },
  { address: 'Rocha Pinto', lat: -8.8563, lng: 13.2592 },
  { address: 'Cazenga', lat: -8.8206, lng: 13.2933 },
  { address: 'Viana', lat: -8.9035, lng: 13.3742 },
  { address: 'Talatona', lat: -8.9167, lng: 13.1833 },
  { address: 'Kilamba', lat: -8.9938, lng: 13.2706 },
  { address: 'Benfica', lat: -8.9531, lng: 13.1569 },
  { address: 'Samba', lat: -8.8547, lng: 13.2078 },
  { address: 'Cacuaco', lat: -8.7766, lng: 13.3719 },
];
const near = (p: { lat: number; lng: number }, m: number) => ({ lat: p.lat + (m / 111_320) * (Math.random() - 0.5) * 2, lng: p.lng + (m / 111_320) * (Math.random() - 0.5) * 2 });

let phoneSeq = 100;
const nextPhone = () => `+24492310${String(phoneSeq++).padStart(4, '0')}`;

async function signIn(phone: string, firstName: string, lastName: string): Promise<{ token: string; userId: string }> {
  await unthrottle();
  await redis.del(`otp:cooldown:${phone}`);
  await call('POST', '/v1/auth/otp/request', { phone });
  const { code } = await redis.hgetall(demoOtpKey(phone));
  if (!code) throw new Error('demo inbox empty: is OTP_DEFAULT_PROVIDER=demo-inbox?');
  await redis.del(demoOtpKey(phone)); // the presenter's code page stays clean
  const t = await call('POST', '/v1/auth/otp/verify', { phone, code, deviceId: `demo-seed-${phone.slice(-6)}` });
  await call('PATCH', '/v1/me', { firstName, lastName }, t.accessToken);
  return { token: t.accessToken, userId: t.user.id };
}

const CARS = [
  { make: 'Toyota', model: 'Corolla' }, { make: 'Hyundai', model: 'Accent' }, { make: 'Kia', model: 'Rio' }, { make: 'Toyota', model: 'Yaris' },
  { make: 'Suzuki', model: 'Swift' }, { make: 'Nissan', model: 'Almera' }, { make: 'Hyundai', model: 'Elantra' },
];
const plate = () => `LD-${randomInt(10, 99)}-${randomInt(10, 99)}-${String.fromCharCode(65 + randomInt(0, 26))}${String.fromCharCode(65 + randomInt(0, 26))}`;

interface Driver { token: string; userId: string; name: string; online: boolean }
async function makeDriver(phone: string, firstName: string, lastName: string, category: string, approvedDaysAgo: number): Promise<Driver> {
  const u = await signIn(phone, firstName, lastName);
  const moto = category === VEHICLE_CATEGORY_IDS.MOTO;
  const car = moto ? { make: 'Honda', model: 'CG 150' } : pick(CARS);
  await db.transaction(async (tx) => {
    const approvedAt = new Date(Date.now() - approvedDaysAgo * 86_400_000);
    const [profile] = await tx.insert(driverProfiles).values({ userId: u.userId, cityId: city!.id, status: 'DRAFT' }).returning({ id: driverProfiles.id });
    const [vehicle] = await tx
      .insert(vehicles)
      .values({ driverProfileId: profile!.id, vehicleCategoryId: category, ...car, year: new Date().getUTCFullYear() - randomInt(1, 6), color: pick(['WHITE', 'SILVER', 'GREY', 'BLACK', 'BLUE'] as const), plateNumber: plate(), plateCountryId: city!.countryId, status: 'APPROVED' })
      .returning({ id: vehicles.id });
    await tx.update(driverProfiles).set({ status: 'APPROVED', approvedAt, activeVehicleId: vehicle!.id }).where(eq(driverProfiles.id, profile!.id));
    await tx.insert(userRoles).values({ userId: u.userId, roleCode: 'DRIVER' });
  });
  await redis.del(`driver:status:${u.userId}`);
  const sw = await call('POST', '/v1/me/mode', { mode: 'DRIVER' }, u.token);
  return { token: sw.accessToken, userId: u.userId, name: `${firstName} ${lastName}`, online: false };
}

async function staff(email: string, displayName: string, role: string) {
  const password = randomBytes(12).toString('base64url');
  const secret = generateTotpSecret();
  await db.insert(adminUsers).values({
    email,
    displayName,
    passwordHash: await hash(password),
    totpSecretEnc: encrypt(secret, Buffer.from(env.DATA_ENCRYPTION_KEY_B64, 'base64')),
    role,
    scopeCountryIds: [city!.countryId],
  });
  const token = (await call('POST', '/v1/admin/auth/login', { email, password, totp: totp(secret) })).accessToken as string;
  return { email, displayName, role, password, otpauth: otpauthUri(secret, email), token };
}

/* ---------------- people ---------------- */

console.log('Creating staff accounts…');
const team = {
  ops: await staff('operacoes@demo-vrumbora.example', 'Marta Operações', 'OPS_MANAGER'),
  support: await staff('suporte@demo-vrumbora.example', 'Nelson Suporte', 'SUPPORT_AGENT'),
  finance: await staff('financas@demo-vrumbora.example', 'Graça Finanças', 'FINANCE'),
  analyst: await staff('analise@demo-vrumbora.example', 'Pedro Análise', 'ANALYST'),
  kyc: await staff('verificacao@demo-vrumbora.example', 'Rosa Verificação', 'KYC_REVIEWER'),
};

console.log('Turning on credits (digital change) for the demo country…');
await call('PATCH', `/v1/admin/finance/countries/${city.countryId}`, { creditsEnabled: true, maxChangeCreditMinor: 200_000, driverDebtLimitMinor: null }, team.finance.token);

console.log('Creating promotions…');
const day = (o: number) => new Date(Date.now() + o * 86_400_000).toISOString();
await call('POST', '/v1/admin/promos', { countryId: city.countryId, code: 'BEMVINDO', description: 'Primeira viagem com 20% de desconto (máx. 1 000 Kz)', kind: 'PERCENT', value: 2000, maxDiscountMinor: 100_000, startsAt: day(-DAYS - 1), endsAt: day(60), firstRideOnly: true }, team.ops.token);
await call('POST', '/v1/admin/promos', { countryId: city.countryId, code: 'LUANDA10', description: '10% em até 3 viagens (máx. 500 Kz)', kind: 'PERCENT', value: 1000, maxDiscountMinor: 50_000, perUserLimit: 3, maxRedemptions: 500, startsAt: day(-DAYS - 1), endsAt: day(30) }, team.ops.token);

console.log('Creating drivers and passengers…');
const presenterDriver = await makeDriver(PRESENTER_DRIVER, 'João', 'Manuel', VEHICLE_CATEGORY_IDS.ECONOMY, DAYS + 10);
const presenterPassenger = await signIn(PRESENTER_PASSENGER, 'Ana', 'Paula');
const drivers: Driver[] = [];
for (let i = 0; i < 14; i++) {
  const cat = i < 9 ? VEHICLE_CATEGORY_IDS.ECONOMY : i < 12 ? VEHICLE_CATEGORY_IDS.MOTO : VEHICLE_CATEGORY_IDS.COMFORT;
  drivers.push(await makeDriver(nextPhone(), FIRST[18 + (i % 20)]!, pick(LAST), cat, randomInt(1, DAYS + 30)));
}
const passengers: { token: string; userId: string; joinedDaysAgo: number; rides: number }[] = [];
for (let i = 0; i < 45; i++) {
  const u = await signIn(nextPhone(), pick(FIRST), pick(LAST));
  passengers.push({ ...u, joinedDaysAgo: randomInt(0, DAYS + 30), rides: 0 });
}
passengers.push({ ...presenterPassenger, joinedDaysAgo: DAYS + 5, rides: 0 });

/* ---------------- trips ---------------- */

async function setOnline(d: Driver, online: boolean, at?: { lat: number; lng: number }) {
  await unthrottle();
  await call('POST', '/v1/driver/availability', { online, ...(at ? { location: at } : {}) }, d.token);
  d.online = online;
}
async function onlyOnline(d: Driver | null, at?: { lat: number; lng: number }) {
  for (const x of [...drivers, presenterDriver]) if (x.online && x !== d) await setOnline(x, false);
  if (d) await setOnline(d, true, at);
}
async function backdate(rideId: string, at: Date) {
  // Keep the real gaps between steps, just moved so the request happened at `at`.
  await db.execute(sql`
    UPDATE rides SET
      assigned_at  = assigned_at  - (requested_at - ${at.toISOString()}::timestamptz),
      arrived_at   = arrived_at   - (requested_at - ${at.toISOString()}::timestamptz) + make_interval(mins => ${randomInt(3, 11)}),
      started_at   = started_at   - (requested_at - ${at.toISOString()}::timestamptz) + make_interval(mins => ${randomInt(12, 16)}),
      completed_at = completed_at - (requested_at - ${at.toISOString()}::timestamptz) + make_interval(mins => ${randomInt(28, 45)}),
      cancelled_at = cancelled_at - (requested_at - ${at.toISOString()}::timestamptz),
      requested_at = ${at.toISOString()}::timestamptz
    WHERE id = ${rideId}`);
  await db.execute(sql`UPDATE ratings SET created_at = ${new Date(at.getTime() + minutes(50)).toISOString()}::timestamptz WHERE ride_id = ${rideId}`).catch(() => undefined);
}

const stats = { completed: 0, cancelled: 0, negotiated: 0, promos: 0, changes: 0, favorites: 0, sos: 0, reports: 0 };
const completedRides: { id: string; passenger: (typeof passengers)[number]; driver: Driver }[] = [];

async function trip(at: Date) {
  const p = pick(passengers.filter((x) => x.joinedDaysAgo * 86_400_000 >= Date.now() - at.getTime()));
  const from = pick(PLACES);
  let to = pick(PLACES);
  while (to === from) to = pick(PLACES);
  const pickup = { ...near(from, 300), address: from.address };
  const dropoff = { ...near(to, 300), address: to.address };
  await unthrottle();
  const q = await call('POST', '/v1/fares/quote', { pickup, dropoff }, p.token);
  const wantMoto = chance(0.2);
  const quote = q.quotes.find((x: Json) => x.categoryCode === (wantMoto ? 'MOTO' : chance(0.1) ? 'COMFORT' : 'ECONOMY')) ?? q.quotes[0];
  const pool = drivers.filter((d) => {
    const idx = drivers.indexOf(d);
    const cat = idx < 9 ? 'ECONOMY' : idx < 12 ? 'MOTO' : 'COMFORT';
    return cat === quote.categoryCode;
  });
  const d = pick(pool.length ? pool : drivers.slice(0, 9));
  const cancelEarly = chance(0.09);
  await onlyOnline(cancelEarly ? null : d, near(pickup, 600));

  const negotiate = !cancelEarly && chance(0.12);
  const offer = negotiate ? Math.max(quote.minimumFloorMinor, Math.round((quote.suggestedMinor * 0.88) / quote.roundingIncrementMinor) * quote.roundingIncrementMinor) : quote.suggestedMinor;
  let promoCode: string | undefined;
  if (!cancelEarly && p.rides === 0 && chance(0.7)) promoCode = 'BEMVINDO';
  else if (!cancelEarly && chance(0.1)) promoCode = 'LUANDA10';
  await unthrottle();
  let ride = await call('POST', '/v1/rides', { quoteId: quote.quoteId, offerMinor: offer, ...(promoCode ? { promoCode } : {}) }, p.token, false);
  if (!ride?.id) {
    // e.g. the promo is used up for this person: request without it.
    ride = await call('POST', '/v1/rides', { quoteId: quote.quoteId, offerMinor: offer }, p.token);
    promoCode = undefined;
  }
  if (cancelEarly) {
    await call('POST', `/v1/rides/${ride.id}/cancel`, { reason: pick(['Mudei de planos', 'Demorou muito', 'Encontrei transporte']) }, p.token);
    await backdate(ride.id, at);
    stats.cancelled++;
    return;
  }
  if (negotiate) {
    // Counter at the usual price; if that is outside what this request allows, at the lowest allowed counter.
    const first = await call('POST', `/v1/driver/ride-requests/${ride.id}/counter`, { amountMinor: quote.suggestedMinor }, d.token, false);
    if (first?.code === 'OFFER_OUT_OF_RANGE') {
      await call('POST', `/v1/driver/ride-requests/${ride.id}/counter`, { amountMinor: first.params.min }, d.token);
    }
    const offers = await call('GET', `/v1/rides/${ride.id}/offers`, undefined, p.token);
    await call('POST', `/v1/rides/${ride.id}/offers/${offers[0].id}/accept`, undefined, p.token);
    stats.negotiated++;
  } else {
    await call('POST', `/v1/driver/ride-requests/${ride.id}/accept`, undefined, d.token);
  }
  if (chance(0.03)) {
    // Passenger cancels after the driver accepted (counts as a passenger cancellation).
    await call('POST', `/v1/rides/${ride.id}/cancel`, { reason: 'O motorista estava longe' }, p.token);
    await backdate(ride.id, at);
    stats.cancelled++;
    return;
  }
  await call('POST', `/v1/driver/rides/${ride.id}/arrived`, undefined, d.token);
  await call('POST', `/v1/driver/rides/${ride.id}/start`, undefined, d.token);
  if (stats.sos === 0 && Date.now() - at.getTime() < 3 * 86_400_000) {
    await call('POST', '/v1/safety/sos', { rideId: ride.id, location: near(dropoff, 2000) }, p.token);
    stats.sos++;
  }
  const done = await call('POST', `/v1/driver/rides/${ride.id}/complete`, undefined, d.token);
  if (promoCode && done.promo?.status === 'APPLIED') stats.promos++;
  p.rides++;
  stats.completed++;
  completedRides.push({ id: ride.id, passenger: p, driver: d });

  // Digital change: the driver had no change and sends it as credits; most passengers confirm.
  const cash = done.cashPayableMinor as number;
  const note = 500_000; // a 5 000 Kz note
  if (chance(0.12) && cash % note !== 0 && note - (cash % note) <= 200_000) {
    const received = Math.ceil(cash / note) * note;
    const change = await call('POST', `/v1/driver/rides/${ride.id}/change`, { cashReceivedMinor: received, changeAmountMinor: received - cash }, d.token);
    if (chance(0.9)) await call('POST', `/v1/wallet/changes/${change.id}/confirm`, undefined, p.token);
    stats.changes++;
  }
  if (chance(0.85)) {
    const stars = pick([5, 5, 5, 5, 4, 4, 3]);
    await call('POST', `/v1/rides/${ride.id}/rating`, { stars, tags: stars >= 4 ? [pick(['SAFE_DRIVING', 'CLEAN_CAR', 'FRIENDLY'] as const)] : [] }, p.token);
  }
  if (chance(0.6)) await call('POST', `/v1/driver/rides/${ride.id}/rating`, { stars: pick([5, 5, 4]), tags: ['RESPECTFUL'] }, d.token);
  if (chance(0.08)) {
    await call('POST', `/v1/rides/${ride.id}/favorite`, undefined, p.token, false);
    stats.favorites++;
  }
  await backdate(ride.id, at);
}

console.log(`Simulating ${DAYS} days of trips (this takes a few minutes)…`);
const now = Date.now();
for (let back = DAYS - 1; back >= 0; back--) {
  const date = new Date(now - back * 86_400_000);
  const weekday = date.getUTCDay();
  const count = (weekday === 5 || weekday === 6 ? 14 : 9) + randomInt(0, 6) + Math.floor((DAYS - back) / 6);
  const times: Date[] = [];
  for (let i = 0; i < count; i++) {
    // 06:00–22:59 Luanda time (UTC+1), busier at rush hours.
    const hour = chance(0.45) ? pick([7, 8, 17, 18]) : randomInt(6, 23);
    const t = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour - 1, randomInt(0, 60)));
    if (t.getTime() < now - minutes(30)) times.push(t);
  }
  times.sort((a, b) => a.getTime() - b.getTime());
  for (const t of times) await trip(t);
  process.stdout.write(`  day -${back}: ${times.length} trips\n`);
}
await onlyOnline(null);

/* ---------------- people's dates, support, safety ---------------- */

for (const p of passengers) {
  await db.update(users).set({ createdAt: new Date(now - p.joinedDaysAgo * 86_400_000 - minutes(randomInt(0, 600))) }).where(eq(users.id, p.userId));
}

console.log('Support requests…');
const support = [
  { cat: 'LOST_ITEM', subject: 'Esqueci o telemóvel no carro', body: 'Deixei um telemóvel preto no banco de trás. Podem ajudar a recuperar?', answer: 'Olá! O motorista encontrou o telemóvel. Pode levantá-lo no nosso balcão da Marginal amanhã, das 9h às 17h.', resolve: true },
  { cat: 'PAYMENT', subject: 'Troco em créditos', body: 'O motorista disse que enviava o troco em créditos. Onde vejo o saldo?', answer: 'O saldo aparece em Conta → Carteira. Já confirmámos que os 500 Kz entraram na sua conta.', resolve: true },
  { cat: 'RIDE', subject: 'Preço diferente do esperado', body: 'A viagem ficou mais cara do que a estimativa. Porquê?', answer: 'O preço final é o que combinou com o motorista na app. Verificámos a viagem e está correta; enviámos o detalhe por aqui.', resolve: false },
  { cat: 'DRIVER_APPLICATION', subject: 'Quanto tempo demora a aprovação?', body: 'Enviei os documentos ontem. Quando fico aprovado?', answer: null, resolve: false },
  { cat: 'ACCOUNT', subject: 'Mudar o número de telefone', body: 'Troquei de número. Como atualizo a conta?', answer: null, resolve: false },
  { cat: 'OTHER', subject: 'Sugestão: pagamento por Multicaixa', body: 'Seria ótimo poder pagar com Multicaixa Express.', answer: 'Obrigado pela sugestão! Os pagamentos digitais estão no nosso plano.', resolve: true },
] as const;
for (const s of support) {
  const ride = s.cat === 'RIDE' || s.cat === 'LOST_ITEM' ? pick(completedRides) : null;
  const author = ride?.passenger ?? pick(passengers);
  await unthrottle();
  const tk = await call('POST', '/v1/support/tickets', { category: s.cat, subject: s.subject, body: s.body, ...(ride ? { rideId: ride.id } : {}) }, author.token);
  if (s.answer) await call('POST', `/v1/admin/support/tickets/${tk.id}/actions`, { body: s.answer, resolve: s.resolve }, team.support.token);
}

console.log('Safety…');
const incidents = await call('GET', '/v1/admin/safety/incidents?status=ALL&limit=10', undefined, team.ops.token);
for (const i of incidents.items) {
  await unthrottle();
  await call('POST', `/v1/admin/safety/incidents/${i.id}/actions`, { action: 'ACKNOWLEDGE', note: 'Ligámos à passageira: está bem.' }, team.ops.token);
  await call('POST', `/v1/admin/safety/incidents/${i.id}/actions`, { action: 'RESOLVE', note: 'Falso alarme: botão carregado sem querer. Viagem terminou normalmente.' }, team.ops.token);
}
for (const [type, description] of [
  ['UNSAFE_DRIVING', 'O motorista ia muito depressa na via expressa.'],
  ['ROUTE_DEVIATION', 'O motorista fez um caminho muito mais longo do que o normal.'],
] as const) {
  const r = pick(completedRides);
  await unthrottle();
  await call('POST', '/v1/safety/incidents', { rideId: r.id, type, description }, r.passenger.token);
  stats.reports++;
}

/* ---------------- write access sheet ---------------- */

const lines = [
  '# VRUMBORA — acessos do ambiente de DEMONSTRAÇÃO',
  '',
  '> Ficheiro LOCAL e PRIVADO (não vai para o GitHub). Não partilhe estas palavras-passe.',
  '> Dados fictícios. Os códigos SMS aparecem no painel em **Códigos de demonstração** (só Super Admin).',
  '',
  '## Contas da equipa (painel de administração)',
  '',
  'Cada pessoa precisa de adicionar o "Código de autenticação" numa app como Google Authenticator ou Microsoft Authenticator (copie o texto `otpauth://…` para a app, ou gere um QR code a partir dele).',
  '',
  ...Object.values(team).flatMap((m) => [`### ${m.displayName} — ${m.role}`, '', `- Email: \`${m.email}\``, `- Palavra-passe: \`${m.password}\``, `- Código de autenticação: \`${m.otpauth}\``, '']),
  '## Contas para mostrar na app',
  '',
  `- Passageira: **Ana Paula** — telefone \`${PRESENTER_PASSENGER}\``,
  `- Motorista: **João Manuel** — telefone \`${PRESENTER_DRIVER}\` (Económico, já aprovado)`,
  '- Ao entrar, peça o código na app e leia-o no painel → Códigos de demonstração.',
  '- Códigos promocionais ativos: `BEMVINDO` (primeira viagem) e `LUANDA10`.',
  '',
  `Gerado em ${new Date().toISOString()}.`,
  '',
];
writeFileSync(OUT, lines.join('\n'), { mode: 0o600 });

console.log('\nDemo data ready:', JSON.stringify({ ...stats, drivers: drivers.length + 1, passengers: passengers.length }));
console.log(`Staff accesses written to ${OUT} (local, gitignored — keep it private).`);
await client.end();
await redis.quit();
