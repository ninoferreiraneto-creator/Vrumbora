/**
 * Idempotent seed for local/dev/staging.
 *  - Reference currencies.
 *  - Launch-market configuration (Angola / Luanda) as DATA — the code has no
 *    Angola-specific logic; any country can be added the same way via the admin.
 *  - First SUPER_ADMIN from ADMIN_SEED_EMAIL / ADMIN_SEED_PASSWORD (never hardcoded).
 */
import { hash } from '@node-rs/argon2';
import { and, eq, sql } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { uuidv7 } from 'uuidv7';
import { encrypt } from '../../common/crypto/crypto.js';
import { generateTotpSecret, otpauthUri } from '../../common/crypto/totp.js';
import { createDatabase, type Database } from './database.module.js';
import {
  adminUsers,
  cities,
  cityPricingRules,
  cityVehicleCategories,
  countries,
  currencies,
  documentTypes,
} from './schema/index.js';

export const SEED_CURRENCIES = [
  { code: 'AOA', minorUnit: 2, symbol: 'Kz' },
  { code: 'EUR', minorUnit: 2, symbol: '€' },
  { code: 'USD', minorUnit: 2, symbol: '$' },
  { code: 'BRL', minorUnit: 2, symbol: 'R$' },
];

/** Rough operating rectangle around greater Luanda; refine in the admin map editor. */
const LUANDA_AREA =
  'SRID=4326;MULTIPOLYGON(((12.95 -9.25, 13.65 -9.25, 13.65 -8.65, 12.95 -8.65, 12.95 -9.25)))';

export async function seedReferenceData(db: Database): Promise<void> {
  await db.insert(currencies).values(SEED_CURRENCIES).onConflictDoNothing();

  await db
    .insert(countries)
    .values({
      iso2: 'AO',
      name: { pt: 'Angola', en: 'Angola' },
      defaultCurrency: 'AOA',
      defaultLocale: 'pt-AO',
      supportedLocales: ['pt-AO', 'en'],
      phoneCallingCode: '+244',
      status: 'ACTIVE',
      platformCommissionBps: 1500,
      taxRules: {},
      // Off until local legal review confirms closed-loop credits need no e-money licence.
      creditsEnabled: false,
      audioRecordingAllowed: false,
    })
    .onConflictDoNothing({ target: countries.iso2 });

  const existing = await db.execute(sql`SELECT 1 FROM cities c JOIN countries k ON k.id = c.country_id
    WHERE k.iso2 = 'AO' AND c.name_i18n->>'en' = 'Luanda'`);
  if (existing.length === 0) {
    await db.execute(sql`
      INSERT INTO ${cities} (id, country_id, name_i18n, timezone, center, operating_area, status)
      SELECT ${uuidv7()}::uuid, id, ${JSON.stringify({ pt: 'Luanda', en: 'Luanda' })}::jsonb,
             'Africa/Luanda',
             ST_GeogFromText('SRID=4326;POINT(13.2344 -8.8383)'),
             ST_GeogFromText(${LUANDA_AREA}),
             'ACTIVE'
      FROM ${countries} WHERE iso2 = 'AO'`);
  }
}

/**
 * Launch-market KYC requirements and enabled categories. Every country defines its own
 * list in the admin; nothing in code depends on these codes or names.
 */
/** Fixed ids of the global vehicle categories (see migrations 0004 and 0005). */
export const VEHICLE_CATEGORY_IDS = {
  ECONOMY: '01a2d000-0000-7000-8000-000000000001',
  COMFORT: '01a2d000-0000-7000-8000-000000000002',
  MOTO: '01a2d000-0000-7000-8000-000000000003',
  XL: '01a2d000-0000-7000-8000-000000000004',
  BLACK: '01a2d000-0000-7000-8000-000000000005',
} as const;

const IMAGES = ['image/jpeg', 'image/png'];
const FOUR_WHEELS = [
  VEHICLE_CATEGORY_IDS.ECONOMY,
  VEHICLE_CATEGORY_IDS.COMFORT,
  VEHICLE_CATEGORY_IDS.XL,
  VEHICLE_CATEGORY_IDS.BLACK,
];

/**
 * Launch-market KYC data for Angola / Luanda. Business rules, not code: operations can
 * change them per city at any time. Existing rows are left untouched on re-run.
 */
