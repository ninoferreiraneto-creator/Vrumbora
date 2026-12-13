import { randomUUID } from 'node:crypto';
import type { AdminDriverBalancesResponse } from '@vrumbora/contracts';
import Link from 'next/link';
import { formatMoney, localized, toMajorString } from '@/lib/format';
import { apiFetch, getLocale, t } from '@/lib/session';
import { driverMoney } from '../actions';
import { FinanceTabs } from '../FinanceTabs';

/** Who owes what: most indebted drivers first, with forms to record cash received or paid out. */
export default async function DriverBalancesPage({
  searchParams,
}: {
  searchParams: Promise<{ owing?: string; q?: string; page?: string; ok?: string; error?: string; replayed?: string }>;
}) {
  const sp = await searchParams;
  const query = new URLSearchParams({ page: String(Math.max(1, Number(sp.page) || 1)) });
  if (sp.owing === 'true') query.set('owing', 'true');
  if (sp.q) query.set('q', sp.q.slice(0, 60));
  const [data, locale] = await Promise.all([apiFetch<AdminDriverBalancesResponse>(`/v1/admin/finance/drivers?${query.toString()}`), getLocale()]);
  const back = `/dashboard/finance/drivers?${new URLSearchParams({ ...(sp.owing ? { owing: sp.owing } : {}), ...(sp.q ? { q: sp.q } : {}) }).toString()}`;

  return (
    <>
      <FinanceTabs current="/dashboard/finance/drivers" sp={sp} />
      <form className="inline-form" method="get">
        <input name="q" defaultValue={sp.q ?? ''} placeholder={await t('admin.finance.search')} aria-label={await t('admin.finance.search')} />
        <label>
          <input type="checkbox" name="owing" value="true" defaultChecked={sp.owing === 'true'} /> {await t('admin.finance.owingOnly')}
        </label>
        <button type="submit" className="secondary">{await t('admin.finance.filter')}</button>
      </form>
      {data.items.length === 0 ? (
        <p className="muted">{await t('admin.noRows')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{await t('admin.finance.driver')}</th>
              <th scope="col">{await t('admin.finance.city')}</th>
              <th scope="col" className="num">{await t('admin.finance.balance')}</th>
              <th scope="col" className="num">{await t('admin.finance.limit')}</th>
              <th scope="col"><span className="sr-only">{await t('admin.finance.recordPayment')}</span></th>
            </tr>
          </thead>
          <tbody>
            {await Promise.all(
              data.items.map(async (d) => (
                <tr key={d.driverProfileId} className={d.blocked ? 'row-alert' : undefined}>
                  <td>
                    {d.driverName}
                    <br />
                    <span className="muted small">{d.phoneE164}</span>
                  </td>
                  <td>{d.cityName ? localized(d.cityName, locale) : '—'}</td>
                  <td className="num">
                    {formatMoney(d.balanceMinor, d.currency, d.currencyMinorUnit, locale)}{' '}
                    {d.blocked ? <span className="badge sev-critical">{await t('admin.finance.blocked')}</span> : null}
                  </td>
                  <td className="num">{d.debtLimitMinor === null ? await t('admin.finance.noLimit') : formatMoney(d.debtLimitMinor, d.currency, d.currencyMinorUnit, locale)}</td>
                  <td>
                    <details>
                      <summary>{await t('admin.finance.recordPayment')}</summary>
                      <form action={driverMoney} className="stack-form">
                        <input type="hidden" name="driverProfileId" value={d.driverProfileId} />
                        <input type="hidden" name="currency" value={d.currency} />
                        <input type="hidden" name="minorUnit" value={d.currencyMinorUnit} />
                        <input type="hidden" name="key" value={randomUUID()} />
                        <input type="hidden" name="back" value={back} />
                        <label>
                          <input type="radio" name="type" value="PAYMENT" defaultChecked /> {await t('admin.finance.recordPayment')}
                        </label>
                        <label>
                          <input type="radio" name="type" value="PAYOUT" /> {await t('admin.finance.recordPayout')}
                        </label>
                        <label>
                          {await t('admin.finance.amount')} ({d.currency})
                          <input name="amount" inputMode="decimal" required defaultValue={d.balanceMinor < 0 ? toMajorString(-d.balanceMinor, d.currencyMinorUnit) : ''} />
                        </label>
                        <label>
                          {await t('admin.finance.reference')}
                          <input name="reference" required minLength={3} maxLength={120} />
                        </label>
                        <button type="submit">{await t('admin.finance.save')}</button>
                      </form>
                    </details>
                  </td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}
      {data.total > data.page * data.pageSize ? (
        <p>
          <Link href={`${back}&page=${data.page + 1}`}>{await t('admin.kyc.nextPage')} →</Link>
        </p>
      ) : null}
    </>
  );
}
