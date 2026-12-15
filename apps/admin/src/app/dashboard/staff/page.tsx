import type { AdminMeResponse, AdminStaffDto, CountryDto } from '@vrumbora/contracts';
import { ADMIN_ROLES } from '@vrumbora/contracts';
import { notFound } from 'next/navigation';
import { formatDateTime, localized } from '@/lib/format';
import { AdminApiError, apiFetch, getLocale, t } from '@/lib/session';
import { setStaffStatus, updateStaff } from './actions';
import { CreateStaffForm, ResetCredentials, type CredsLabels } from './StaffForms';

interface CityRow {
  id: string;
  countryId: string;
  name: Record<string, string>;
}

/** Team accounts. Super admins only (the API enforces it; other roles get a 404 here). */
export default async function StaffPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  let staff: AdminStaffDto[];
  try {
    staff = await apiFetch<AdminStaffDto[]>('/v1/admin/staff');
  } catch (e) {
    if (e instanceof AdminApiError && e.status === 403) notFound();
    throw e;
  }
  const [sp, me, countries, cities, locale] = await Promise.all([
    searchParams,
    apiFetch<AdminMeResponse>('/v1/admin/me'),
    apiFetch<CountryDto[]>('/v1/admin/countries'),
    apiFetch<CityRow[]>('/v1/admin/cities'),
    getLocale(),
  ]);
  const roleName = async (r: string) => t(`admin.staff.roles.${r}`);
  const countryName = new Map(countries.map((c) => [c.id, localized(c.name, locale)]));
  const credsLabels: CredsLabels = {
    title: await t('admin.staff.credsTitle'),
    warning: await t('admin.staff.credsWarning'),
    name: await t('admin.staff.name'),
    email: await t('admin.staff.email'),
    password: await t('admin.staff.tempPassword'),
    authenticator: await t('admin.staff.authenticator'),
    authenticatorHelp: await t('admin.staff.authenticatorHelp'),
  };

  const scopeFields = async (s?: AdminStaffDto) => (
    <>
      <label>
        {await t('admin.staff.role')}
        <select name="role" defaultValue={s?.role ?? 'SUPPORT_AGENT'}>
          {await Promise.all(ADMIN_ROLES.map(async (r) => <option key={r} value={r}>{await roleName(r)}</option>))}
        </select>
      </label>
      <fieldset className="wide scope-fieldset">
        <legend>{await t('admin.staff.countries')}</legend>
        {countries.map((c) => (
          <label key={c.id} className="check-label">
            <input type="checkbox" name="countries" value={c.id} defaultChecked={s?.scopeCountryIds.includes(c.id)} /> {localized(c.name, locale)}
          </label>
        ))}
      </fieldset>
      <fieldset className="wide scope-fieldset">
        <legend>{await t('admin.staff.cities')}</legend>
        {cities.map((c) => (
          <label key={c.id} className="check-label">
            <input type="checkbox" name="cities" value={c.id} defaultChecked={s?.scopeCityIds.includes(c.id)} /> {localized(c.name, locale)}
            <span className="muted small"> ({countryName.get(c.countryId) ?? '—'})</span>
          </label>
        ))}
      </fieldset>
      <p className="muted small wide">{await t('admin.staff.scopeNote')}</p>
    </>
  );

  return (
    <>
      <h1>{await t('admin.staff.title')}</h1>
      <p className="muted">{await t('admin.staff.intro')}</p>
      {sp.error ? <p className="error" role="alert">{await t(`errors.${sp.error}`)}</p> : null}
      {sp.ok ? <p className="ok" role="status">{await t('admin.staff.saved')}</p> : null}

      <table>
        <thead>
          <tr>
            <th scope="col">{await t('admin.staff.name')}</th>
            <th scope="col">{await t('admin.staff.role')}</th>
            <th scope="col">{await t('admin.staff.countries')}</th>
            <th scope="col">{await t('admin.staff.lastLogin')}</th>
            <th scope="col">{await t('admin.staff.status')}</th>
          </tr>
        </thead>
        <tbody>
          {await Promise.all(
            staff.map(async (s) => {
              const self = s.id === me.id;
              return (
                <tr key={s.id}>
                  <td>
                    <strong>{s.displayName}</strong> {self ? <span className="badge">{await t('admin.staff.you')}</span> : null}
                    <br />
                    <span className="muted small">{s.email}</span>
                    <details>
                      <summary>{await t('admin.staff.edit')}</summary>
                      <form action={updateStaff.bind(null, s.id)} className="rule-grid">
                        <label>
                          {await t('admin.staff.name')}
                          <input name="displayName" defaultValue={s.displayName} required minLength={2} maxLength={80} />
                        </label>
                        {self ? <p className="muted small wide">{await t('admin.staff.selfNote')}</p> : await scopeFields(s)}
                        <div className="wide">
                          <button type="submit">{await t('admin.staff.save')}</button>
                        </div>
                      </form>
                      {self ? null : (
                        <ResetCredentials
                          staffId={s.id}
                          submit={await t('admin.staff.reset')}
                          confirm={await t('admin.staff.resetConfirm')}
                          labels={credsLabels}
                        />
                      )}
                    </details>
                  </td>
                  <td>{await roleName(s.role)}</td>
                  <td className="small">
                    {s.role === 'SUPER_ADMIN' ? '—' : s.scopeCountryIds.map((id) => countryName.get(id) ?? id).join(', ')}
                  </td>
                  <td className="small">{s.lastLoginAt ? formatDateTime(s.lastLoginAt, locale) : await t('admin.staff.never')}</td>
                  <td>
                    <span className={`badge ${s.status === 'ACTIVE' ? 'active' : ''}`}>
                      {await t(s.status === 'ACTIVE' ? 'admin.staff.active' : 'admin.staff.disabled')}
                    </span>
                    {self ? null : (
                      <form action={setStaffStatus.bind(null, s.id, s.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE')} className="inline-form">
                        <button type="submit" className={s.status === 'ACTIVE' ? 'secondary-inline' : 'secondary-inline'}>
                          {await t(s.status === 'ACTIVE' ? 'admin.staff.disable' : 'admin.staff.enable')}
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            }),
          )}
        </tbody>
      </table>

      <section className="panel" style={{ marginTop: '1.5rem' }}>
        <h2>{await t('admin.staff.create')}</h2>
        <CreateStaffForm submit={await t('admin.staff.create')} labels={credsLabels}>
          <label>
            {await t('admin.staff.name')}
            <input name="displayName" required minLength={2} maxLength={80} />
          </label>
          <label>
            {await t('admin.staff.email')}
            <input name="email" type="email" required maxLength={254} autoComplete="off" />
          </label>
          {await scopeFields()}
        </CreateStaffForm>
      </section>
    </>
  );
}
