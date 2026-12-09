import { AdminRole } from '@vrumbora/contracts';
import type { AdminPrincipal } from '../../common/auth/auth-context.js';

export interface AdminScope {
  /** null = every country. */
  countries: string[] | null;
  /** null = every city of the allowed countries. */
  cities: string[] | null;
}

/**
 * SUPER_ADMIN sees everything. Other admins see only their assigned countries; an empty
 * country scope means nothing (deny by default). An empty city scope means every city
 * within the assigned countries.
 */
export function scopeOf(admin: AdminPrincipal): AdminScope {
  if (admin.role === AdminRole.SUPER_ADMIN) return { countries: null, cities: null };
  return {
    countries: admin.scopeCountryIds,
    cities: admin.scopeCityIds.length === 0 ? null : admin.scopeCityIds,
  };
}

/** True when a record in (countryId, cityId) is visible to the admin. */
export function inScope(scope: AdminScope, countryId: string, cityId: string): boolean {
  if (scope.countries && !scope.countries.includes(countryId)) return false;
  if (scope.cities && !scope.cities.includes(cityId)) return false;
  return true;
}