export async function seedLaunchMarketKyc(db: Database): Promise<void> {
  const [ao] = await db.select({ id: countries.id }).from(countries).where(eq(countries.iso2, 'AO'));
  if (!ao) return;
  type Doc = {
    code: string; appliesTo: 'DRIVER' | 'VEHICLE'; requiresExpiry: boolean; sortOrder: number;
    name: Record<string, string>; contentTypes?: string[]; vehicleCategoryIds?: string[];
  };
  const docs: Doc[] = [
    { code: 'PROFILE_PHOTO', appliesTo: 'DRIVER', requiresExpiry: false, sortOrder: 1, contentTypes: IMAGES,
      name: { en: 'Profile photo', pt: 'Fotografia de perfil' } },
    { code: 'NATIONAL_ID', appliesTo: 'DRIVER', requiresExpiry: true, sortOrder: 2,
      name: { en: 'National ID card', pt: 'Bilhete de Identidade' } },
    { code: 'DRIVER_LICENSE', appliesTo: 'DRIVER', requiresExpiry: true, sortOrder: 3,
      name: { en: 'Driving licence', pt: 'Carta de condução' } },
    { code: 'CRIMINAL_RECORD', appliesTo: 'DRIVER', requiresExpiry: true, sortOrder: 4,
      name: { en: 'Criminal record certificate', pt: 'Registo criminal' } },
    { code: 'VEHICLE_REGISTRATION', appliesTo: 'VEHICLE', requiresExpiry: false, sortOrder: 5,
      name: { en: 'Vehicle registration', pt: 'Título de registo de propriedade' } },
    { code: 'VEHICLE_INSURANCE', appliesTo: 'VEHICLE', requiresExpiry: true, sortOrder: 6,
      name: { en: 'Vehicle insurance', pt: 'Seguro automóvel' } },
    { code: 'VEHICLE_INSPECTION', appliesTo: 'VEHICLE', requiresExpiry: true, sortOrder: 7,
      name: { en: 'Periodic vehicle inspection', pt: 'Inspeção periódica obrigatória' } },
    { code: 'VEHICLE_PHOTO_FRONT', appliesTo: 'VEHICLE', requiresExpiry: false, sortOrder: 8, contentTypes: IMAGES,
      name: { en: 'Vehicle photo — front (plate visible)', pt: 'Foto da viatura — frente (matrícula visível)' } },
    { code: 'VEHICLE_PHOTO_BACK', appliesTo: 'VEHICLE', requiresExpiry: false, sortOrder: 9, contentTypes: IMAGES,
      name: { en: 'Vehicle photo — back', pt: 'Foto da viatura — traseira' } },
    { code: 'VEHICLE_PHOTO_SIDE', appliesTo: 'VEHICLE', requiresExpiry: false, sortOrder: 10, contentTypes: IMAGES,
      name: { en: 'Vehicle photo — side', pt: 'Foto da viatura — lateral' } },
    { code: 'VEHICLE_PHOTO_INTERIOR', appliesTo: 'VEHICLE', requiresExpiry: false, sortOrder: 11, contentTypes: IMAGES,
      vehicleCategoryIds: FOUR_WHEELS,
      name: { en: 'Vehicle photo — interior (seats and seatbelts)', pt: 'Foto da viatura — interior (bancos e cintos)' } },
  ];
  await db
    .insert(documentTypes)
    .values(docs.map((d) => ({ ...d, countryId: ao.id, required: true })))
    .onConflictDoNothing();

  const [luanda] = await db
    .select({ id: cities.id })
    .from(cities)
    .where(and(eq(cities.countryId, ao.id), sql`${cities.name}->>'en' = 'Luanda'`));
  if (!luanda) return;
  // Launch with Economy, Moto and Comfort; XL and Black are configured but switched off
  // until there are enough suitable vehicles.
  const rules = [
    { vehicleCategoryId: VEHICLE_CATEGORY_IDS.ECONOMY, enabled: true, sortOrder: 1, maxVehicleAgeYears: 10 },
    { vehicleCategoryId: VEHICLE_CATEGORY_IDS.MOTO, enabled: true, sortOrder: 2, maxVehicleAgeYears: 7 },
    { vehicleCategoryId: VEHICLE_CATEGORY_IDS.COMFORT, enabled: true, sortOrder: 3, maxVehicleAgeYears: 7 },
    { vehicleCategoryId: VEHICLE_CATEGORY_IDS.XL, enabled: false, sortOrder: 4, maxVehicleAgeYears: 10 },
    { vehicleCategoryId: VEHICLE_CATEGORY_IDS.BLACK, enabled: false, sortOrder: 5, maxVehicleAgeYears: 5,
      allowedColors: ['BLACK'] },
  ];
  await db
    .insert(cityVehicleCategories)
    .values(rules.map((r) => ({ ...r, cityId: luanda.id })))
    .onConflictDoNothing();
}

