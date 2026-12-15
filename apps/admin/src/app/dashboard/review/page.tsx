import type { ReviewAccessDto } from '@vrumbora/contracts';
import { notFound } from 'next/navigation';
import { formatDateTime, nowIso } from '@/lib/format';
import { AdminApiError, apiFetch, getLocale, t } from '@/lib/session';
import { disableReviewAccess } from './actions';
import { ReviewForm } from './ReviewForm';

/** Sign-in for app-store reviewers. Super admins only. */
export default async function ReviewAccessPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  let list: ReviewAccessDto[];
  try {
    list = await apiFetch<ReviewAccessDto[]>('/v1/admin/review-access');
  } catch (e) {
    if (e instanceof AdminApiError && e.status === 403) notFound();
    throw e;
  }
  const [sp, locale] = await Promise.all([searchParams, getLocale()]);
  const now = nowIso();
  const stateOf = (a: ReviewAccessDto) => (a.disabledAt ? 'off' : a.expiresAt <= now ? 'expired' : 'on');

  return (
    <>
      <h1>{await t('admin.review.title')}</h1>
      <p className="muted">{await t('admin.review.intro')}</p>
      <p className="muted small">{await t('admin.review.rules')}</p>
      {sp.error ? <p className="error" role="alert">{await t(`errors.${sp.error}`)}</p> : null}

      <section className="panel">
        <h2>{await t('admin.review.create')}</h2>
        <ReviewForm
          labels={{
            phone: await t('admin.review.phone'),
            label: await t('admin.review.label'),
            labelPlaceholder: await t('admin.review.labelPlaceholder'),
            days: await t('admin.review.days'),
            create: await t('admin.review.create'),
            codeTitle: await t('admin.review.codeTitle'),
            codeWarning: await t('admin.review.codeWarning'),
            code: await t('admin.demo.code'),
          }}
        />
      </section>

      {list.length === 0 ? (
        <p className="muted">{await t('admin.noRows')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{await t('admin.review.label')}</th>
              <th scope="col">{await t('admin.review.phone')}</th>
              <th scope="col">{await t('admin.review.expires')}</th>
              <th scope="col">{await t('admin.review.lastUsed')}</th>
              <th scope="col" className="num">{await t('admin.review.uses')}</th>
              <th scope="col">{await t('admin.status')}</th>
            </tr>
          </thead>
          <tbody>
            {await Promise.all(
              list.map(async (a) => {
                const state = stateOf(a);
                return (
                  <tr key={a.id}>
                    <td>{a.label}</td>
                    <td><code>{a.phoneE164}</code></td>
                    <td className="small">{formatDateTime(a.expiresAt, locale)}</td>
                    <td className="small">{a.lastUsedAt ? formatDateTime(a.lastUsedAt, locale) : '—'}</td>
                    <td className="num">{a.useCount}</td>
                    <td>
                      <span className={`badge ${state === 'on' ? 'active' : ''}`}>{await t(`admin.review.${state}`)}</span>
                      {state === 'on' ? (
                        <form action={disableReviewAccess.bind(null, a.id)} className="inline-form">
                          <button type="submit" className="secondary-inline">{await t('admin.review.disable')}</button>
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
    </>
  );
}
