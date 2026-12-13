import type { AdminRideDetail } from '@vrumbora/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatDateTime, localized } from '@/lib/format';
import { AdminApiError, apiFetch, getAdmin, getLocale, t } from '@/lib/session';
import { cancelRide } from '../actions';

const ACTIVE = ['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS'];

export default async function RideDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const [{ id }, sp, locale, admin] = await Promise.all([params, searchParams, getLocale(), getAdmin()]);
  let d: AdminRideDetail;
  try {
    d = await apiFetch<AdminRideDetail>(`/v1/admin/rides/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e instanceof AdminApiError && [403, 404, 422].includes(e.status)) notFound();
    throw e;
  }
  const r = d.ride;
  const money = (minor: number | null) =>
    minor === null
      ? '—'
      : new Intl.NumberFormat(locale, { style: 'currency', currency: r.currency, maximumFractionDigits: r.currencyMinorUnit }).format(
          minor / 10 ** r.currencyMinorUnit,
        );
  const canCancel = ['SUPER_ADMIN', 'OPS_MANAGER', 'SUPPORT_AGENT'].includes(admin?.role ?? '') && ACTIVE.includes(r.status);

  return (
    <>
      <p><Link href="/dashboard/rides">← {await t('admin.rideList.back')}</Link></p>
      <h1>
        {localized(r.categoryName, locale)} · <span className="badge">{await t(`rideStatus.${r.status}`)}</span>
      </h1>
      {sp.error ? <p className="error" role="alert">{await t(`errors.${sp.error}`)}</p> : null}
      {sp.ok ? <p className="ok" role="status">{await t('admin.kyc.done')}</p> : null}

      <dl className="facts">
        <dt>{await t('admin.rideList.requested')}</dt>
        <dd>{formatDateTime(r.requestedAt, locale)}</dd>
        <dt>{await t('admin.rideList.passenger')}</dt>
        <dd>{d.passengerName ?? '—'}</dd>
        <dt>{await t('admin.rideList.driver')}</dt>
        <dd>
          {r.driver ? `${r.driver.firstName ?? '—'}${r.driver.vehicle ? ` · ${r.driver.vehicle.plateNumber}` : ''}` : '—'}
          {d.driverProfileId ? <> · <Link href={`/dashboard/drivers/${d.driverProfileId}`}>{await t('admin.kyc.open')}</Link></> : null}
        </dd>
        <dt>{await t('passenger.pickup')}</dt>
        <dd>{r.pickup.address ?? `${r.pickup.lat.toFixed(5)}, ${r.pickup.lng.toFixed(5)}`}</dd>
        <dt>{await t('passenger.destination')}</dt>
        <dd>{r.dropoff.address ?? `${r.dropoff.lat.toFixed(5)}, ${r.dropoff.lng.toFixed(5)}`}</dd>
        <dt>{await t('admin.rideList.distance')}</dt>
        <dd>
          {(r.distanceM / 1000).toFixed(1)} km{r.actualDistanceM !== null ? ` (${(r.actualDistanceM / 1000).toFixed(1)} km)` : ''}
        </dd>
        <dt>{await t('admin.rideList.fare')}</dt>
        <dd>
          {money(r.agreedFareMinor ?? r.offerMinor)}{' '}
          <span className="muted small">
            ({money(r.minimumFloorMinor)} – {money(r.maximumOfferMinor)}, {await t('admin.prices.suggested')} {money(r.suggestedMinor)} ·{' '}
            {await t('admin.rideList.pricingVersion', { version: d.pricingRuleVersion })})
          </span>
        </dd>
        {r.cancellationReason ? (
          <>
            <dt>{await t('rideStatus.CANCELLED')}</dt>
            <dd>{r.cancelledBy} · {r.cancellationReason}</dd>
          </>
        ) : null}
      </dl>

      <h2>{await t('admin.rideList.timeline')}</h2>
      <table>
        <tbody>
          {await Promise.all(
            d.history.map(async (h, i) => (
              <tr key={i}>
                <td>{formatDateTime(h.createdAt, locale)}</td>
                <td>{await t(`rideStatus.${h.toStatus}`)}</td>
                <td className="muted">{h.actorType}</td>
                <td className="muted small">{typeof h.metadata.reason === 'string' ? h.metadata.reason : ''}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>

      <h2>{await t('admin.rideList.negotiation')}</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">{await t('admin.rideList.requested')}</th>
            <th scope="col">{await t('admin.rideList.offerBy')}</th>
            <th scope="col" className="num">{await t('admin.rideList.fare')}</th>
            <th scope="col">{await t('admin.rideList.response')}</th>
          </tr>
        </thead>
        <tbody>
          {await Promise.all(
            d.offers.map(async (o, i) => (
              <tr key={i}>
                <td>{formatDateTime(o.createdAt, locale)}</td>
                <td>
                  {o.driverName ?? (await t('admin.rideList.passenger'))} · {await t(`admin.rideList.offerKind.${o.kind}`)}
                </td>
                <td className="num">{money(o.amountMinor)}</td>
                <td>{await t(`admin.rideList.offerStatus.${o.status}`)}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>

      <h2>{await t('admin.rideList.dispatch')}</h2>
      {d.attempts.length === 0 ? (
        <p className="muted">{await t('admin.noRows')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{await t('admin.rideList.driver')}</th>
              <th scope="col" className="num">{await t('admin.rideList.ring')}</th>
              <th scope="col" className="num">{await t('admin.rideList.distance')}</th>
              <th scope="col">{await t('admin.rideList.requested')}</th>
              <th scope="col">{await t('admin.rideList.response')}</th>
            </tr>
          </thead>
          <tbody>
            {await Promise.all(
              d.attempts.map(async (a) => (
                <tr key={a.driverProfileId}>
                  <td>{a.driverName ?? '—'}</td>
                  <td className="num">
                    {a.phase === 'PRIORITY_FAVORITES' ? `★ ${await t('admin.rideList.priority')}` : `${a.ring + 1} (${(a.radiusM / 1000).toFixed(1)} km)`}
                  </td>
                  <td className="num">{(a.distanceM / 1000).toFixed(2)} km</td>
                  <td>{formatDateTime(a.notifiedAt, locale)}</td>
                  <td>{a.response ? await t(`admin.rideList.responses.${a.response}`) : await t('admin.rideList.pending')}</td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}

      {canCancel ? (
        <>
          <h2>{await t('admin.rideList.cancel')}</h2>
          <form action={cancelRide.bind(null, r.id)} className="inline-form">
            <input name="reason" required minLength={3} maxLength={300} placeholder={await t('admin.rideList.cancelReason')} aria-label={await t('admin.rideList.cancelReason')} />
            <button type="submit" className="danger">{await t('admin.rideList.cancel')}</button>
          </form>
        </>
      ) : null}
    </>
  );
}