export async function seedSuperAdmin(
  db: Database,
  input: { email: string; password: string; encryptionKeyB64: string },
): Promise<{ created: boolean; otpauth?: string }> {
  if (input.password.length < 12) throw new Error('ADMIN_SEED_PASSWORD must be ≥ 12 characters');
  const secret = generateTotpSecret();
  const inserted = await db
    .insert(adminUsers)
    .values({
      email: input.email.toLowerCase(),
      displayName: 'Super Admin',
      passwordHash: await hash(input.password),
      totpSecretEnc: encrypt(secret, Buffer.from(input.encryptionKeyB64, 'base64')),
      role: 'SUPER_ADMIN',
    })
    .onConflictDoNothing()
    .returning({ id: adminUsers.id });
  return inserted.length
    ? { created: true, otpauth: otpauthUri(secret, input.email.toLowerCase()) }
    : { created: false };
}

/**
 * PLACEHOLDER prices for Luanda so the app can be tried end to end in development.
 * They are NOT business-approved: operations must enter the real price list in the admin
 * (Pricing → new version → activate) before launch. Never seeded in production.
 * Amounts are AOA in minor units (× 100): base 500 Kz, 250 Kz/km, 30 Kz/min, minimum 1 000 Kz.
 */
export async function seedDevPricing(db: Database): Promise<void> {
  const [luanda] = await db
    .select({ id: cities.id })
    .from(cities)
    .innerJoin(countries, eq(countries.id, cities.countryId))
    .where(and(eq(countries.iso2, 'AO'), sql`${cities.name}->>'en' = 'Luanda'`))
    .limit(1);
  if (!luanda) return;
  const common = {
    currency: 'AOA',
    floorRatioBps: 8_500,
    regulatoryFloorMinor: 0,
    maxOfferRatioBps: 25_000,
    roundingIncrementMinor: 5_000,
    timeMultipliers: [{ from: '22:00', to: '05:00', bps: 11_000 }],
    dispatchRadiiM: [2_000, 4_000, 7_000],
    ringTimeoutSec: 25,
    maxCandidatesPerRing: 5,
    status: 'ACTIVE',
    activatedAt: new Date(),
    notes: 'Development placeholder: replace with the approved price list before launch.',
  };
  const prices = [
    { id: VEHICLE_CATEGORY_IDS.ECONOMY, base: 50_000, km: 25_000, min: 3_000, booking: 10_000, minimum: 100_000 },
    { id: VEHICLE_CATEGORY_IDS.MOTO, base: 30_000, km: 15_000, min: 2_000, booking: 5_000, minimum: 60_000 },
    { id: VEHICLE_CATEGORY_IDS.COMFORT, base: 70_000, km: 35_000, min: 4_000, booking: 10_000, minimum: 150_000 },
    { id: VEHICLE_CATEGORY_IDS.XL, base: 80_000, km: 40_000, min: 4_500, booking: 10_000, minimum: 180_000 },
    { id: VEHICLE_CATEGORY_IDS.BLACK, base: 100_000, km: 50_000, min: 6_000, booking: 15_000, minimum: 250_000 },
  ];
  for (const p of prices) {
    const existing = await db
      .select({ id: cityPricingRules.id })
      .from(cityPricingRules)
      .where(and(eq(cityPricingRules.cityId, luanda.id), eq(cityPricingRules.vehicleCategoryId, p.id)))
      .limit(1);
    if (existing.length) continue;
    await db.insert(cityPricingRules).values({
      ...common,
      cityId: luanda.id,
      vehicleCategoryId: p.id,
      version: 1,
      baseFareMinor: p.base,
      perKmMinor: p.km,
      perMinuteMinor: p.min,
      bookingFeeMinor: p.booking,
      minimumFareMinor: p.minimum,
    });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const { client, db } = createDatabase(url, 1);
  try {
    await seedReferenceData(db);
    await seedLaunchMarketKyc(db);
    console.log('Reference data seeded (currencies, AO / Luanda, KYC requirements).');
    if (process.env.NODE_ENV !== 'production') {
      await seedDevPricing(db);
      console.log('Development PLACEHOLDER prices seeded for Luanda (replace them in the admin before launch).');
    }
    const { ADMIN_SEED_EMAIL: email, ADMIN_SEED_PASSWORD: password, DATA_ENCRYPTION_KEY_B64: key } =
      process.env;
    if (email && password && key) {
      const result = await seedSuperAdmin(db, { email, password, encryptionKeyB64: key });
      if (result.created) {
        console.log(`Super admin ${email} created.`);
        console.log('Add this to an authenticator app NOW (shown only once):');
        console.log(result.otpauth);
      } else {
        console.log(`Super admin ${email} already exists; unchanged.`);
      }
    } else {
      console.log('ADMIN_SEED_EMAIL/ADMIN_SEED_PASSWORD not set: no admin created.');
    }
  } finally {
    await client.end();
  }
}
