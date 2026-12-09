import type { AdminDriverListResponse } from '@vrumbora/contracts';
import Link from 'next/link';
import { formatDateTime, localized } from '@/lib/format';
import { apiFetch, getLocale, t } from '@/lib/session';

const STATUSES = ['PENDING_REVIEW', 'CHANGES_REQUESTED', 'DRAFT', 'APPROVED', 'SUSPENDED', 'REJECTED'] as const;

/** Verification queue: oldest submissions first, filtered by status, scoped by the API. */
export default async function DriversPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; cursor?: string }>;
}) {
  const sp = await searchParams;
  const status = sp.status === 'ALL' ? undefined : (STATUSES.find((s) => s === sp.status) ?? 'PENDING_REVIEW');
  const query = new URLSearchParams({ limit: '25' });
  if (status) query.set('status', status);
  if (sp.cursor) query.set('cursor', sp.cursor);
  const [data, locale] = await Promise.all([
    apiFetch<AdminDriverListResponse>(`/v1/admin/drivers?${query.toString()}`),
    getLocale(),
  ]);

  const tabs = [...STATUSES.map((s) => ({ key: s, label: s.replace('_', ' ') })), { key: 'ALL', label: await t('admin.kyc.all') }];
  const current = status ?? 'ALL';

  return (
    <>
      <h1>{await t('admin.drivers')}</h1>
      <nav className="tabs" aria-label={await t('admin.status')}>
        {tabs.map((tab) => (
          <Link key={tab.key} href={`/dashboard/drivers?status=${tab.key}`} aria-current={tab.key === current ? 'page' : undefined}>
            {tab.label}
          </Link>
        ))}
      </nav>
      {data.items.length === 0 ? (
        <p className="muted">{await t('admin.noRows')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{await t('admin.kyc.applicant')}</th>
              <th scope="col">{await t('admin.kyc.phone')}</th>
              <th scope="col">{await t('admin.kyc.city')}</th>
              <th scope="col">{await t('admin.status')}</th>
              <th scope="col">{await t('admin.kyc.submitted')}</th>
              <th scope="col"><span className="sr-only">{await t('admin.kyc.open')}</span></th>
            </tr>
          </thead>
          <tbody>
            {await Promise.all(
              data.items.map(async (d) => (
                <tr key={d.id}>
                  <td>{d.fullName ?? '—'}</td>
                  <td><code>{d.phoneE164}</code></td>
                  <td>{localized(d.cityName, locale)}</td>
                  <td><span className={`badge ${d.status.toLowerCase()}`}>{d.status}</span></td>
                  <td>{formatDateTime(d.submittedAt, locale)}</td>
                  <td><Link href={`/dashboard/drivers/${d.id}`}>{await t('admin.kyc.open')}</Link></td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}
      {data.nextCursor ? (
        <p>
          <Link href={`/dashboard/drivers?status=${current}&cursor=${encodeURIComponent(data.nextCursor)}`}>
            {await t('admin.kyc.nextPage')} →
          </Link>
        </p>
      ) : null}
    </>
  );
}
