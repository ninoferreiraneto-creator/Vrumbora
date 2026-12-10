import type { PricedCategoryDto, PricingRuleDto, SimulateFareResult } from '@vrumbora/contracts';
import Link from 'next/link';
import { formatDateTime, localized } from '@/lib/format';
import { formDefaults, INT_FIELDS, MONEY_FIELDS, PERCENT_FIELDS, ruleInput } from '@/lib/pricing-form';
import { AdminApiError, apiFetch, getAdmin, getLocale, t } from '@/lib/session';
import { activateRule, createDraft, deleteDraft, updateDraft } from './actions';

interface CityRow {
  id: string;
  name: Record<string, string>;
}

const money = (minor: number, currency: string, unit: number, locale: string) =>
  new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: unit }).format(minor / 10 ** unit);

/** The editable fields of a price list (prefilled; amounts in normal currency units). */
async function RuleFields({ values, minorUnit, readOnly }: { values: Record<string, string>; minorUnit: number; readOnly?: boolean }) {
  const field = async (name: string, key: string, step = 'any') => (
    <label key={name}>
      {await t(`admin.prices.${key}`)}
      <input name={name} defaultValue={values[name]} inputMode="decimal" step={step} required readOnly={readOnly} />
    </label>
  );
  return (
    <div className="rule-grid">
      <input type="hidden" name="minorUnit" value={minorUnit} />
      {await Promise.all(MONEY_FIELDS.map(([n, k]) => field(n, k)))}
      {await Promise.all(PERCENT_FIELDS.map(([n, k]) => field(n, k)))}
      {await Promise.all(INT_FIELDS.map(([n, k]) => field(n, k, '1')))}
      {await field('dispatchRadiiM', 'radii')}
      <label className="wide">
        {await t('admin.prices.timeWindows')}
        <textarea name="timeMultipliers" defaultValue={values.timeMultipliers} rows={3} readOnly={readOnly} />
      </label>
      <label className="wide">
        {await t('admin.prices.notes')}
        <input name="notes" defaultValue={values.notes} maxLength={500} readOnly={readOnly} />
      </label>
    </div>
  );
}

/**
 * Versioned price lists per city and category. Live versions are read-only: to change
 * prices you create a new version (draft), check it with the simulator, then activate it.
 */
