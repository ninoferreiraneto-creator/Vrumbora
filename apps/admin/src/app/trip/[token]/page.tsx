import type { PublicTripDto } from '@vrumbora/contracts';
import type { Metadata } from 'next';
import { AutoRefresh } from '@/components/AutoRefresh';
import { displayTimeZone } from '@/lib/format';
import { API_URL, getLocale, t } from '@/lib/session';

export const metadata: Metadata = { title: 'VRUMBORA', robots: { index: false, follow: false } };

const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const ACTIVE = ['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS'];

async function load(token: string): Promise<PublicTripDto | null> {
  if (!TOKEN.test(token)) return null;
  const res = await fetch(`${API_URL}/v1/public/trips/${token}`, { cache: 'no-store' });
  return res.ok ? ((await res.json()) as PublicTripDto) : null;
}

/** Map around the driver (or the route) from OpenStreetMap: no API key, no tracking cookies. */
function mapSrc(trip: PublicTripDto): string {
  const focus = trip.driver?.location ?? (trip.status === 'IN_PROGRESS' ? trip.dropoff : trip.pickup);
  const d = 0.01;
  const bbox = [focus.lng - d, focus.lat - d, focus.lng + d, focus.lat + d].join(',');
  return `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${focus.lat},${focus.lng}`;
}

/**
 * The page behind a shared trip link: no login, no phone numbers. It refreshes itself while
 * the trip is on, and the API stops answering 30 minutes after the trip ends.
 */
export default async function PublicTripPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [trip, locale] = await Promise.all([load(token), getLocale()]);
  if (!trip) {
    return (
      <main className="trip-page">
        <h1>{await t('trip.gone')}</h1>
        <p className="muted">{await t('trip.goneHint')}</p>
      </main>
    );
  }
  const live = ACTIVE.includes(trip.status);
  const time = (iso: string) => new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone: displayTimeZone() }).format(new Date(iso));
  return (
    <main className="trip-page">
      {live ? <AutoRefresh seconds={10} /> : null}
      <p className="brand">VRUMBORA</p>
      <h1>
        {await t('trip.title')}
        {trip.passengerFirstName ? ` · ${trip.passengerFirstName}` : ''}
      </h1>
      {trip.sosActive ? <p className="alert" role="alert">{await t('trip.sos')}</p> : null}
      <p>
        <span className={`badge ride-${trip.status.toLowerCase()}`}>{await t(`rideStatus.${trip.status}`)}</span>
      </p>
      {live ? (
        <iframe className="trip-map" title={await t('trip.title')} src={mapSrc(trip)} loading="lazy" referrerPolicy="no-referrer" />
      ) : (
        <p className="muted">{await t('trip.ended')}</p>
      )}
      <dl className="facts">
        {trip.driver ? (
          <>
            <dt>{await t('trip.driver')}</dt>
            <dd>{trip.driver.firstName ?? '—'}</dd>
            {trip.driver.vehicle ? (
              <>
                <dt>{await t('trip.vehicle')}</dt>
                <dd>
                  {trip.driver.vehicle.make} {trip.driver.vehicle.model} · <strong>{trip.driver.vehicle.plateNumber}</strong>
                </dd>
              </>
            ) : null}
          </>
        ) : null}
        <dt>{await t('trip.from')}</dt>
        <dd>{trip.pickup.address ?? `${trip.pickup.lat.toFixed(4)}, ${trip.pickup.lng.toFixed(4)}`}</dd>
        <dt>{await t('trip.to')}</dt>
        <dd>{trip.dropoff.address ?? `${trip.dropoff.lat.toFixed(4)}, ${trip.dropoff.lng.toFixed(4)}`}</dd>
      </dl>
      {live ? (
        <p className="muted small">
          {trip.driver?.location ? await t('trip.updated', { time: time(trip.driver.location.at) }) : await t('trip.noPosition')} ·{' '}
          {await t('trip.refresh')}
        </p>
      ) : null}
    </main>
  );
}
