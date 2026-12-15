import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { getAdmin, t } from '@/lib/session';
import { logout } from '../actions';

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  // Authoritative check on every request: an expired or revoked token sends you to login.
  const admin = await getAdmin();
  if (!admin) redirect('/login?expired=1');

  const can = (roles: string[]) => admin.role === 'SUPER_ADMIN' || roles.includes(admin.role);
  const nav = [
    { href: '/dashboard', label: await t('admin.overview') },
    ...(can(['OPS_MANAGER']) ? [{ href: '/dashboard/geography', label: await t('admin.geography') }] : []),
    { href: '/dashboard/drivers', label: await t('admin.drivers') },
    { href: '/dashboard/pricing', label: await t('admin.pricing') },
    { href: '/dashboard/rides', label: await t('admin.rides') },
    { href: '/dashboard/safety', label: await t('admin.safety.title') },
    // Money is for finance staff only (the API enforces it too).
    ...(admin.role === 'SUPER_ADMIN' || admin.role === 'FINANCE' ? [{ href: '/dashboard/finance', label: await t('admin.finance.nav') }] : []),
    // Phase 9: each link only for the roles the API lets in.
    ...(can(['OPS_MANAGER', 'SUPPORT_AGENT']) ? [{ href: '/dashboard/support', label: await t('admin.support.title') }] : []),
    ...(can(['OPS_MANAGER', 'FINANCE']) ? [{ href: '/dashboard/promos', label: await t('admin.promos.title') }] : []),
    ...(can(['ANALYST', 'OPS_MANAGER', 'FINANCE']) ? [{ href: '/dashboard/reports', label: await t('admin.reports.title') }] : []),
    ...(can([]) ? [{ href: '/dashboard/audit', label: await t('admin.audit.title') }] : []),
    ...(can([]) ? [{ href: '/dashboard/staff', label: await t('admin.staff.title') }] : []),
    ...(can([]) ? [{ href: '/dashboard/review', label: await t('admin.review.title') }] : []),
    // Demo deployments only (DEMO_MODE=true on both the API and this console).
    ...(can([]) && process.env.DEMO_MODE === 'true' ? [{ href: '/dashboard/demo', label: await t('admin.demo.title') }] : []),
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
          <Link href="/dashboard/account" className="small">{await t('admin.account.title')}</Link>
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
