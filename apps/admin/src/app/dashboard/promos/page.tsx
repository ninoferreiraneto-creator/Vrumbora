import type { AdminPromoDto, CountryDto } from '@vrumbora/contracts';
import { formatDateTime, formatMoney, localized, localDay } from '@/lib/format';
import { apiFetch, getLocale, t } from '@/lib/session';
import { createPromo, setPromoActive } from './actions';

/** Promo codes: the discount is paid by the platform, never taken from the driver. */
export default async function PromosPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const [sp, promos, countries, locale] = await Promise.all([
    searchParams,
    apiFetch<AdminPromoDto[]>('/v1/admin/promos'),
    apiFetch<CountryDto[]>('/v1/admin/countries'),
    getLocale(),
  ]);
  const today = localDay();
  const in30 = localDay(30);
  const money = (p: AdminPromoDto, m: number | null) => (m === null ? '—' : formatMoney(m, p.currency, p.currencyMinorUnit, locale));
  const valueOf = (p: AdminPromoDto) =>
    p.kind === 'PERCENT' ? `${(p.value / 100).toLocaleString(locale)} %` : formatMoney(p.value, p.currency, p.currencyMinorUnit, locale);

  return (
    <>
      <h1>{await t('admin.promos.title')}</h1>
      <p className="muted">{await t('admin.promos.fundedNote')}</p>
      {sp.error ? <p className="error" role="alert">{await t(`errors.${sp.error}`)}</p> : null}
      {sp.ok ? <p className="ok" role="status">{await t('admin.kyc.done')}</p> : null}

      {promos.length === 0 ? (
        <p className="muted">{await t('admin.noRows')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{await t('admin.promos.code')}</th>
              <th scope="col">{await t('admin.promos.value')}</th>
              <th scope="col">{await t('admin.promos.ends')}</th>
              <th scope="col" className="num">{await t('admin.promos.uses')}</th>
              <th scope="col" className="num">{await t('admin.promos.cost')}</th>
              <th scope="col">{await t('admin.status')}</th>
            </tr>
          </thead>
          <tbody>
            {await Promise.all(
              promos.map(async (p) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.code}</strong> <span className="muted small">{p.countryIso2}</span>
                    {p.description ? <><br /><span className="muted small">{p.description}</span></> : null}
                  </td>
                  <td>
                    {valueOf(p)}
                    {p.maxDiscountMinor !== null ? <span className="muted small"> · max {money(p, p.maxDiscountMinor)}</span> : null}
                    {p.firstRideOnly ? <><br /><span className="muted small">{await t('admin.promos.firstRide')}</span></> : null}
                  </td>
                  <td>{formatDateTime(p.endsAt, locale)}</td>
                  <td className="num">
                    {p.appliedCount}
                    {p.maxRedemptions !== null ? ` / ${p.maxRedemptions}` : ''}
                  </td>
                  <td className="num">{money(p, p.totalDiscountMinor)}</td>
                  <td>
                    <form action={setPromoActive.bind(null, p.id, !p.active)} className="inline-form">
                      <span className={`badge ${p.active ? 'active' : ''}`}>{await t(p.active ? 'admin.promos.active' : 'admin.promos.paused')}</span>
                      <button type="submit" className="secondary-inline">{await t(p.active ? 'admin.promos.pause' : 'admin.promos.activate')}</button>
                    </form>
                  </td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}

      <section className="panel" style={{ marginTop: '1.5rem' }}>
        <h2>{await t('admin.promos.create')}</h2>
        <form action={createPromo} className="rule-grid">
          <label>
            {await t('admin.promos.country')}
            <select name="countryId" required>
              {countries.map((c) => (
                <option key={c.id} value={c.id}>{localized(c.name, locale)} ({c.defaultCurrency})</option>
              ))}
            </select>
          </label>
          <label>
            {await t('admin.promos.code')}
            <input name="code" required pattern="[A-Za-z0-9]{3,20}" maxLength={20} style={{ textTransform: 'uppercase' }} />
          </label>
          <label>
            {await t('admin.promos.kind')}
            <select name="kind">
              <option value="PERCENT">{await t('admin.promos.percent')}</option>
              <option value="FIXED">{await t('admin.promos.fixed')}</option>
            </select>
          </label>
          <label>
            {await t('admin.promos.value')}
            <input name="value" required inputMode="decimal" />
          </label>
          <label>
            {await t('admin.promos.maxDiscount')}
            <input name="maxDiscount" inputMode="decimal" />
          </label>
          <label>
            {await t('admin.promos.minFare')}
            <input name="minFare" inputMode="decimal" />
          </label>
          <label>
            {await t('admin.promos.starts')}
            <input name="starts" type="date" required defaultValue={today} />
          </label>
          <label>
            {await t('admin.promos.ends')}
            <input name="ends" type="date" required defaultValue={in30} />
          </label>
          <label>
            {await t('admin.promos.maxRedemptions')}
            <input name="maxRedemptions" inputMode="numeric" />
          </label>
          <label>
            {await t('admin.promos.perUser')}
            <input name="perUserLimit" inputMode="numeric" defaultValue="1" />
          </label>
          <label className="wide">
            {await t('admin.promos.description')}
            <input name="description" maxLength={200} />
          </label>
          <label className="check-label">
            <input type="checkbox" name="firstRideOnly" /> {await t('admin.promos.firstRide')}
          </label>
          <div className="wide">
            <button type="submit">{await t('admin.promos.create')}</button>
          </div>
        </form>
      </section>
    </>
  );
}
