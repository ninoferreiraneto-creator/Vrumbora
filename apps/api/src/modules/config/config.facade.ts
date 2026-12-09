import { Inject, Injectable } from '@nestjs/common';
import type { BootstrapResponse, CityDto, CountryDto, ServedCityDto } from '@vrumbora/contracts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { ENV, type Env } from '../../env/env.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { cities, countries, currencies } from '../../infrastructure/database/schema/index.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';

export interface CountryConfig extends CountryDto {
  status: string;
  platformCommissionBps: number;
  creditsEnabled: boolean;
  audioRecordingAllowed: boolean;
  otpProviderKey: string | null;
}

const COUNTRY_CACHE_TTL_SEC = 300;

/** Public API of the config module: resolves country/city configuration from data. */
@Injectable()
export class ConfigFacade {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private countrySelect() {
    return this.db
      .select({
        id: countries.id,
        iso2: countries.iso2,
        name: countries.name,
        defaultCurrency: countries.defaultCurrency,
        currencyMinorUnit: currencies.minorUnit,
        defaultLocale: countries.defaultLocale,
        supportedLocales: countries.supportedLocales,
        phoneCallingCode: countries.phoneCallingCode,
        distanceUnit: countries.distanceUnit,
        status: countries.status,
        platformCommissionBps: countries.platformCommissionBps,
        creditsEnabled: countries.creditsEnabled,
        audioRecordingAllowed: countries.audioRecordingAllowed,
        otpProviderKey: countries.otpProviderKey,
      })
      .from(countries)
      .innerJoin(currencies, eq(currencies.code, countries.defaultCurrency));
  }

  async getCountryByIso2(iso2: string): Promise<CountryConfig | null> {
    const key = `config:country:${iso2.toUpperCase()}`;
    const cached = await this.redis.get(key);
    if (cached) return cached === 'none' ? null : (JSON.parse(cached) as CountryConfig);
    const [row] = await this.countrySelect().where(eq(countries.iso2, iso2.toUpperCase())).limit(1);
    await this.redis.set(key, row ? JSON.stringify(row) : 'none', 'EX', COUNTRY_CACHE_TTL_SEC);
    return row ?? null;
  }

  async invalidateCountry(iso2: string): Promise<void> {
    await this.redis.del(`config:country:${iso2.toUpperCase()}`);
  }

  /** Point-in-polygon lookup (PostGIS) of the active city serving a location. */
  async bootstrap(lat: number, lng: number): Promise<BootstrapResponse> {
    const point = sql`ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography`;
    const [city] = await this.db
      .select({
        id: cities.id,
        countryId: cities.countryId,
        name: cities.name,
        timezone: cities.timezone,
        lat: sql<number>`ST_Y(${cities.center}::geometry)`,
        lng: sql<number>`ST_X(${cities.center}::geometry)`,
      })
      .from(cities)
      .innerJoin(countries, eq(countries.id, cities.countryId))
      .where(
        and(
          eq(cities.status, 'ACTIVE'),
          eq(countries.status, 'ACTIVE'),
          sql`ST_Covers(${cities.operatingArea}, ${point})`,
        ),
      )
      .limit(1);

    const base = { minAppVersion: this.env.MIN_APP_VERSION };
    if (!city) {
      return {
        ...base,
        served: false,
        country: null,
        city: null,
        features: { creditsEnabled: false, audioRecordingAllowed: false },
      };
    }
    const [country] = await this.countrySelect().where(eq(countries.id, city.countryId)).limit(1);
    if (!country) throw new Error(`City ${city.id} references a missing country`);
    const cityDto: CityDto = {
      id: city.id,
      countryId: city.countryId,
      name: city.name,
      timezone: city.timezone,
      center: { lat: Number(city.lat), lng: Number(city.lng) },
    };
    return {
      ...base,
      served: true,
      country: toCountryDto(country),
      city: cityDto,
      features: {
        creditsEnabled: country.creditsEnabled,
        audioRecordingAllowed: country.audioRecordingAllowed,
      },
    };
  }

  /** Cities currently open for business (public: drivers pick one when applying). */
  async listServedCities(): Promise<ServedCityDto[]> {
    return this.db
      .select({ id: cities.id, countryIso2: countries.iso2, name: cities.name })
      .from(cities)
      .innerJoin(countries, eq(countries.id, cities.countryId))
      .where(and(eq(cities.status, 'ACTIVE'), eq(countries.status, 'ACTIVE')))
      .orderBy(countries.iso2, sql`${cities.name}->>'en'`);
  }

  /** A city with its country, or null when either is not ACTIVE. */
  async getServedCity(cityId: string): Promise<{ id: string; countryId: string; countryIso2: string } | null> {
    const [row] = await this.db
      .select({ id: cities.id, countryId: cities.countryId, countryIso2: countries.iso2 })
      .from(cities)
      .innerJoin(countries, eq(countries.id, cities.countryId))
      .where(and(eq(cities.id, cityId), eq(cities.status, 'ACTIVE'), eq(countries.status, 'ACTIVE')))
      .limit(1);
    return row ?? null;
  }

  /** Admin listing; `scopeCountryIds` empty = all countries (SUPER_ADMIN). */
  async listCountries(scopeCountryIds: string[] | null): Promise<CountryConfig[]> {
    const q = this.countrySelect();
    return scopeCountryIds ? q.where(inArray(countries.id, scopeCountryIds)) : q;
  }

  async listCities(scopeCountryIds: string[] | null, scopeCityIds: string[] | null) {
    const conditions = [
      scopeCountryIds ? inArray(cities.countryId, scopeCountryIds) : undefined,
      scopeCityIds ? inArray(cities.id, scopeCityIds) : undefined,
    ].filter(Boolean);
    return this.db
      .select({
        id: cities.id,
        countryId: cities.countryId,
        name: cities.name,
        timezone: cities.timezone,
        status: cities.status,
      })
      .from(cities)
      .where(conditions.length ? and(...conditions) : undefined);
  }
}

export function toCountryDto(c: CountryConfig): CountryDto {
  return {
    id: c.id,
    iso2: c.iso2,
    name: c.name,
    defaultCurrency: c.defaultCurrency,
    currencyMinorUnit: c.currencyMinorUnit,
    defaultLocale: c.defaultLocale,
    supportedLocales: c.supportedLocales,
    phoneCallingCode: c.phoneCallingCode,
    distanceUnit: c.distanceUnit,
  };
}
