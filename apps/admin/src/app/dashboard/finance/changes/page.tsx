import { CHANGE_STATUSES, type AdminChangesResponse } from '@vrumbora/contracts';
import Link from 'next/link';
import { formatDateTime, formatMoney } from '@/lib/format';
import { apiFetch, getLocale, t } from '@/lib/session';
import { resolveChange } from '../actions';
import { FinanceTabs } from '../FinanceTabs';

/** Change sent as credits: disputed and unanswered ones need a person's decision (with a note). */
export default async function ChangesPage({ searchParams }: { searchParams: Promise<{ status?: string; page?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const status = CHANGE_STATUSES.find((s) => s === sp.status);
  const query = new URLSearchParams({ page: String(Math.max(1, Number(sp.page) || 1)) });
  if (status) query.set('status', status);
  const [data, locale] = await Promise.all([apiFetch<AdminChangesResponse>(`/v1/admin/finance/changes?${query.toString()}`), getLocale()]);

  return (
    <>
      <FinanceTabs current="/dashboard/finance/changes" sp={sp} />
      <nav className="tabs" aria-label={await t('admin.finance.status')}>
        <Link href="/dashboard/finance/changes" aria-current={!status ? 'page' : undefined}>{await t('admin.safety.filter.ALL')}</Link>
        {await Promise.all(
          CHANGE_STATUSES.map(async (s) => (
            <Link key={s} href={`/dashboard/finance/changes?status=${s}`} aria-current={s === status ? 'page' : undefined}>
              {await t(`wallet.status.${s}`)}
            </Link>
          )),
        )}
      </nav>
      {data.items.length === 0 ? (
        <p className="muted">{await t('admin.finance.noChanges')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{await t('admin.finance.when')}</th>
              <th scope="col">{await t('admin.finance.driver')} → {await t('admin.finance.passenger')}</th>
              <th scope="col" className="num">{await t('admin.finance.fare')}</th>
              <th scope="col" className="num">{await t('admin.finance.received')}</th>
              <th scope="col" className="num">{await t('admin.finance.change')}</th>
              <th scope="col">{await t('admin.finance.status')}</th>
            </tr>
          </thead>
          <tbody>
            {await Promise.all(
              data.items.map(async (c) => {
                const m = (n: number) => formatMoney(n, c.currency, c.currencyMinorUnit, locale);
                const open = c.status === 'DISPUTED' || c.status === 'EXPIRED';
                return (
                  <tr key={c.id} className={c.status === 'DISPUTED' ? 'row-alert' : undefined}>
                    <td>
                      {formatDateTime(c.proposedAt, locale)}
                      <br />
                      <Link className="small" href={`/dashboard/rides/${c.rideId}`}>{await t('admin.rideList.open')}</Link>
                    </td>
                    <td>
                      {c.driverName} <span className="muted small">{c.driverPhone}</span>
                      <br />→ {c.passengerName ?? '—'} <span className="muted small">{c.passengerPhone}</span>
                    </td>
                    <td className="num">{m(c.cashPayableMinor)}</td>
                    <td className="num">{m(c.cashReceivedMinor)}</td>
                    <td className="num"><strong>{m(c.changeAmountMinor)}</strong></td>
                    <td>
                      <span className={`badge chg-${c.status.toLowerCase()}`}>{await t(`wallet.status.${c.status}`)}</span>
                      {c.resolutionNote ? <p className="muted small">{c.resolutionNote}</p> : null}
                      {open ? (
                        <form action={resolveChange} className="stack-form">
                          <input type="hidden" name="id" value={c.id} />
                          <label>
                            {await t('admin.finance.note')}
                            <textarea name="note" required minLength={3} maxLength={500} rows={2} />
                          </label>
                          <div className="incident-actions">
                            <button type="submit" name="decision" value="CONFIRM">{await t('admin.finance.confirm')}</button>
                            <button type="submit" name="decision" value="REJECT" className="secondary">{await t('admin.finance.reject')}</button>
                          </div>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
      )}
      {data.total > data.page * data.pageSize ? (
        <p>
          <Link href={`/dashboard/finance/changes?${status ? `status=${status}&` : ''}page=${data.page + 1}`}>{await t('admin.kyc.nextPage')} →</Link>
        </p>
      ) : null}
    </>
  );
}
