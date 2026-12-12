import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { getAdmin, t } from '@/lib/session';
import { logout } from '../actions';

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  // Authoritative check on every request: an expired or revoked token sends you to login.
  const admin = await getAdmin();
  if (!admin) redirect('/login');

  const nav = [
    { href: '/dashboard', label: await t('admin.overview') },
    { href: '/dashboard/geography', label: await t('admin.geography') },
    { href: '/dashboard/drivers', label: await t('admin.drivers') },
    { href: '/dashboard/pricing', label: await t('admin.pricing') },
    { href: '/dashboard/rides', label: await t('admin.rides') },
    { href: '/dashboard/safety', label: await t('admin.safety.title') },
    // Money is for finance staff only (the API enforces it too).
    ...(admin.role === 'SUPER_ADMIN' || admin.role === 'FINANCE' ? [{ href: '/dashboard/finance', label: await t('admin.finance.nav') }] : []),
  ];

  return (
    <div className="shell">
      <aside className="sidebar">
        <p className="brand">{await t('admin.consoleTitle')}</p>
        <nav aria-label="Main">
          {nav.map((item) => (
            <Link key={item.href} href={item.href}>
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="sidebar-footer">
          <p className="muted small">{await t('admin.signedInAs', { name: admin.displayName })}</p>
          <form action={logout}>
            <button type="submit" className="secondary">
              {await t('common.logout')}
            </button>
          </form>
        </div>
      </aside>
      <main className="content">{children}</main>
    </div>
  );
}
