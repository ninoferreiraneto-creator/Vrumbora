import { Inject, Injectable } from '@nestjs/common';
import {
  AdminRole,
  ErrorCode,
  type AdminCitySettingsDto,
  type AdminCountrySettingsDto,
  type AdminDocumentTypeDto,
  type AdminUpdateCityCategoryInput,
  type AdminUpdateCityInput,
  type AdminUpdateCountryInput,
  type AdminUpdateDocumentTypeInput,
} from '@vrumbora/contracts';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { AdminPrincipal } from '../../common/auth/auth-context.js';
import { AppError } from '../../common/errors/app-error.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import {
  cities,
  cityVehicleCategories,
  countries,
  documentTypes,
  vehicleCategories,
} from '../../infrastructure/database/schema/index.js';
import { AuditService, inScope, scopeOf } from '../admin/index.js';
import { ConfigFacade } from '../config/index.js';

type Status = 'DRAFT' | 'ACTIVE' | 'PAUSED';

/** True when the IANA time zone name is known to this server (e.g. Africa/Luanda). */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return tz.includes('/') || tz === 'UTC';
  } catch {
    return false;
  }
}

/**
 * Country, city and driver-onboarding rules, edited from the admin console. These are data:
 * no deploy is needed. Commission, tax and country status are for super admins only;
 * operations managers edit cities and driver rules inside their own countries.
 */
