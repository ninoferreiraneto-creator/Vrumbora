import type { AdminTicketListResponse } from '@vrumbora/contracts';
import Link from 'next/link';
import { AutoRefresh } from '@/components/AutoRefresh';
import { formatDateTime } from '@/lib/format';
import { apiFetch, getLocale, t } from '@/lib/session';

const FILTERS = ['ACTIVE', 'OPEN', 'ANSWERED', 'RESOLVED', 'ALL'] as const;

/** The support queue: people waiting for us first, oldest first. */
export default async function SupportPage({ searchParams }: { searchParams: Promise<{ status?: string; page?: string }> }) {
  const sp = await searchParams;
  const status = FILTERS.find((s) => s === sp.status) ?? 'ACTIVE';
  const page = Math.max(1, Number.parseInt(sp.page ?? '1', 10) || 1);
  const [data, locale] = await Promise.all([
    apiFetch<AdminTicketListResponse>(`/v1/admin/support/tickets?status=${status}&page=${page}`),
    getLocale(),
  ]);
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <>
      <AutoRefresh seconds={30} />
      <h1>{await t('admin.support.title')}</h1>
      {data.openCount > 0 ? (
        <p className="alert" role="status">{await t('admin.support.openCount', { count: data.openCount })}</p>
      ) : (
        <p className="ok">{await t('admin.support.none')}</p>
      )}
      <nav className="tabs" aria-label={await t('admin.status')}>
        {await Promise.all(
          FILTERS.map(async (s) => (
            <Link key={s} href={`/dashboard/support?status=${s}`} aria-current={s === status ? 'page' : undefined}>
              {await t(`admin.support.filter.${s}`)}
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
              <th scope="col">{await t('admin.support.lastMessage')}</th>
              <th scope="col">{await t('admin.support.topic')}</th>
              <th scope="col">{await t('admin.support.customer')}</th>
              <th scope="col">{await t('admin.support.assigned')}</th>
              <th scope="col"><span className="sr-only">{await t('admin.rideList.open')}</span></th>
            </tr>
          </thead>
          <tbody>
            {await Promise.all(
              data.items.map(async (i) => (
                <tr key={i.id} className={i.status === 'OPEN' ? 'row-alert' : undefined}>
                  <td>{formatDateTime(i.lastMessageAt, locale)}</td>
                  <td>
                    <strong>{i.subject}</strong>
                    <br />
                    <span className="muted small">{await t(`support.categories.${i.category}`)}</span>{' '}
                    <span className={`badge tk-${i.status.toLowerCase()}`}>{await t(`support.status.${i.status}`)}</span>
                  </td>
                  <td>
                    {i.userName} <span className="muted small">({await t(`admin.safety.roles.${i.role}`)})</span>
                  </td>
                  <td>{i.assignedTo ?? '—'}</td>
                  <td><Link href={`/dashboard/support/${i.id}`}>{await t('admin.rideList.open')}</Link></td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}
      {pages > 1 ? (
        <p>
          {page > 1 ? <Link href={`/dashboard/support?status=${status}&page=${page - 1}`}>← </Link> : null}
          {page} / {pages}
          {page < pages ? <Link href={`/dashboard/support?status=${status}&page=${page + 1}`}> →</Link> : null}
        </p>
      ) : null}
    </>
  );
}
