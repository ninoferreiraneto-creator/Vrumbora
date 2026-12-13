import type { AdminTicketDetail } from '@vrumbora/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatDateTime } from '@/lib/format';
import { AdminApiError, apiFetch, getLocale, t } from '@/lib/session';
import { ticketAction } from '../actions';

export default async function TicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const [{ id }, sp, locale] = await Promise.all([params, searchParams, getLocale()]);
  let d: AdminTicketDetail;
  try {
    d = await apiFetch<AdminTicketDetail>(`/v1/admin/support/tickets/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e instanceof AdminApiError && [403, 404, 422].includes(e.status)) notFound();
    throw e;
  }
  const act = ticketAction.bind(null, d.id);

  return (
    <>
      <p><Link href="/dashboard/support">← {await t('admin.support.title')}</Link></p>
      <h1>
        {d.subject} <span className={`badge tk-${d.status.toLowerCase()}`}>{await t(`support.status.${d.status}`)}</span>
      </h1>
      {sp.error ? <p className="error" role="alert">{await t(`errors.${sp.error}`)}</p> : null}
      {sp.ok ? <p className="ok" role="status">{await t('admin.kyc.done')}</p> : null}
      <dl className="facts">
        <dt>{await t('admin.support.customer')}</dt>
        <dd>
          {d.userName} ({await t(`admin.safety.roles.${d.role}`)})
          {d.userPhone ? <> · <a href={`tel:${d.userPhone}`}>{d.userPhone}</a></> : null}
        </dd>
        <dt>{await t('admin.support.topic')}</dt>
        <dd>{await t(`support.categories.${d.category}`)}</dd>
        {d.rideId ? (
          <>
            <dt>{await t('admin.support.ride')}</dt>
            <dd><Link href={`/dashboard/rides/${d.rideId}`}>{d.rideId.slice(0, 8)}…</Link></dd>
          </>
        ) : null}
        <dt>{await t('admin.support.assigned')}</dt>
        <dd>{d.assignedTo ?? '—'}</dd>
      </dl>

      <div className="thread">
        {await Promise.all(
          d.messages.map(async (m) => (
            <div key={m.id} className={`msg ${m.author === 'ADMIN' ? 'msg-staff' : 'msg-user'}`}>
              <p className="muted small">
                {m.author === 'ADMIN' ? `${await t('support.team')} · ${m.staffName ?? ''}` : d.userName} · {formatDateTime(m.createdAt, locale)}
              </p>
              <p className="msg-body">{m.body}</p>
            </div>
          )),
        )}
      </div>

      {d.status !== 'RESOLVED' ? (
        <form action={act} className="incident-actions">
          <label>
            {await t('admin.support.reply')}
            <textarea name="body" rows={4} maxLength={2000} />
          </label>
          <p className="muted small">{await t('admin.support.staffNote')}</p>
          <div className="inline-form">
            <button type="submit" name="intent" value="send">{await t('admin.support.send')}</button>
            <button type="submit" name="intent" value="sendResolve">{await t('admin.support.sendResolve')}</button>
            <button type="submit" name="intent" value="resolve" className="secondary-inline">{await t('admin.support.resolve')}</button>
          </div>
        </form>
      ) : null}
    </>
  );
}
