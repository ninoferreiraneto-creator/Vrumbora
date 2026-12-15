import type { AdminCitySettingsDto, AdminCountrySettingsDto, AdminDocumentTypeDto, AdminMeResponse } from '@vrumbora/contracts';
import { notFound } from 'next/navigation';
import { localized, toMajorString } from '@/lib/format';
import { AdminApiError, apiFetch, getLocale, t } from '@/lib/session';
import { updateCity, updateCityCategory, updateCountry, updateDocumentType } from './actions';

const STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED'] as const;

/** Countries, cities and driver rules. Operations managers and super admins. */
export default async function GeographyPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  let countries: AdminCountrySettingsDto[];
  try {
    countries = await apiFetch<AdminCountrySettingsDto[]>('/v1/admin/settings/countries');
  } catch (e) {
    if (e instanceof AdminApiError && e.status === 403) notFound();
    throw e;
  }
  const [sp, cities, docs, me, locale] = await Promise.all([
    searchParams,
    apiFetch<AdminCitySettingsDto[]>('/v1/admin/settings/cities'),
    apiFetch<AdminDocumentTypeDto[]>('/v1/admin/settings/document-types'),
    apiFetch<AdminMeResponse>('/v1/admin/me'),
    getLocale(),
  ]);
  const isSuper = me.role === 'SUPER_ADMIN';
  const pct = (bps: number | null) => (bps === null ? '' : toMajorString(bps, 2) || '0');
  const countryName = new Map(countries.map((c) => [c.id, localized(c.name, locale)]));
  const statusOptions = await Promise.all(
    STATUSES.map(async (s) => <option key={s} value={s}>{await t(`admin.settings.statuses.${s}`)}</option>),
  );

  return (
    <>
      <h1>{await t('admin.geography')}</h1>
      <p className="muted">{await t('admin.settings.intro')}</p>
      {sp.error ? <p className="error" role="alert">{await t(`errors.${sp.error}`)}</p> : null}
      {sp.ok ? <p className="ok" role="status">{await t('admin.settings.saved')}</p> : null}

      <h2>{await t('admin.countries')}</h2>
      {isSuper ? null : <p className="muted small">{await t('admin.settings.superOnly')}</p>}
      {await Promise.all(
        countries.map(async (c) => (
          <section key={c.id} className="rule-card">
            <h3>
              {localized(c.name, locale)} <code>{c.iso2}</code> <span className="muted small">{c.currency}</span>
            </h3>
            <form action={updateCountry.bind(null, c.id)} className="rule-grid">
              <label>
                {await t('admin.status')}
                <select name="status" defaultValue={c.status} disabled={!isSuper}>{statusOptions}</select>
              </label>
              <label>
                {await t('admin.settings.commissionPct')}
                <input name="commission" inputMode="decimal" required defaultValue={pct(c.platformCommissionBps)} disabled={!isSuper} />
              </label>
              <label>
                {await t('admin.settings.vatPct')}
                <input name="vat" inputMode="decimal" defaultValue={pct(c.vatBps)} disabled={!isSuper} />
                <span className="muted small">{await t('admin.settings.vatHelp')}</span>
              </label>
              <p className="muted small wide">{await t('admin.settings.statusHelp')}</p>
              {isSuper ? (
                <div className="wide">
                  <button type="submit">{await t('admin.settings.save')}</button>
                </div>
              ) : null}
            </form>
          </section>
        )),
      )}

      <h2>{await t('admin.cities')}</h2>
      {cities.length === 0 ? <p className="muted">{await t('admin.noRows')}</p> : null}
      {await Promise.all(
        cities.map(async (city) => (
          <section key={city.id} className="rule-card">
            <h3>
              {localized(city.name, locale)} <span className="muted small">{countryName.get(city.countryId) ?? ''}</span>
            </h3>
            <form action={updateCity.bind(null, city.id)} className="rule-grid">
              <label>
                {await t('admin.status')}
                <select name="status" defaultValue={city.status}>{statusOptions}</select>
              </label>
              <label>
                {await t('admin.timezone')}
                <input name="timezone" defaultValue={city.timezone} required maxLength={64} />
              </label>
              <div className="wide">
                <button type="submit">{await t('admin.settings.save')}</button>
              </div>
            </form>

            <h4>{await t('admin.settings.vehicleRules', { city: localized(city.name, locale) })}</h4>
            <table>
              <thead>
                <tr>
                  <th scope="col">{await t('admin.settings.category')}</th>
                  <th scope="col">{await t('admin.settings.enabled')}</th>
                  <th scope="col">{await t('admin.settings.maxAge')}</th>
                  <th scope="col">{await t('admin.settings.order')}</th>
                  <th scope="col"><span className="sr-only">{await t('admin.settings.save')}</span></th>
                </tr>
              </thead>
              <tbody>
                {await Promise.all(
                  city.categories.map(async (cat) => {
                    const formId = `cat-${city.id}-${cat.vehicleCategoryId}`;
                    return (
                      <tr key={cat.vehicleCategoryId}>
                        <td><code>{cat.code}</code></td>
                        <td>
                          <input type="checkbox" name="enabled" form={formId} defaultChecked={cat.enabled} aria-label={`${cat.code}: ${await t('admin.settings.enabled')}`} />
                        </td>
                        <td>
                          <input name="maxAge" form={formId} inputMode="numeric" size={4} defaultValue={cat.maxVehicleAgeYears ?? ''} aria-label={`${cat.code}: ${await t('admin.settings.maxAge')}`} placeholder="—" />
                        </td>
                        <td>
                          <input name="order" form={formId} inputMode="numeric" size={3} defaultValue={cat.sortOrder === 99 ? 0 : cat.sortOrder} aria-label={`${cat.code}: ${await t('admin.settings.order')}`} />
                        </td>
                        <td>
                          <form id={formId} action={updateCityCategory.bind(null, city.id, cat.vehicleCategoryId)}>
                            <button type="submit" className="secondary-inline">{await t('admin.settings.save')}</button>
                          </form>
                        </td>
                      </tr>
                    );
                  }),
                )}
              </tbody>
            </table>
            <p className="muted small">{await t('admin.settings.maxAgeHelp')}</p>
          </section>
        )),
      )}

      <h2>{await t('admin.settings.documents')}</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">{await t('admin.settings.document')}</th>
            <th scope="col">{await t('admin.settings.appliesTo')}</th>
            <th scope="col">{await t('admin.settings.required')}</th>
            <th scope="col">{await t('admin.settings.requiresExpiry')}</th>
            <th scope="col">{await t('admin.settings.docActive')}</th>
            <th scope="col"><span className="sr-only">{await t('admin.settings.save')}</span></th>
          </tr>
        </thead>
        <tbody>
          {await Promise.all(
            docs.map(async (d) => {
              const formId = `doc-${d.id}`;
              const name = localized(d.name, locale);
              return (
                <tr key={d.id}>
                  <td>
                    {name} <span className="muted small">{countryName.get(d.countryId) ?? ''}</span>
                  </td>
                  <td>{await t(d.appliesTo === 'DRIVER' ? 'admin.settings.appliesDriver' : 'admin.settings.appliesVehicle')}</td>
                  <td><input type="checkbox" name="required" form={formId} defaultChecked={d.required} aria-label={`${name}: ${await t('admin.settings.required')}`} /></td>
                  <td><input type="checkbox" name="requiresExpiry" form={formId} defaultChecked={d.requiresExpiry} aria-label={`${name}: ${await t('admin.settings.requiresExpiry')}`} /></td>
                  <td><input type="checkbox" name="active" form={formId} defaultChecked={d.active} aria-label={`${name}: ${await t('admin.settings.docActive')}`} /></td>
                  <td>
                    <form id={formId} action={updateDocumentType.bind(null, d.id)}>
                      <button type="submit" className="secondary-inline">{await t('admin.settings.save')}</button>
                    </form>
                  </td>
                </tr>
              );
            }),
          )}
        </tbody>
      </table>
    </>
  );
}