@Injectable()
export class SettingsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly config: ConfigFacade,
  ) {}

  /* ---------------- countries ---------------- */

  async listCountries(admin: AdminPrincipal): Promise<AdminCountrySettingsDto[]> {
    const scope = scopeOf(admin);
    const rows = await this.db
      .select()
      .from(countries)
      .where(scope.countries ? inArray(countries.id, scope.countries) : undefined)
      .orderBy(asc(countries.iso2));
    return rows.map(toCountryDto);
  }

  async updateCountry(admin: AdminPrincipal, id: string, input: AdminUpdateCountryInput, ip?: string): Promise<AdminCountrySettingsDto> {
    if (admin.role !== AdminRole.SUPER_ADMIN) throw new AppError(ErrorCode.FORBIDDEN);
    const after = await this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(countries).where(eq(countries.id, id)).for('update');
      if (!before) throw new AppError(ErrorCode.NOT_FOUND);
      const vatBps = input.vatBps === undefined ? (before.taxRules.vatBps ?? null) : input.vatBps;
      const [row] = await tx
        .update(countries)
        .set({
          status: input.status ?? before.status,
          platformCommissionBps: input.platformCommissionBps ?? before.platformCommissionBps,
          // The ledger takes the tax out of the commission (tax included), so it always applies to it.
          taxRules: vatBps ? { vatBps, appliesTo: 'commission' } : {},
          updatedAt: new Date(),
        })
        .where(eq(countries.id, id))
        .returning();
      await this.audit.record(
        {
          actorType: 'ADMIN',
          actorId: admin.adminId,
          action: 'settings.country_updated',
          entityType: 'COUNTRY',
          entityId: id,
          before: { status: before.status, platformCommissionBps: before.platformCommissionBps, taxRules: before.taxRules },
          after: { status: row!.status, platformCommissionBps: row!.platformCommissionBps, taxRules: row!.taxRules },
          ip: ip ?? null,
        },
        tx,
      );
      return row!;
    });
    await this.config.invalidateCountry(after.iso2);
    return toCountryDto(after);
  }

  /* ---------------- cities and vehicle categories ---------------- */

  async listCities(admin: AdminPrincipal): Promise<AdminCitySettingsDto[]> {
    const scope = scopeOf(admin);
    const conditions = [
      scope.countries ? inArray(cities.countryId, scope.countries) : undefined,
      scope.cities ? inArray(cities.id, scope.cities) : undefined,
    ].filter(Boolean);
    const cityRows = await this.db
      .select()
      .from(cities)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(asc(cities.createdAt));
    if (cityRows.length === 0) return [];
    const [categories, rules] = await Promise.all([
      this.db.select({ id: vehicleCategories.id, code: vehicleCategories.code }).from(vehicleCategories).orderBy(asc(vehicleCategories.code)),
      this.db
        .select()
        .from(cityVehicleCategories)
        .where(inArray(cityVehicleCategories.cityId, cityRows.map((c) => c.id))),
    ]);
    return cityRows.map((c) => ({
      id: c.id,
      countryId: c.countryId,
      name: c.name,
      timezone: c.timezone,
      status: c.status as Status,
      // Every category is listed; one without a row for this city is simply off there.
      categories: categories
        .map((cat) => {
          const r = rules.find((x) => x.cityId === c.id && x.vehicleCategoryId === cat.id);
          return {
            vehicleCategoryId: cat.id,
            code: cat.code,
            enabled: r?.enabled ?? false,
            sortOrder: r?.sortOrder ?? 99,
            maxVehicleAgeYears: r?.maxVehicleAgeYears ?? null,
          };
        })
        .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code)),
    }));
  }

  async updateCity(admin: AdminPrincipal, id: string, input: AdminUpdateCityInput, ip?: string): Promise<void> {
    if (input.timezone !== undefined && !isValidTimeZone(input.timezone)) throw new AppError(ErrorCode.TIMEZONE_INVALID);
    await this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(cities).where(eq(cities.id, id)).for('update');
      if (!before || !inScope(scopeOf(admin), before.countryId, before.id)) throw new AppError(ErrorCode.NOT_FOUND);
      const after = { status: input.status ?? before.status, timezone: input.timezone ?? before.timezone };
      await tx.update(cities).set({ ...after, updatedAt: new Date() }).where(eq(cities.id, id));
      await this.audit.record(
        {
          actorType: 'ADMIN',
          actorId: admin.adminId,
          action: 'settings.city_updated',
          entityType: 'CITY',
          entityId: id,
          before: { status: before.status, timezone: before.timezone },
          after,
          ip: ip ?? null,
        },
        tx,
      );
    });
  }

  async updateCityCategory(
    admin: AdminPrincipal,
    cityId: string,
    categoryId: string,
    input: AdminUpdateCityCategoryInput,
    ip?: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [city] = await tx.select({ id: cities.id, countryId: cities.countryId }).from(cities).where(eq(cities.id, cityId));
      if (!city || !inScope(scopeOf(admin), city.countryId, city.id)) throw new AppError(ErrorCode.NOT_FOUND);
      const [category] = await tx.select({ id: vehicleCategories.id }).from(vehicleCategories).where(eq(vehicleCategories.id, categoryId));
      if (!category) throw new AppError(ErrorCode.NOT_FOUND);
      const [before] = await tx
        .select()
        .from(cityVehicleCategories)
        .where(and(eq(cityVehicleCategories.cityId, cityId), eq(cityVehicleCategories.vehicleCategoryId, categoryId)))
        .for('update');
      const after = {
        enabled: input.enabled ?? before?.enabled ?? false,
        sortOrder: input.sortOrder ?? before?.sortOrder ?? 0,
        maxVehicleAgeYears: input.maxVehicleAgeYears === undefined ? (before?.maxVehicleAgeYears ?? null) : input.maxVehicleAgeYears,
      };
      if (before) {
        await tx.update(cityVehicleCategories).set(after).where(eq(cityVehicleCategories.id, before.id));
      } else {
        await tx.insert(cityVehicleCategories).values({ cityId, vehicleCategoryId: categoryId, ...after });
      }
      await this.audit.record(
        {
          actorType: 'ADMIN',
          actorId: admin.adminId,
          action: 'settings.city_category_updated',
          entityType: 'CITY',
          entityId: cityId,
          before: before ? { enabled: before.enabled, sortOrder: before.sortOrder, maxVehicleAgeYears: before.maxVehicleAgeYears } : null,
          after,
          metadata: { vehicleCategoryId: categoryId },
          ip: ip ?? null,
        },
        tx,
      );
    });
  }

  /* ---------------- driver documents ---------------- */

  async listDocumentTypes(admin: AdminPrincipal): Promise<AdminDocumentTypeDto[]> {
    const scope = scopeOf(admin);
    const rows = await this.db
      .select()
      .from(documentTypes)
      .where(scope.countries ? inArray(documentTypes.countryId, scope.countries) : undefined)
      .orderBy(asc(documentTypes.countryId), asc(documentTypes.appliesTo), asc(documentTypes.sortOrder));
    return rows.map(toDocumentDto);
  }

  async updateDocumentType(admin: AdminPrincipal, id: string, input: AdminUpdateDocumentTypeInput, ip?: string): Promise<AdminDocumentTypeDto> {
    const row = await this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(documentTypes).where(eq(documentTypes.id, id)).for('update');
      const scope = scopeOf(admin);
      if (!before || (scope.countries && !scope.countries.includes(before.countryId))) throw new AppError(ErrorCode.NOT_FOUND);
      const [after] = await tx
        .update(documentTypes)
        .set({
          required: input.required ?? before.required,
          requiresExpiry: input.requiresExpiry ?? before.requiresExpiry,
          active: input.active ?? before.active,
          sortOrder: input.sortOrder ?? before.sortOrder,
          updatedAt: new Date(),
        })
        .where(eq(documentTypes.id, id))
        .returning();
      await this.audit.record(
        {
          actorType: 'ADMIN',
          actorId: admin.adminId,
          action: 'settings.document_type_updated',
          entityType: 'DOCUMENT_TYPE',
          entityId: id,
          before: { required: before.required, requiresExpiry: before.requiresExpiry, active: before.active, sortOrder: before.sortOrder },
          after: { required: after!.required, requiresExpiry: after!.requiresExpiry, active: after!.active, sortOrder: after!.sortOrder },
          metadata: { code: before.code },
          ip: ip ?? null,
        },
        tx,
      );
      return after!;
    });
    return toDocumentDto(row);
  }
}

function toCountryDto(c: typeof countries.$inferSelect): AdminCountrySettingsDto {
  return {
    id: c.id,
    iso2: c.iso2,
    name: c.name,
    currency: c.defaultCurrency,
    status: c.status as Status,
    platformCommissionBps: c.platformCommissionBps,
    vatBps: c.taxRules.vatBps ?? null,
  };
}

function toDocumentDto(d: typeof documentTypes.$inferSelect): AdminDocumentTypeDto {
  return {
    id: d.id,
    countryId: d.countryId,
    code: d.code,
    appliesTo: d.appliesTo as 'DRIVER' | 'VEHICLE',
    name: d.name,
    required: d.required,
    requiresExpiry: d.requiresExpiry,
    active: d.active,
    sortOrder: d.sortOrder,
  };
}
