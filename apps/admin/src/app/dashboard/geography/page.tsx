import { apiFetch, getLocale, t } from '@/lib/session';

interface CountryRow {
  id: string;
  iso2: string;
  name: Record<string, string>;
  defaultCurrency: string;
  defaultLocale: string;
  phoneCallingCode: string;
  status: string;
  platformCommissionBps: number;
  creditsEnabled: boolean;
}

interface CityRow {
  id: string;
  countryId: string;
  name: Record<string, string>;
  timezone: string;
  status: string;
}

function localized(name: Record<string, string>, locale: string): string {
  return name[locale] ?? name[locale.split('-')[0] ?? ''] ?? name.en ?? Object.values(name)[0] ?? '';
}

export default async function GeographyPage() {
  const [countries, cities, locale] = await Promise.all([
    apiFetch<CountryRow[]>('/v1/admin/countries'),
    apiFetch<CityRow[]>('/v1/admin/cities'),
    getLocale(),
  ]);
  const pct = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 });
  const countryName = new Map(countries.map((c) => [c.id, localized(c.name, locale)]));

  return (
    <>
      <h1>{await t('admin.geography')}</h1>

      <h2>{await t('admin.countries')}</h2>
      {countries.length === 0 ? (
        <p className="muted">{await t('admin.noRows')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">ISO</th>
              <th scope="col">{await t('admin.countries')}</th>
              <th scope="col">{await t('admin.currency')}</th>
              <th scope="col">{await t('admin.locale')}</th>
              <th scope="col">{await t('admin.callingCode')}</th>
              <th scope="col" className="num">{await t('admin.commission')}</th>
              <th scope="col">{await t('admin.credits')}</th>
              <th scope="col">{await t('admin.status')}</th>
            </tr>
          </thead>
          <tbody>
            {await Promise.all(
              countries.map(async (c) => (
                <tr key={c.id}>
                  <td><code>{c.iso2}</code></td>
                  <td>{localized(c.name, locale)}</td>
                  <td>{c.defaultCurrency}</td>
                  <td>{c.defaultLocale}</td>
                  <td>{c.phoneCallingCode}</td>
                  <td className="num">{pct.format(c.platformCommissionBps / 10000)}</td>
                  <td>{await t(c.creditsEnabled ? 'admin.enabled' : 'admin.disabled')}</td>
                  <td><span className={`badge ${c.status.toLowerCase()}`}>{c.status}</span></td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}

      <h2>{await t('admin.cities')}</h2>
      {cities.length === 0 ? (
        <p className="muted">{await t('admin.noRows')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{await t('admin.cities')}</th>
              <th scope="col">{await t('admin.countries')}</th>
              <th scope="col">{await t('admin.timezone')}</th>
              <th scope="col">{await t('admin.status')}</th>
            </tr>
          </thead>
          <tbody>
            {cities.map((c) => (
              <tr key={c.id}>
                <td>{localized(c.name, locale)}</td>
                <td>{countryName.get(c.countryId) ?? '—'}</td>
                <td>{c.timezone}</td>
                <td><span className={`badge ${c.status.toLowerCase()}`}>{c.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
