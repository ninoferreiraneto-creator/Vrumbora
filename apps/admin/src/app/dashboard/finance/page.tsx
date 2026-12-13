import type { ReconciliationReport } from '@vrumbora/contracts';
import { formatDateTime, formatMoney } from '@/lib/format';
import { apiFetch, getLocale, t } from '@/lib/session';
import { FinanceTabs } from './FinanceTabs';

/** Reconciliation: proof that the books balance before anyone is paid. */
export default async function FinancePage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const [r, locale] = await Promise.all([apiFetch<ReconciliationReport>('/v1/admin/finance/reconciliation'), getLocale()]);
  const rows = [
    ['sum', 'sumOfBalancesMinor'],
    ['credits', 'passengerCreditsMinor'],
    ['owed', 'driversOwedMinor'],
    ['owing', 'driversOwingMinor'],
    ['revenue', 'commissionRevenueMinor'],
    ['tax', 'taxPayableMinor'],
  ] as const;
  return (
    <>
      <FinanceTabs current="/dashboard/finance" sp={sp} />
      <p className={r.ok ? 'ok' : 'alert'} role={r.ok ? 'status' : 'alert'}>
        {await t(r.ok ? 'admin.finance.ok' : 'admin.finance.notOk')} <span className="muted small">({formatDateTime(r.generatedAt, locale)})</span>
      </p>
      {r.currencies.length === 0 ? (
        <p className="muted">{await t('admin.noRows')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col"></th>
              {r.currencies.map((c) => (
                <th key={c.currency} scope="col" className="num">{c.currency}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {await Promise.all(
              rows.map(async ([label, key]) => (
                <tr key={key}>
                  <th scope="row">{await t(`admin.finance.${label}`)}</th>
                  {r.currencies.map((c) => (
                    <td key={c.currency} className="num">{formatMoney(c[key], c.currency, c.currencyMinorUnit, locale)}</td>
                  ))}
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}
      <dl className="facts">
        <dt>{await t('admin.finance.pending')}</dt>
        <dd>{r.pendingChanges}</dd>
        <dt>{await t('admin.finance.disputed')}</dt>
        <dd>{r.disputedChanges}</dd>
        <dt>{await t('admin.finance.drift')}</dt>
        <dd>{r.driftedAccountIds.length}</dd>
        <dt>{await t('admin.finance.unbalanced')}</dt>
        <dd>{r.unbalancedJournalIds.length}</dd>
      </dl>
      <p className="muted small">{await t('admin.finance.legalNote')}</p>
    </>
  );
}
