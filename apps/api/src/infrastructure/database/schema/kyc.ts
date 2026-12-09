/**
 * Owned by modules/drivers — KYC requirements, vehicles and driver documents.
 * Requirements are per country (data), never hardcoded.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { cities, countries, type LocalizedText } from './geo.js';
import { driverProfiles } from './identity.js';
import { createdAt, pk, updatedAt } from './types.js';

export const vehicleCategories = pgTable(
  'vehicle_categories',
  {
    id: pk(),
    code: text('code').notNull().unique(),
    kind: text('kind').notNull(),
    name: jsonb('name_i18n').$type<LocalizedText>().notNull(),
    seats: smallint('seats').notNull(),
    createdAt: createdAt(),
  },
  (t) => [check('vehicle_categories_kind_chk', sql`${t.kind} IN ('CAR','MOTO','VAN')`)],
);

export const cityVehicleCategories = pgTable(
  'city_vehicle_categories',
  {
    id: pk(),
    cityId: uuid('city_id')
      .notNull()
      .references(() => cities.id),
    vehicleCategoryId: uuid('vehicle_category_id')
      .notNull()
      .references(() => vehicleCategories.id),
    enabled: boolean('enabled').notNull().default(true),
    sortOrder: smallint('sort_order').notNull().default(0),
    /**
     * Oldest vehicle accepted, in years (current year − model year). A rolling rule: it moves
     * forward every 1 January by itself. NULL = no age limit.
     */
    maxVehicleAgeYears: smallint('max_vehicle_age_years'),
    /** Accepted colours (codes from VEHICLE_COLORS); NULL = any colour. */
    allowedColors: text('allowed_colors').array(),
    /** Accepted makes, uppercase (e.g. TOYOTA); NULL = any make. */
    allowedMakes: text('allowed_makes').array(),
  },
  (t) => [
    uniqueIndex('city_vehicle_categories_uq').on(t.cityId, t.vehicleCategoryId),
    check('city_vehicle_categories_age_chk', sql`${t.maxVehicleAgeYears} IS NULL OR ${t.maxVehicleAgeYears} BETWEEN 0 AND 50`),
  ],
);

export const documentTypes = pgTable(
  'document_types',
  {
    id: pk(),
    countryId: uuid('country_id')
      .notNull()
      .references(() => countries.id),
    code: text('code').notNull(),
    appliesTo: text('applies_to').notNull(),
    name: jsonb('name_i18n').$type<LocalizedText>().notNull(),
    description: jsonb('description_i18n').$type<LocalizedText>(),
    required: boolean('required').notNull().default(true),
    requiresExpiry: boolean('requires_expiry').notNull().default(false),
    /** Accepted file types (subset of KYC_UPLOAD_CONTENT_TYPES); NULL = all of them. */
    contentTypes: text('content_types').array(),
    /** NULL = applies to every category; otherwise only to these vehicle categories. */
    vehicleCategoryIds: uuid('vehicle_category_ids').array(),
    sortOrder: smallint('sort_order').notNull().default(0),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('document_types_applies_chk', sql`${t.appliesTo} IN ('DRIVER','VEHICLE')`),
    uniqueIndex('document_types_country_code_uq').on(t.countryId, t.code),
  ],
);

export const vehicles = pgTable(
  'vehicles',
  {
    id: pk(),
    driverProfileId: uuid('driver_profile_id')
      .notNull()
      .references(() => driverProfiles.id),
    vehicleCategoryId: uuid('vehicle_category_id')
      .notNull()
      .references(() => vehicleCategories.id),
    make: text('make').notNull(),
    model: text('model').notNull(),
    year: smallint('year').notNull(),
    color: text('color').notNull(),
    /** Normalized: uppercase, no spaces or dashes. */
    plateNumber: text('plate_number').notNull(),
    plateCountryId: uuid('plate_country_id')
      .notNull()
      .references(() => countries.id),
    status: text('status').notNull().default('PENDING_REVIEW'),
    reviewedByAdminId: uuid('reviewed_by_admin_id'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    rejectionReason: text('rejection_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('vehicles_status_chk', sql`${t.status} IN ('PENDING_REVIEW','APPROVED','REJECTED','INACTIVE')`),
    check('vehicles_year_chk', sql`${t.year} BETWEEN 1950 AND 2100`),
    // A plate can belong to only one live vehicle record on the platform.
    uniqueIndex('vehicles_plate_uq')
      .on(t.plateCountryId, t.plateNumber)
      .where(sql`${t.status} IN ('PENDING_REVIEW','APPROVED')`),
    index('vehicles_driver_idx').on(t.driverProfileId),
  ],
);

export const driverDocuments = pgTable(
  'driver_documents',
  {
    id: pk(),
    driverProfileId: uuid('driver_profile_id')
      .notNull()
      .references(() => driverProfiles.id),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id),
    documentTypeId: uuid('document_type_id')
      .notNull()
      .references(() => documentTypes.id),
    storageKey: text('storage_key').notNull().unique(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    status: text('status').notNull().default('PENDING_UPLOAD'),
    expiresOn: date('expires_on'),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }),
    reviewedByAdminId: uuid('reviewed_by_admin_id'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    rejectionReason: text('rejection_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'driver_documents_status_chk',
      sql`${t.status} IN ('PENDING_UPLOAD','PENDING_REVIEW','APPROVED','REJECTED','EXPIRED','SUPERSEDED')`,
    ),
    check('driver_documents_size_chk', sql`${t.sizeBytes} > 0`),
    index('driver_documents_driver_idx').on(t.driverProfileId),
    // Per driver/vehicle/type slot: at most one awaiting review and one approved. A renewal
    // stays PENDING_REVIEW next to the still-valid APPROVED copy until it is approved itself.
    uniqueIndex('driver_documents_pending_uq')
      .on(t.driverProfileId, sql`coalesce(${t.vehicleId}, '00000000-0000-0000-0000-000000000000'::uuid)`, t.documentTypeId)
      .where(sql`${t.status} = 'PENDING_REVIEW'`),
    uniqueIndex('driver_documents_approved_uq')
      .on(t.driverProfileId, sql`coalesce(${t.vehicleId}, '00000000-0000-0000-0000-000000000000'::uuid)`, t.documentTypeId)
      .where(sql`${t.status} = 'APPROVED'`),
  ],
);
