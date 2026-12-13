import { RIDE_STATUSES, type AdminRideListResponse } from '@vrumbora/contracts';
import Link from 'next/link';
import { formatDateTime } from '@/lib/format';
import { apiFetch, getLocale, t } from '@/lib/session';

const money = (minor: number, currency: string, unit: number, locale: string) =>
  new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: unit }).format(minor / 10 ** unit);

/** Rides in the admin's regions, newest first. */
export default async function RidesPage({ searchParams }: { searchParams: Promise<{ status?: string; cursor?: string }> }) {
  const sp = await searchParams;
  const status = RIDE_STATUSES.find((s) => s === sp.status);
  const query = new URLSearchParams({ limit: '50' });
  if (status) query.set('status', status);
  if (sp.cursor) query.set('cursor', sp.cursor);
  const [data, locale] = await Promise.all([apiFetch<AdminRideListResponse>(`/v1/admin/rides?${query.toString()}`), getLocale()]);

  return (
    <>
      <h1>{await t('admin.rides')}</h1>
      <nav className="tabs" aria-label={await t('admin.status')}>
        <Link href="/dashboard/rides" aria-current={!status ? 'page' : undefined}>
          {await t('admin.kyc.all')}
        </Link>
        {await Promise.all(
          RIDE_STATUSES.map(async (s) => (
            <Link key={s} href={`/dashboard/rides?status=${s}`} aria-current={s === status ? 'page' : undefined}>
              {await t(`rideStatus.${s}`)}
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
              <th scope="col">{await t('admin.rideList.requested')}</th>
              <th scope="col">{await t('admin.status')}</th>
              <th scope="col">{await t('admin.prices.category')}</th>
              <th scope="col">{await t('admin.rideList.passenger')}</th>
              <th scope="col">{await t('admin.rideList.driver')}</th>
              <th scope="col" className="num">{await t('admin.rideList.fare')}</th>
              <th scope="col" className="num">{await t('admin.rideList.distance')}</th>
              <th scope="col"><span className="sr-only">{await t('admin.rideList.open')}</span></th>
            </tr>
          </thead>
          <tbody>
            {await Promise.all(
              data.items.map(async (r) => (
                <tr key={r.id}>
                  <td>{formatDateTime(r.requestedAt, locale)}</td>
                  <td><span className={`badge ride-${r.status.toLowerCase()}`}>{await t(`rideStatus.${r.status}`)}</span></td>
                  <td>{r.categoryCode}</td>
                  <td>{r.passengerName ?? '—'}</td>
                  <td>{r.driverName ?? '—'}</td>
                  <td className="num">{money(r.agreedFareMinor ?? r.offerMinor, r.currency, r.currencyMinorUnit, locale)}</td>
                  <td className="num">{(r.distanceM / 1000).toFixed(1)} km</td>
                  <td><Link href={`/dashboard/rides/${r.id}`}>{await t('admin.rideList.open')}</Link></td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}
      {data.nextCursor ? (
        <p>
          <Link href={`/dashboard/rides?${status ? `status=${status}&` : ''}cursor=${encodeURIComponent(data.nextCursor)}`}>
            {await t('admin.kyc.nextPage')} →
          </Link>
        </p>
      ) : null}
    </>
  );
}