export default async function PricingPage({
  searchParams,
}: {
  searchParams: Promise<{ cityId?: string; error?: string; ok?: string; sim?: string; km?: string; min?: string; time?: string }>;
}) {
  const [sp, locale, admin] = await Promise.all([searchParams, getLocale(), getAdmin()]);
  const cities = await apiFetch<CityRow[]>('/v1/admin/cities');
  const cityId = cities.find((c) => c.id === sp.cityId)?.id ?? cities[0]?.id;
  if (!cityId) return <p className="muted">{await t('admin.noRows')}</p>;

  const [rules, categories] = await Promise.all([
    apiFetch<PricingRuleDto[]>(`/v1/admin/pricing-rules?cityId=${cityId}`),
    apiFetch<PricedCategoryDto[]>(`/v1/admin/pricing-rules/categories?cityId=${cityId}`),
  ]);
  const canEdit = admin?.role === 'SUPER_ADMIN' || admin?.role === 'OPS_MANAGER';

  // Simulator: prices one trip with a chosen version (server-side, same formula as quotes).
  const simRule = rules.find((r) => r.id === sp.sim);
  const km = Number(sp.km ?? 10);
  const minutes = Number(sp.min ?? 20);
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(sp.time ?? '') ? sp.time! : '12:00';
  let sim: SimulateFareResult | null = null;
  if (simRule && Number.isFinite(km) && Number.isFinite(minutes)) {
    try {
      sim = await apiFetch<SimulateFareResult>('/v1/admin/pricing-rules/simulate', {
        method: 'POST',
        body: JSON.stringify({ rule: ruleInput(simRule), currency: simRule.currency, distanceKm: km, durationMin: minutes, localTime: time }),
      });
    } catch (e) {
      if (!(e instanceof AdminApiError)) throw e;
    }
  }

  return (
    <>
      <h1>{await t('admin.pricing')}</h1>
      <nav className="tabs" aria-label={await t('admin.prices.city')}>
        {cities.map((c) => (
          <Link key={c.id} href={`/dashboard/pricing?cityId=${c.id}`} aria-current={c.id === cityId ? 'page' : undefined}>
            {localized(c.name, locale)}
          </Link>
        ))}
      </nav>
      {sp.error ? <p className="error" role="alert">{await t(`errors.${sp.error}`)}</p> : null}
      {sp.ok ? <p className="ok" role="status">{await t('admin.kyc.done')}</p> : null}

      {await Promise.all(
        categories.map(async (cat) => {
          const mine = rules.filter((r) => r.vehicleCategoryId === cat.vehicleCategoryId);
          const active = mine.find((r) => r.status === 'ACTIVE');
          const drafts = mine.filter((r) => r.status === 'DRAFT');
          const retired = mine.filter((r) => r.status === 'RETIRED');
          const base = active ?? drafts[0] ?? retired[0];
          return (
            <section key={cat.vehicleCategoryId} className="price-section">
              <h2>
                {localized(cat.name, locale)}{' '}
                <span className={`badge ${cat.enabled ? 'active' : ''}`}>{await t(cat.enabled ? 'admin.enabled' : 'admin.disabled')}</span>
              </h2>

              {[active, ...drafts].filter((r): r is PricingRuleDto => !!r).length === 0 ? (
                <p className="muted">{await t('admin.prices.none')}</p>
              ) : null}

              {await Promise.all(
                [active, ...drafts]
                  .filter((r): r is PricingRuleDto => !!r)
                  .map(async (r) => {
                    const values = formDefaults(ruleInput(r), r.currencyMinorUnit);
                    const isDraft = r.status === 'DRAFT';
                    return (
                      <div key={r.id} className="rule-card">
                        <p>
                          <strong>
                            {await t('admin.prices.version')} {r.version}
                          </strong>{' '}
                          <span className={`badge ${r.status === 'ACTIVE' ? 'active' : 'pending_review'}`}>
                            {r.status === 'ACTIVE' ? await t('admin.prices.active') : await t('admin.prices.drafts')}
                          </span>{' '}
                          <span className="muted small">
                            {await t('admin.prices.amountsIn', { currency: r.currency })} ·{' '}
                            {formatDateTime(r.activatedAt ?? r.createdAt, locale)}
                          </span>
                        </p>
                        {isDraft && canEdit ? (
                          <>
                            <form action={updateDraft.bind(null, cityId, r.id)} className="form">
                              <RuleFields values={values} minorUnit={r.currencyMinorUnit} />
                              <div className="inline-form">
                                <button type="submit">{await t('admin.prices.saveDraft')}</button>
                              </div>
                            </form>
                            <div className="inline-form">
                              <form action={activateRule.bind(null, cityId, r.id)}>
                                <button type="submit">{await t('admin.prices.activate')}</button>
                              </form>
                              <form action={deleteDraft.bind(null, cityId, r.id)}>
                                <button type="submit" className="danger">{await t('admin.prices.deleteDraft')}</button>
                              </form>
                            </div>
                            <p className="muted small">{await t('admin.prices.activateHint')}</p>
                          </>
                        ) : (
                          <RuleFields values={values} minorUnit={r.currencyMinorUnit} readOnly />
                        )}

                        <form method="get" className="inline-form">
                          <input type="hidden" name="cityId" value={cityId} />
                          <input type="hidden" name="sim" value={r.id} />
                          <label>
                            {await t('admin.prices.distanceKm')} <input name="km" defaultValue={String(km)} inputMode="decimal" size={5} />
                          </label>
                          <label>
                            {await t('admin.prices.durationMin')} <input name="min" defaultValue={String(minutes)} inputMode="decimal" size={5} />
                          </label>
                          <label>
                            {await t('admin.prices.localTime')} <input name="time" defaultValue={time} size={5} />
                          </label>
                          <button type="submit" className="secondary-inline">{await t('admin.prices.simulate')}</button>
                        </form>
                        {sim && simRule?.id === r.id ? (
                          <dl className="facts" aria-live="polite">
                            <dt>{await t('admin.prices.suggested')}</dt>
                            <dd><strong>{money(sim.suggestedMinor, r.currency, r.currencyMinorUnit, locale)}</strong></dd>
                            <dt>{await t('admin.prices.floor')}</dt>
                            <dd>{money(sim.minimumFloorMinor, r.currency, r.currencyMinorUnit, locale)}</dd>
                            <dt>{await t('admin.prices.max')}</dt>
                            <dd>{money(sim.maximumOfferMinor, r.currency, r.currencyMinorUnit, locale)}</dd>
                            <dt />
                            <dd className="muted small">
                              {await t('admin.prices.breakdown', {
                                base: money(sim.breakdown.baseMinor, r.currency, r.currencyMinorUnit, locale),
                                distance: money(sim.breakdown.distanceMinor, r.currency, r.currencyMinorUnit, locale),
                                time: money(sim.breakdown.timeMinor, r.currency, r.currencyMinorUnit, locale),
                                booking: money(sim.breakdown.bookingFeeMinor, r.currency, r.currencyMinorUnit, locale),
                                multiplier: (sim.breakdown.timeMultiplierBps / 10_000).toFixed(2),
                              })}
                            </dd>
                          </dl>
                        ) : null}
                      </div>
                    );
                  }),
              )}

              {canEdit && drafts.length === 0 ? (
                <details>
                  <summary>{await t('admin.prices.newDraft')}</summary>
                  <form action={createDraft.bind(null, cityId, cat.vehicleCategoryId)} className="form">
                    <RuleFields
                      values={
                        base
                          ? formDefaults(ruleInput(base), base.currencyMinorUnit)
                          : { floorRatioBps: '85', maxOfferRatioBps: '250', ringTimeoutSec: '25', maxCandidatesPerRing: '5', maxCounterOffersPerDriver: '1', counterOfferTtlSec: '30', favoritePriorityWindowSec: '25', favoriteMaxPickupM: '5000', dispatchRadiiM: '2, 4, 7' }
                      }
                      minorUnit={base?.currencyMinorUnit ?? 2}
                    />
                    <div className="inline-form">
                      <button type="submit">{await t('admin.prices.saveDraft')}</button>
                    </div>
                  </form>
                </details>
              ) : null}

              {retired.length ? (
                <details>
                  <summary>{await t('admin.prices.retired')} ({retired.length})</summary>
                  <table>
                    <tbody>
                      {retired.map((r) => (
                        <tr key={r.id}>
                          <td>v{r.version}</td>
                          <td>{formatDateTime(r.activatedAt, locale)} → {formatDateTime(r.retiredAt, locale)}</td>
                          <td className="num">{money(r.minimumFareMinor, r.currency, r.currencyMinorUnit, locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              ) : null}
            </section>
          );
        }),
      )}
    </>
  );
}
