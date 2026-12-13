import type { CityDto, ReportSummary } from '@vrumbora/contracts';
import { formatMoney, localized, localDay } from '@/lib/format';
import { AdminApiError, apiFetch, getLocale, t } from '@/lib/session';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Operational report for a period: what institutions and managers usually ask for. */
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; cityId?: string }>;
}) {
  const sp = await searchParams;
  const today = localDay();
  const monthAgo = localDay(-29);
  const from = sp.from && DATE.test(sp.from) ? sp.from : monthAgo;
  const to = sp.to && DATE.test(sp.to) ? sp.to : today;
  const cityId = sp.cityId && UUID.test(sp.cityId) ? sp.cityId : '';
  const q = new URLSearchParams({ from, to, ...(cityId ? { cityId } : {}) });
  const [locale, cities] = await Promise.all([
    getLocale(),
    apiFetch<CityDto[]>('/v1/admin/cities'),
  ]);
  let r: ReportSummary | null = null;
  let error: string | null = null;
  try {
    r = await apiFetch<ReportSummary>(`/v1/admin/reports/summary?${q.toString()}`);
  } catch (e) {
    if (!(e instanceof AdminApiError)) throw e;
    error = e.problem?.code ?? 'INTERNAL_ERROR';
  }
  const n = (x: number) => x.toLocaleString(locale);
  const [GROSS, COMMISSION, PROMO, CREDITS, AVG] = await Promise.all(
    ['gross', 'commission', 'promoCost', 'creditsUsed', 'avgFare'].map((k) =>
      t(`admin.reports.${k}`),
    ),
  );
  const pct = (x: number) => `${(x * 100).toLocaleString(locale, { maximumFractionDigits: 1 })} %`;

  return (
    <>
      <h1>{await t('admin.reports.title')}</h1>
      <form className="inline-form" method="get">
        <label>
          {await t('admin.reports.from')}{' '}
          <input type="date" name="from" defaultValue={from} required />
        </label>
        <label>
          {await t('admin.reports.to')} <input type="date" name="to" defaultValue={to} required />
        </label>
        <label>
          {await t('admin.reports.city')}{' '}
          <select name="cityId" defaultValue={cityId}>
            <option value="">{await t('admin.reports.allCities')}</option>
            {cities.map((c) => (
              <option key={c.id} value={c.id}>
                {localized(c.name, locale)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit">{await t('admin.reports.show')}</button>
        <a
          className="button secondary"
          href={`/dashboard/reports/rides.csv?${q.toString()}`}
          download
        >
          {await t('admin.reports.csv')}
        </a>
      </form>
      <p className="muted small">
        {await t('admin.reports.utcNote', { timezone: r?.timezone ?? 'UTC' })}
      </p>
      {error ? (
        <p className="error" role="alert">
          {await t(`errors.${error}`)}
        </p>
      ) : null}

      {r ? (
        <>
          <div className="kpis">
            <Kpi label={await t('admin.reports.requested')} value={n(r.rides.requested)} />
            <Kpi label={await t('admin.reports.completed')} value={n(r.rides.completed)} />
            <Kpi
              label={await t('admin.reports.completionRate')}
              value={pct(r.rides.completionRate)}
            />
            <Kpi label={await t('admin.reports.activeDrivers')} value={n(r.people.activeDrivers)} />
            <Kpi
              label={await t('admin.reports.activePassengers')}
              value={n(r.people.activePassengers)}
            />
            <Kpi label={await t('admin.reports.sos')} value={n(r.safety.sos)} />
          </div>

          <div className="report-grid">
            <section className="panel">
              <h2>{await t('admin.reports.rides')}</h2>
              <dl className="facts">
                <dt>{await t('admin.reports.cancelledPassenger')}</dt>
                <dd>{n(r.rides.cancelledByPassenger)}</dd>
                <dt>{await t('admin.reports.cancelledDriver')}</dt>
                <dd>{n(r.rides.cancelledByDriver)}</dd>
                <dt>{await t('admin.reports.noDrivers')}</dt>
                <dd>{n(r.rides.noDriversFound)}</dd>
                <dt>{await t('admin.reports.avgDistance')}</dt>
                <dd>
                  {r.rides.averageDistanceKm === null
                    ? '—'
                    : `${r.rides.averageDistanceKm.toLocaleString(locale, { maximumFractionDigits: 1 })} km`}
                </dd>
                <dt>{await t('admin.reports.avgWait')}</dt>
                <dd>
                  {r.rides.averagePickupWaitS === null
                    ? '—'
                    : `${Math.round(r.rides.averagePickupWaitS / 60)} min`}
                </dd>
                <dt>{await t('admin.reports.viaTrusted')}</dt>
                <dd>{n(r.rides.viaTrustedDriver)}</dd>
                <dt>{await t('admin.reports.viaNegotiation')}</dt>
                <dd>{n(r.rides.viaNegotiation)}</dd>
              </dl>
            </section>
            <section className="panel">
              <h2>{await t('admin.reports.money')}</h2>
              {r.money.length === 0 ? <p className="muted">{await t('admin.noRows')}</p> : null}
              {r.money.map((m) => {
                const f = (x: number) => formatMoney(x, m.currency, m.currencyMinorUnit, locale);
                return (
                  <dl className="facts" key={m.currency}>
                    <dt>{m.currency}</dt>
                    <dd />
                    <dt>{GROSS}</dt>
                    <dd>{f(m.grossFareMinor)}</dd>
                    <dt>{COMMISSION}</dt>
                    <dd>{f(m.commissionMinor)}</dd>
                    <dt>{PROMO}</dt>
                    <dd>{f(m.promoCostMinor)}</dd>
                    <dt>{CREDITS}</dt>
                    <dd>{f(m.creditsUsedMinor)}</dd>
                    <dt>{AVG}</dt>
                    <dd>{f(m.averageFareMinor)}</dd>
                  </dl>
                );
              })}
            </section>
            <section className="panel">
              <h2>{await t('admin.reports.people')}</h2>
              <dl className="facts">
                <dt>{await t('admin.reports.newPassengers')}</dt>
                <dd>{n(r.people.newPassengers)}</dd>
                <dt>{await t('admin.reports.driversApproved')}</dt>
                <dd>{n(r.people.driversApproved)}</dd>
              </dl>
            </section>
            <section className="panel">
              <h2>
                {await t('admin.reports.safety')} · {await t('admin.reports.support')}
              </h2>
              <dl className="facts">
                <dt>{await t('admin.reports.reports')}</dt>
                <dd>{n(r.safety.reports)}</dd>
                <dt>{await t('admin.reports.pinLocks')}</dt>
                <dd>{n(r.safety.pinLocks)}</dd>
                <dt>{await t('admin.reports.rating')}</dt>
                <dd>
                  {r.safety.averageDriverRating === null
                    ? '—'
                    : `${r.safety.averageDriverRating.toLocaleString(locale, { maximumFractionDigits: 2 })} ★`}
                </dd>
                <dt>{await t('admin.reports.opened')}</dt>
                <dd>{n(r.support.opened)}</dd>
                <dt>{await t('admin.reports.resolved')}</dt>
                <dd>{n(r.support.resolved)}</dd>
              </dl>
            </section>
          </div>

          <h2>{await t('admin.reports.daily')}</h2>
          <table>
            <thead>
              <tr>
                <th scope="col">{await t('admin.reports.date')}</th>
                <th scope="col" className="num">
                  {await t('admin.reports.requested')}
                </th>
                <th scope="col" className="num">
                  {await t('admin.reports.completed')}
                </th>
                <th scope="col" className="num">
                  {await t('admin.reports.cancelled')}
                </th>
                <th scope="col" className="num">
                  {await t('admin.reports.noDrivers')}
                </th>
                <th scope="col">
                  <span className="sr-only">{await t('admin.reports.completed')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const peak = Math.max(1, ...r.days.map((d) => d.requested));
                return r.days.map((d) => (
                  <tr key={d.date}>
                    <td>
                      {new Intl.DateTimeFormat(locale, {
                        dateStyle: 'medium',
                        timeZone: 'UTC',
                      }).format(new Date(`${d.date}T00:00:00Z`))}
                    </td>
                    <td className="num">{n(d.requested)}</td>
                    <td className="num">{n(d.completed)}</td>
                    <td className="num">{n(d.cancelled)}</td>
                    <td className="num">{n(d.noDrivers)}</td>
                    <td style={{ width: '30%' }} aria-hidden="true">
                      <div className="bar">
                        <span style={{ width: `${(d.completed / peak) * 100}%` }} />
                      </div>
                    </td>
                  </tr>
                ));
              })()}
            </tbody>
          </table>
        </>
      ) : null}
    </>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="kpi">
      <span className={value.length > 9 ? 'kpi-value long' : 'kpi-value'}>{value}</span>
      <span className="muted small">{label}</span>
    </div>
  );
}
