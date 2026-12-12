import type { AdminIncidentListResponse } from '@vrumbora/contracts';
import Link from 'next/link';
import { AutoRefresh } from '@/components/AutoRefresh';
import { formatDateTime, localized } from '@/lib/format';
import { apiFetch, getLocale, t } from '@/lib/session';

const FILTERS = ['ACTIVE', 'OPEN', 'ACKNOWLEDGED', 'ESCALATED', 'RESOLVED', 'ALL'] as const;

/** The safety team's queue: SOS first in everyone's mind, refreshed every 10 seconds. */
export default async function SafetyPage({ searchParams }: { searchParams: Promise<{ status?: string; cursor?: string }> }) {
  const sp = await searchParams;
  const status = FILTERS.find((s) => s === sp.status) ?? 'ACTIVE';
  const query = new URLSearchParams({ status, limit: '50' });
  if (sp.cursor) query.set('cursor', sp.cursor);
  const [data, locale] = await Promise.all([apiFetch<AdminIncidentListResponse>(`/v1/admin/safety/incidents?${query.toString()}`), getLocale()]);

  return (
    <>
      <AutoRefresh seconds={10} />
      <h1>{await t('admin.safety.title')}</h1>
      {data.openSos > 0 ? (
        <p className="alert" role="alert">{await t('admin.safety.openSos', { count: data.openSos })}</p>
      ) : (
        <p className="ok">{await t('admin.safety.noOpenSos')}</p>
      )}
      <nav className="tabs" aria-label={await t('admin.status')}>
        {await Promise.all(
          FILTERS.map(async (s) => (
            <Link key={s} href={`/dashboard/safety?status=${s}`} aria-current={s === status ? 'page' : undefined}>
              {await t(`admin.safety.filter.${s}`)}
            </Link>
          )),
        )}
      </nav>
      {data.items.length === 0 ? (
        <p className="muted">{await t('admin.noRows')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{await t('admin.safety.raised')}</th>
              <th scope="col">{await t('admin.safety.typeStatus')}</th>
              <th scope="col">{await t('admin.safety.reporter')}</th>
              <th scope="col">{await t('admin.safety.city')}</th>
              <th scope="col"><span className="sr-only">{await t('admin.rideList.open')}</span></th>
            </tr>
          </thead>
          <tbody>
            {await Promise.all(
              data.items.map(async (i) => (
                <tr key={i.id} className={i.type === 'SOS' && i.status === 'OPEN' ? 'row-alert' : undefined}>
                  <td>{formatDateTime(i.createdAt, locale)}</td>
                  <td>
                    <strong>{await t(`admin.safety.type.${i.type}`)}</strong>{' '}
                    <span className={`badge sev-${i.severity.toLowerCase()}`}>{await t(`admin.safety.severity.${i.severity}`)}</span>{' '}
                    <span className={`badge inc-${i.status.toLowerCase()}`}>{await t(`admin.safety.status.${i.status}`)}</span>
                  </td>
                  <td>
                    {i.reporterName} <span className="muted small">({await t(`admin.safety.roles.${i.reporterRole}`)})</span>
                  </td>
                  <td>{i.cityName ? localized(i.cityName, locale) : '—'}</td>
                  <td><Link href={`/dashboard/safety/${i.id}`}>{await t('admin.rideList.open')}</Link></td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}
      {data.nextCursor ? (
        <p>
          <Link href={`/dashboard/safety?status=${status}&cursor=${encodeURIComponent(data.nextCursor)}`}>{await t('admin.kyc.nextPage')} →</Link>
        </p>
      ) : null}
      <p className="muted small">{await t('admin.safety.autoRefresh')}</p>
    </>
  );
}
