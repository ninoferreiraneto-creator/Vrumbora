import { randomUUID } from 'node:crypto';
import type { AdminCountryWalletSettings } from '@vrumbora/contracts';
import { localized, toMajorString } from '@/lib/format';
import { apiFetch, getLocale, t } from '@/lib/session';
import { adjust, updateCountry } from '../actions';
import { FinanceTabs } from '../FinanceTabs';

/** Per-country money settings (all data, no country in code) and manual adjustments. */
export default async function FinanceSettingsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string; replayed?: string }> }) {
  const sp = await searchParams;
  const [countries, locale] = await Promise.all([apiFetch<AdminCountryWalletSettings[]>('/v1/admin/finance/countries'), getLocale()]);

  return (
    <>
      <FinanceTabs current="/dashboard/finance/settings" sp={sp} />
      <p className="muted">{await t('admin.finance.legalNote')}</p>
      {countries.length === 0 ? <p className="muted">{await t('admin.noRows')}</p> : null}
      {await Promise.all(
        countries.map(async (c) => (
          <section key={c.countryId} className="panel">
            <h2>
              {localized(c.name, locale)} <span className="muted small">({c.iso2} · {c.currency} · {await t('admin.finance.commission')} {c.platformCommissionBps / 100}%)</span>
            </h2>
            <form action={updateCountry} className="stack-form">
              <input type="hidden" name="countryId" value={c.countryId} />
              <input type="hidden" name="minorUnit" value={c.currencyMinorUnit} />
              <label>
                <input type="checkbox" name="creditsEnabled" defaultChecked={c.creditsEnabled} /> {await t('admin.finance.creditsEnabled')}
              </label>
              <label>
                {await t('admin.finance.maxChange')} ({c.currency})
                <input name="maxChange" inputMode="decimal" defaultValue={c.maxChangeCreditMinor === null ? '' : toMajorString(c.maxChangeCreditMinor, c.currencyMinorUnit)} />
              </label>
              <label>
                {await t('admin.finance.debtLimit')} ({c.currency})
                <input name="debtLimit" inputMode="decimal" defaultValue={c.driverDebtLimitMinor === null ? '' : toMajorString(c.driverDebtLimitMinor, c.currencyMinorUnit)} />
              </label>
              <button type="submit">{await t('admin.finance.save')}</button>
            </form>
            <details>
              <summary>{await t('admin.finance.adjustTitle')}</summary>
              <form action={adjust} className="stack-form">
                <input type="hidden" name="currency" value={c.currency} />
                <input type="hidden" name="minorUnit" value={c.currencyMinorUnit} />
                <input type="hidden" name="key" value={randomUUID()} />
                <label>
                  {await t('admin.finance.adjustTarget')}
                  <select name="target" defaultValue="PASSENGER">
                    <option value="PASSENGER">{await t('admin.finance.passenger')}</option>
                    <option value="DRIVER">{await t('admin.finance.driver')}</option>
                  </select>
                </label>
                <label>
                  {await t('admin.finance.adjustId')}
                  <input name="targetId" required pattern="[0-9a-fA-F-]{36}" />
                </label>
                <label>
                  {await t('admin.finance.amount')} ({c.currency}, ±)
                  <input name="amount" inputMode="decimal" required />
                </label>
                <label>
                  {await t('admin.finance.reason')}
                  <input name="reason" required minLength={5} maxLength={300} />
                </label>
                <button type="submit">{await t('admin.finance.save')}</button>
              </form>
            </details>
          </section>
        )),
      )}
    </>
  );
}
