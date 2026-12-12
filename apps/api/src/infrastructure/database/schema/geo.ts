/**
 * Owned by modules/config — countries, cities and currencies.
 * Everything country-specific is data in these tables, never code.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, geographyMultiPolygon, geographyPoint, pk, updatedAt } from './types.js';

export const currencies = pgTable('currencies', {
  code: char('code', { length: 3 }).primaryKey(),
  minorUnit: smallint('minor_unit').notNull(),
  symbol: text('symbol').notNull(),
});

export type LocalizedText = Record<string, string>;

export interface TaxRules {
  vatBps?: number;
  appliesTo?: 'commission' | 'fare';
}

export const countries = pgTable(
  'countries',
  {
    id: pk(),
    iso2: char('iso2', { length: 2 }).notNull().unique(),
    name: jsonb('name_i18n').$type<LocalizedText>().notNull(),
    defaultCurrency: char('default_currency', { length: 3 })
      .notNull()
      .references(() => currencies.code),
    defaultLocale: text('default_locale').notNull(),
    supportedLocales: text('supported_locales').array().notNull(),
    phoneCallingCode: text('phone_calling_code').notNull(),
    distanceUnit: text('distance_unit').$type<'km' | 'mi'>().notNull().default('km'),
    status: text('status').notNull().default('DRAFT'),
    platformCommissionBps: integer('platform_commission_bps').notNull(),
    taxRules: jsonb('tax_rules').$type<TaxRules>().notNull().default({}),
    creditsEnabled: boolean('credits_enabled').notNull().default(false),
    creditsExpiryDays: integer('credits_expiry_days'),
    /** Phase 7: the largest change a driver may send as credits in one ride (null = no cap set → feature unavailable). */
    maxChangeCreditMinor: bigint('max_change_credit_minor', { mode: 'number' }),
    /** Phase 7: a driver owing more than this (commission on cash rides) cannot go online. Null = no limit. */
    driverDebtLimitMinor: bigint('driver_debt_limit_minor', { mode: 'number' }),
    audioRecordingAllowed: boolean('audio_recording_allowed').notNull().default(false),
    otpProviderKey: text('otp_provider_key'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('countries_status_chk', sql`${t.status} IN ('DRAFT','ACTIVE','PAUSED')`),
    check(
      'countries_commission_chk',
      sql`${t.platformCommissionBps} BETWEEN 0 AND 10000`,
    ),
    check('countries_max_change_chk', sql`${t.maxChangeCreditMinor} IS NULL OR ${t.maxChangeCreditMinor} > 0`),
    check('countries_debt_limit_chk', sql`${t.driverDebtLimitMinor} IS NULL OR ${t.driverDebtLimitMinor} >= 0`),
    check('countries_distance_unit_chk', sql`${t.distanceUnit} IN ('km','mi')`),
  ],
);

export const cities = pgTable(
  'cities',
  {
    id: pk(),
    countryId: uuid('country_id')
      .notNull()
      .references(() => countries.id),
    name: jsonb('name_i18n').$type<LocalizedText>().notNull(),
    timezone: text('timezone').notNull(),
    center: geographyPoint('center').notNull(),
    operatingArea: geographyMultiPolygon('operating_area').notNull(),
    status: text('status').notNull().default('DRAFT'),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('cities_status_chk', sql`${t.status} IN ('DRAFT','ACTIVE','PAUSED')`),
    index('cities_operating_area_gix').using('gist', t.operatingArea),
    index('cities_country_idx').on(t.countryId),
  ],
);
