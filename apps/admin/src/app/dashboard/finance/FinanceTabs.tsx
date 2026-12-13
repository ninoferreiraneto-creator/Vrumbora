import Link from 'next/link';
import { t } from '@/lib/session';

const TABS = [
  ['/dashboard/finance', 'reconciliation'],
  ['/dashboard/finance/drivers', 'drivers'],
  ['/dashboard/finance/changes', 'changes'],
  ['/dashboard/finance/settings', 'settings'],
] as const;

/** Shared header for the finance pages, with the result of the last action. */
export async function FinanceTabs({ current, sp }: { current: string; sp: { ok?: string; error?: string; replayed?: string } }) {
  return (
    <>
      <h1>{await t('admin.finance.title')}</h1>
      <nav className="tabs" aria-label={await t('admin.finance.title')}>
        {await Promise.all(
          TABS.map(async ([href, key]) => (
            <Link key={href} href={href} aria-current={href === current ? 'page' : undefined}>
              {await t(`admin.finance.${key}`)}
            </Link>
          )),
        )}
      </nav>
      {sp.ok ? <p className="ok" role="status">{await t('admin.finance.saved')}</p> : null}
      {sp.replayed ? <p className="muted" role="status">{await t('admin.finance.replayed')}</p> : null}
      {sp.error ? <p className="error" role="alert">{await t(`errors.${sp.error}`)}</p> : null}
    </>
  );
}
