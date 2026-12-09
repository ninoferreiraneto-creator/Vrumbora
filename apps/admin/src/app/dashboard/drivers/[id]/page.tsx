import type { AdminDriverDetail, RequirementDto } from '@vrumbora/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatDateTime, localized } from '@/lib/format';
import { AdminApiError, apiFetch, getAdmin, getLocale, t } from '@/lib/session';
import { decide, reinstate, reviewDocument, reviewVehicle, suspend } from '../actions';

/** Approve / reject buttons with an optional reason (required by the API to reject). */
async function ReviewForm({ action, approved }: { action: (form: FormData) => Promise<void>; approved: boolean }) {
  return (
    <form action={action} className="inline-form">
      <input name="reason" placeholder={await t('admin.kyc.reason')} aria-label={await t('admin.kyc.reason')} maxLength={500} />
      {approved ? null : <button type="submit" name="decision" value="APPROVE">{await t('admin.kyc.approve')}</button>}
      <button type="submit" name="decision" value="REJECT" className="danger">{await t('admin.kyc.reject')}</button>
    </form>
  );
}

export default async function DriverDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const [{ id }, sp, locale, admin] = await Promise.all([params, searchParams, getLocale(), getAdmin()]);
  let d: AdminDriverDetail;
  try {
    d = await apiFetch<AdminDriverDetail>(`/v1/admin/drivers/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e instanceof AdminApiError && [403, 404, 422].includes(e.status)) notFound();
    throw e;
  }
  const app = d.application;
  const status = app.profile.status;
  const canOperate = admin?.role === 'SUPER_ADMIN' || admin?.role === 'OPS_MANAGER';
  const categoryName = (id: string) => {
    const c = app.vehicleCategories.find((x) => x.id === id);
    return c ? localized(c.name, locale) : id;
  };
  const plate = (vehicleId: string | null) => app.vehicles.find((v) => v.id === vehicleId)?.plateNumber ?? '';
  const docLabel = (r: RequirementDto) =>
    `${localized(r.documentType.name, locale)}${r.vehicleId ? ` · ${plate(r.vehicleId)}` : ''}`;
  const blockerLabels = new Map(
    app.requirements.map((r) => [
      r.vehicleId ? `DOCUMENT:${r.documentType.code}:${r.vehicleId}` : `DOCUMENT:${r.documentType.code}`,
      docLabel(r),
    ]),
  );
  blockerLabels.set('VEHICLE', await t('admin.kyc.blockerVehicle'));
  blockerLabels.set('PROFILE_NAME', await t('admin.kyc.blockerName'));
  const name = [d.user.firstName, d.user.lastName].filter(Boolean).join(' ') || '—';

  return (
    <>
      <p><Link href="/dashboard/drivers">← {await t('admin.kyc.back')}</Link></p>
      <h1>{name}</h1>
      {sp.error ? <p className="error" role="alert">{await t(`errors.${sp.error}`)}</p> : null}
      {sp.ok ? <p className="ok" role="status">{await t('admin.kyc.done')}</p> : null}

      <dl className="facts">
        <dt>{await t('admin.status')}</dt>
        <dd><span className={`badge ${status.toLowerCase()}`}>{status}</span></dd>
        <dt>{await t('admin.kyc.phone')}</dt>
        <dd><code>{d.user.phoneE164}</code></dd>
        <dt>{await t('admin.kyc.city')}</dt>
        <dd>{localized(d.city.name, locale)} ({d.city.countryIso2})</dd>
        <dt>{await t('admin.kyc.submitted')}</dt>
        <dd>{formatDateTime(app.profile.submittedAt, locale)}</dd>
        {app.profile.decisionReason ? (
          <>
            <dt>{await t('admin.kyc.reason')}</dt>
            <dd>{app.profile.decisionReason}</dd>
          </>
        ) : null}
      </dl>

      <h2>{await t('admin.kyc.vehicles')}</h2>
      {app.vehicles.length === 0 ? <p className="muted">{await t('admin.noRows')}</p> : null}
      {await Promise.all(
        app.vehicles.map(async (v) => (
          <div key={v.id} className="review-item">
            <div>
              <strong>{v.make} {v.model} ({v.year}) · {await t(`onboarding.colors.${v.color}`)}</strong>{' '}
              <code>{v.plateNumber}</code>{' '}
              <span className={`badge ${v.status.toLowerCase()}`}>{v.status}</span>
              <p className="muted small">
                {await t('admin.kyc.category')}: {categoryName(v.vehicleCategoryId)}
                {v.eligibleCategoryIds.length > 0
                  ? ` · ${await t('admin.kyc.eligible')}: ${v.eligibleCategoryIds.map(categoryName).join(', ')}`
                  : ''}
                {v.agesOutOn ? ` · ${await t('admin.kyc.agesOut', { date: v.agesOutOn })}` : ''}
              </p>
              {v.rejectionReason ? <p className="muted small">{v.rejectionReason}</p> : null}
            </div>
            {v.status === 'PENDING_REVIEW' || v.status === 'APPROVED' ? (
              <ReviewForm action={reviewVehicle.bind(null, app.profile.id, v.id)} approved={v.status === 'APPROVED'} />
            ) : null}
          </div>
        )),
      )}

      <h2>{await t('admin.kyc.documents')}</h2>
      {await Promise.all(
        app.requirements.map(async (r) => {
          const doc = r.document;
          return (
            <div key={`${r.documentType.id}:${r.vehicleId ?? ''}`} className="review-item">
              <div>
                <strong>{docLabel(r)}</strong>{' '}
                {doc ? (
                  <>
                    <span className={`badge ${doc.status.toLowerCase()}`}>{doc.status}</span>{' '}
                    {doc.expiresOn ? <span className="muted small">{await t('admin.kyc.expires', { date: doc.expiresOn })}</span> : null}{' '}
                    <a href={`/dashboard/drivers/${app.profile.id}/documents/${doc.id}`} target="_blank" rel="noopener noreferrer">
                      {await t('admin.kyc.view')}
                    </a>
                    {doc.rejectionReason ? <p className="muted small">{doc.rejectionReason}</p> : null}
                  </>
                ) : (
                  <span className="muted small">{await t('admin.kyc.notUploaded')}</span>
                )}
              </div>
              {doc && (doc.status === 'PENDING_REVIEW' || doc.status === 'APPROVED') ? (
                <ReviewForm action={reviewDocument.bind(null, app.profile.id, doc.id)} approved={doc.status === 'APPROVED'} />
              ) : null}
            </div>
          );
        }),
      )}

      <h2>{await t('admin.kyc.decision')}</h2>
      {d.approvable ? (
        <p className="ok">{await t('admin.kyc.readyToApprove')}</p>
      ) : (
        <>
          <p className="muted">{await t('admin.kyc.blockers')}:</p>
          <ul className="blockers">
            {d.blockers.map((b) => (
              <li key={b}>{blockerLabels.get(b) ?? b}</li>
            ))}
          </ul>
        </>
      )}
      {status === 'PENDING_REVIEW' || status === 'CHANGES_REQUESTED' ? (
        <form action={decide.bind(null, app.profile.id)} className="inline-form">
          <input name="reason" placeholder={await t('admin.kyc.reason')} aria-label={await t('admin.kyc.reason')} maxLength={1000} />
          {status === 'PENDING_REVIEW' ? (
            <>
              <button type="submit" name="decision" value="APPROVE" disabled={!d.approvable}>{await t('admin.kyc.approveDriver')}</button>
              <button type="submit" name="decision" value="REQUEST_CHANGES" className="secondary-inline">{await t('admin.kyc.requestChanges')}</button>
            </>
          ) : null}
          <button type="submit" name="decision" value="REJECT" className="danger">{await t('admin.kyc.rejectDriver')}</button>
        </form>
      ) : null}
      {canOperate && status === 'APPROVED' ? (
        <form action={suspend.bind(null, app.profile.id)} className="inline-form">
          <input name="reason" required minLength={3} placeholder={await t('admin.kyc.reason')} aria-label={await t('admin.kyc.reason')} maxLength={1000} />
          <button type="submit" className="danger">{await t('admin.kyc.suspend')}</button>
        </form>
      ) : null}
      {canOperate && status === 'SUSPENDED' ? (
        <form action={reinstate.bind(null, app.profile.id)}>
          <button type="submit">{await t('admin.kyc.reinstate')}</button>
        </form>
      ) : null}

      <h2>{await t('admin.kyc.history')}</h2>
      <table>
        <tbody>
          {d.history.map((h, i) => (
            <tr key={`${h.at}-${i}`}>
              <td>{formatDateTime(h.at, locale)}</td>
              <td><code>{h.action}</code></td>
              <td className="muted small">{h.actorType}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
