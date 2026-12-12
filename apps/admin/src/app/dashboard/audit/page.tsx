import type { AdminAuditResponse } from '@vrumbora/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatDateTime } from '@/lib/format';
import { apiFetch, getAdmin, getLocale, t } from '@/lib/session';

const short = (v: unknown) => {
  if (v === null || v === undefined) return '';
  const s = JSON.stringify(v);
  return s.length > 400 ? `${s.slice(0, 400)}…` : s;
};

/** Who did what, when: every sensitive admin and account action (super admin only). */
export default async function AuditPage({ searchParams }: { searchParams: Promise<{ action?: string; entityId?: string; cursor?: string }> }) {
  const admin = await getAdmin();
  if (admin?.role !== 'SUPER_ADMIN') notFound();
  const sp = await searchParams;
  const q = new URLSearchParams({ limit: '50' });
  const action = (sp.action ?? '').trim().slice(0, 80);
  const entityId = (sp.entityId ?? '').trim().slice(0, 80);
  if (action) q.set('action', action);
  if (entityId) q.set('entityId', entityId);
  if (sp.cursor) q.set('cursor', sp.cursor.slice(0, 100));
  const [data, locale] = await Promise.all([apiFetch<AdminAuditResponse>(`/v1/admin/audit?${q.toString()}`), getLocale()]);
  const [actionLabel, entityLabel] = await Promise.all([t('admin.audit.filterAction'), t('admin.audit.filterEntity')]);
  const next = new URLSearchParams({ ...(action ? { action } : {}), ...(entityId ? { entityId } : {}), ...(data.nextCursor ? { cursor: data.nextCursor } : {}) });

  return (
    <>
      <h1>{await t('admin.audit.title')}</h1>
      <form className="inline-form" method="get">
        <input name="action" defaultValue={action} placeholder={actionLabel} aria-label={actionLabel} />
        <input name="entityId" defaultValue={entityId} placeholder={entityLabel} aria-label={entityLabel} />
        <button type="submit">{await t('admin.reports.show')}</button>
      </form>
      {data.items.length === 0 ? (
        <p className="muted">{await t('admin.noRows')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">{await t('admin.audit.when')}</th>
              <th scope="col">{await t('admin.audit.who')}</th>
              <th scope="col">{await t('admin.audit.action')}</th>
              <th scope="col">{await t('admin.audit.entity')}</th>
              <th scope="col">{await t('admin.audit.details')}</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((i) => (
              <tr key={i.id}>
                <td>{formatDateTime(i.createdAt, locale)}</td>
                <td>
                  {i.actorName ?? '—'} <span className="muted small">({i.actorType})</span>
                </td>
                <td><code>{i.action}</code></td>
                <td className="small">
                  {i.entityType ?? ''} {i.entityId ? <code>{i.entityId.slice(0, 8)}…</code> : null}
                </td>
                <td className="small audit-details">
                  {i.before !== null && i.before !== undefined ? <div><span className="muted">before </span>{short(i.before)}</div> : null}
                  {i.after !== null && i.after !== undefined ? <div><span className="muted">after </span>{short(i.after)}</div> : null}
                  {i.metadata !== null && i.metadata !== undefined ? <div className="muted">{short(i.metadata)}</div> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data.nextCursor ? (
        <p><Link href={`/dashboard/audit?${next.toString()}`}>{await t('admin.kyc.nextPage')} →</Link></p>
      ) : null}
    </>
  );
}
