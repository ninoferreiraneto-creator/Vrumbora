import { getAdmin, t } from '@/lib/session';

export default async function Overview() {
  const admin = (await getAdmin())!;
  const scope =
    admin.role === 'SUPER_ADMIN'
      ? await t('admin.allRegions')
      : `${admin.scopeCountryIds.length} ${await t('admin.countries')}, ${
          admin.scopeCityIds.length || '∞'
        } ${await t('admin.cities')}`;
  return (
    <>
      <h1>{await t('admin.overview')}</h1>
      <dl className="facts">
        <dt>{await t('admin.email')}</dt>
        <dd>{admin.email}</dd>
        <dt>{await t('admin.role')}</dt>
        <dd>
          <code>{admin.role}</code>
        </dd>
        <dt>{await t('admin.scope')}</dt>
        <dd>{scope}</dd>
      </dl>
    </>
  );
}
