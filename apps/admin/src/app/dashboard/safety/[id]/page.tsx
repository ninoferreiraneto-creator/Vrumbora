import type { AdminIncidentDetail } from '@vrumbora/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AutoRefresh } from '@/components/AutoRefresh';
import { formatDateTime, localized } from '@/lib/format';
import { AdminApiError, apiFetch, getAdmin, getLocale, t } from '@/lib/session';
import { incidentAction } from '../actions';

const mapUrl = (p: { lat: number; lng: number }) => `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=17/${p.lat}/${p.lng}`;

export default async function IncidentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const [{ id }, sp, locale, admin] = await Promise.all([params, searchParams, getLocale(), getAdmin()]);
  let d: AdminIncidentDetail;
  try {
    d = await apiFetch<AdminIncidentDetail>(`/v1/admin/safety/incidents/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e instanceof AdminApiError && [403, 404, 422].includes(e.status)) notFound();
    throw e;
  }
  const canAct = ['SUPER_ADMIN', 'OPS_MANAGER', 'SUPPORT_AGENT'].includes(admin?.role ?? '');
  const act = incidentAction.bind(null, d.id);
  const closed = d.status === 'RESOLVED';

  return (
    <>
      {!closed ? <AutoRefresh seconds={10} /> : null}
      <p><Link href="/dashboard/safety">← {await t('admin.safety.title')}</Link></p>
      <h1>
        {await t(`admin.safety.type.${d.type}`)} ·{' '}
        <span className={`badge sev-${d.severity.toLowerCase()}`}>{await t(`admin.safety.severity.${d.severity}`)}</span>{' '}
        <span className={`badge inc-${d.status.toLowerCase()}`}>{await t(`admin.safety.status.${d.status}`)}</span>
      </h1>
      {sp.error ? <p className="error" role="alert">{await t(`errors.${sp.error}`)}</p> : null}
      {sp.ok ? <p className="ok" role="status">{await t('admin.kyc.done')}</p> : null}

      <dl className="facts">
        <dt>{await t('admin.safety.raised')}</dt>
        <dd>{formatDateTime(d.createdAt, locale)}</dd>
        <dt>{await t('admin.safety.reporter')}</dt>
        <dd>
          {d.reporterName} ({await t(`admin.safety.roles.${d.reporterRole}`)}) · <a href={`tel:${d.reporterPhone}`}>{d.reporterPhone}</a>
        </dd>
        <dt>{await t('admin.safety.city')}</dt>
        <dd>{d.cityName ? localized(d.cityName, locale) : '—'}</dd>
        <dt>{await t('admin.safety.where')}</dt>
        <dd>
          {d.location ? (
            <>
              {d.location.lat.toFixed(5)}, {d.location.lng.toFixed(5)} ·{' '}
              <a href={mapUrl(d.location)} target="_blank" rel="noreferrer">{await t('admin.safety.openMap')}</a>
            </>
          ) : '—'}
        </dd>
        {d.type === 'SOS' ? (
          <>
            <dt>{await t('admin.safety.contacts')}</dt>
            <dd>{d.contactsNotified}</dd>
          </>
        ) : null}
        {d.description ? (
          <>
            <dt>{await t('admin.safety.description')}</dt>
            <dd>{d.description}</dd>
          </>
        ) : null}
      </dl>

      {d.ride ? (
        <>
          <h2>{await t('admin.safety.ride')}</h2>
          <dl className="facts">
            <dt>{await t('admin.status')}</dt>
            <dd>
              <span className={`badge ride-${d.ride.status.toLowerCase()}`}>{await t(`rideStatus.${d.ride.status}`)}</span> ·{' '}
              <Link href={`/dashboard/rides/${d.ride.id}`}>{await t('admin.rideList.open')}</Link>
            </dd>
            <dt>{await t('admin.rideList.passenger')}</dt>
            <dd>{d.ride.passengerName ?? '—'} · <a href={`tel:${d.ride.passengerPhone}`}>{d.ride.passengerPhone}</a></dd>
            <dt>{await t('admin.rideList.driver')}</dt>
            <dd>
              {d.ride.driverName ?? '—'}
              {d.ride.driverPhone ? <> · <a href={`tel:${d.ride.driverPhone}`}>{d.ride.driverPhone}</a></> : null}
              {d.ride.vehicle ? ` · ${d.ride.vehicle}` : ''}
            </dd>
            <dt>{await t('passenger.pickup')}</dt>
            <dd>{d.ride.pickupAddress ?? '—'}</dd>
            <dt>{await t('passenger.destination')}</dt>
            <dd>{d.ride.dropoffAddress ?? '—'}</dd>
            <dt>{await t('admin.safety.driverNow')}</dt>
            <dd>
              {d.ride.driverLocation ? (
                <>
                  {formatDateTime(d.ride.driverLocation.at, locale)} ·{' '}
                  <a href={mapUrl(d.ride.driverLocation)} target="_blank" rel="noreferrer">{await t('admin.safety.openMap')}</a>
                </>
              ) : '—'}
            </dd>
          </dl>
        </>
      ) : null}

      {canAct ? (
        <form action={act} className="incident-actions">
          <label>
            {await t('admin.safety.note')}
            <textarea name="note" rows={3} maxLength={2000} />
          </label>
          <div className="inline-form">
            {d.status === 'OPEN' ? <button type="submit" name="action" value="ACKNOWLEDGE">{await t('admin.safety.acknowledge')}</button> : null}
            {!closed && d.status !== 'ESCALATED' ? (
              <button type="submit" name="action" value="ESCALATE" className="secondary-inline">{await t('admin.safety.escalate')}</button>
            ) : null}
            {!closed ? <button type="submit" name="action" value="RESOLVE" className="danger">{await t('admin.safety.resolve')}</button> : null}
            <button type="submit" name="action" value="NOTE" className="secondary-inline">{await t('admin.safety.addNote')}</button>
          </div>
        </form>
      ) : null}

      <h2>{await t('admin.safety.timeline')}</h2>
      <table>
        <tbody>
          {await Promise.all(
            d.timeline.map(async (e, i) => (
              <tr key={`${e.at}-${i}`}>
                <td>{formatDateTime(e.at, locale)}</td>
                <td>
                  {await t(`admin.safety.action.${e.action}`)}
                  {e.adminName ? <span className="muted small"> {await t('admin.safety.by', { name: e.adminName })}</span> : null}
                </td>
                <td>{e.action === 'CONTACTS_NOTIFIED' ? e.note : e.note ?? ''}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>
    </>
  );
}
