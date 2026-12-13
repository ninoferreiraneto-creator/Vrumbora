import type {
  AdminIncidentListResponse,
  AdminTicketListResponse,
  ReportSummary,
} from '@vrumbora/contracts';
import Link from 'next/link';
import { AutoRefresh } from '@/components/AutoRefresh';
import { formatMoney, localDay } from '@/lib/format';
import { AdminApiError, apiFetch, getAdmin, getLocale, t } from '@/lib/session';

/** Reads that the admin's role may not be allowed: a 403 just hides that block. */
async function maybe<T>(path: string): Promise<T | null> {
  try {
    return await apiFetch<T>(path);
  } catch (e) {
    if (e instanceof AdminApiError && (e.status === 403 || e.status === 404)) return null;
    throw e;
  }
}

/** The first screen: what is happening today, and what is waiting for the team. */
export default async function Overview() {
  const admin = (await getAdmin())!;
  const locale = await getLocale();
  const today = localDay();
  const weekAgo = localDay(-6);
  const [day, week, support, safety] = await Promise.all([
    maybe<ReportSummary>(`/v1/admin/reports/summary?from=${today}&to=${today}`),
    maybe<ReportSummary>(`/v1/admin/reports/summary?from=${weekAgo}&to=${today}`),
    maybe<AdminTicketListResponse>('/v1/admin/support/tickets?status=OPEN'),
    maybe<AdminIncidentListResponse>('/v1/admin/safety/incidents?status=ACTIVE&limit=1'),
  ]);
  const n = (x: number) => x.toLocaleString(locale);
  const scope =
    admin.role === 'SUPER_ADMIN'
      ? await t('admin.allRegions')
      : `${admin.scopeCountryIds.length} ${await t('admin.countries')}, ${admin.scopeCityIds.length || '∞'} ${await t('admin.cities')}`;
  const money = (r: ReportSummary) =>
    r.money
      .map((m) => formatMoney(m.grossFareMinor, m.currency, m.currencyMinorUnit, locale))
      .join(' + ') || '—';

  return (
    <>
      <AutoRefresh seconds={60} />
      <h1>{await t('admin.overview')}</h1>
      <p className="muted small">
        {admin.displayName} · <code>{admin.role}</code> · {scope}
      </p>

      {safety && safety.openSos > 0 ? (
        <p className="alert" role="alert">
          <Link href="/dashboard/safety" style={{ color: '#fff' }}>
            {await t('admin.safety.openSos', { count: safety.openSos })}
          </Link>
        </p>
      ) : null}

      {day ? (
        <>
          <h2>{await t('admin.home.today')}</h2>
          <div className="kpis">
            <Kpi label={await t('admin.reports.requested')} value={n(day.rides.requested)} />
            <Kpi label={await t('admin.reports.completed')} value={n(day.rides.completed)} />
            <Kpi
              label={await t('admin.reports.activeDrivers')}
              value={n(day.people.activeDrivers)}
            />
            <Kpi label={await t('admin.reports.gross')} value={money(day)} />
          </div>
        </>
      ) : null}
      {week ? (
        <>
          <h2>{await t('admin.home.week')}</h2>
          <div className="kpis">
            <Kpi label={await t('admin.reports.completed')} value={n(week.rides.completed)} />
            <Kpi
              label={await t('admin.reports.completionRate')}
              value={`${(week.rides.completionRate * 100).toLocaleString(locale, { maximumFractionDigits: 1 })} %`}
            />
            <Kpi
              label={await t('admin.reports.newPassengers')}
              value={n(week.people.newPassengers)}
            />
            <Kpi
              label={await t('admin.reports.rating')}
              value={
                week.safety.averageDriverRating === null
                  ? '—'
                  : `${week.safety.averageDriverRating.toLocaleString(locale, { maximumFractionDigits: 2 })} ★`
              }
            />
          </div>
          <p>
            <Link href="/dashboard/reports">{await t('admin.home.fullReport')} →</Link>
          </p>
        </>
      ) : null}

      <h2>{await t('admin.home.waiting')}</h2>
      <ul className="waiting">
        {safety ? (
          <li>
            <Link href="/dashboard/safety">{await t('admin.safety.title')}</Link>:{' '}
            {safety.openSos > 0
              ? await t('admin.safety.openSos', { count: safety.openSos })
              : await t('admin.safety.noOpenSos')}
          </li>
        ) : null}
        {support ? (
          <li>
            <Link href="/dashboard/support">{await t('admin.support.title')}</Link>:{' '}
            {support.openCount > 0
              ? await t('admin.support.openCount', { count: support.openCount })
              : await t('admin.support.none')}
          </li>
        ) : null}
        <li>
          <Link href="/dashboard/drivers">{await t('admin.drivers')}</Link>
        </li>
      </ul>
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
